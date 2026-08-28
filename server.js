// server.js — API + serveur statique pour IzyTrafic
'use strict';

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const db = require('./db');
const villes = require('./villes');
const commissions = require('./commissions');
const verification = require('./verification');
const historique = require('./historique');
const avis = require('./avis');
const itineraire = require('./itineraire');
const {
  hashPassword,
  verifyPassword,
  createSession,
  destroySession,
  requireAuth,
  requireAdmin,
} = require('./auth');

const app = express();
const PORT = process.env.PORT || 3000;

const MOYENS_PAIEMENT_VALIDES = ['cash', 'orange_money', 'mtn_momo'];
const TYPES_DOCUMENT_VALIDES = ['cni', 'permis_conduire', 'carte_grise', 'assurance', 'visite_technique'];

app.use(express.json({ limit: '8mb' })); // les photos de documents (base64) sont plus lourdes qu'une requête JSON classique
app.use(express.static(path.join(__dirname, 'public')));

// ---------- Utilitaires ----------

function publicUser(u) {
  return { id: u.id, nom: u.nom, telephone: u.telephone, est_admin: !!u.est_admin };
}

// Profil complet renvoyé après connexion/inscription et sur /api/me : le
// statut de vérification est toujours recalculé en direct, jamais mis en
// cache côté serveur ni supposé stable côté client.
function profilComplet(user) {
  return {
    user: publicUser(user),
    statutChauffeur: verification.statutChauffeur(user.id),
    statutVoyageur: verification.statutVoyageur(user.id),
  };
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function genererCodeVerification() {
  // 6 chiffres, facile à communiquer oralement ou par SMS
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

// Notifie (simulation SMS + push/email, sans passerelle réelle) les voyageurs
// abonnés dont une alerte correspond à un trajet qui vient de passer 'actif'.
function notifierAlertesPourTrajet(trip) {
  const alertes = db
    .prepare(
      `SELECT * FROM alertes
       WHERE actif = 1 AND ville_depart = ? AND ville_arrivee = ?`
    )
    .all(trip.ville_depart, trip.ville_arrivee);

  const message = `Nouveau trajet ${trip.ville_depart} → ${trip.ville_arrivee} le ${trip.date_depart} à ${trip.heure_depart}, ${trip.prix_place} FCFA/place. Réservez sur IzyTrafic.`;
  const insert = db.prepare(
    'INSERT INTO notifications (user_id, trip_id, canal, message) VALUES (?, ?, ?, ?)'
  );

  alertes
    .filter((alerte) => verification.statutVoyageur(alerte.traveler_id).verifie) // toujours abonné au moment de l'envoi
    .forEach((alerte) => {
      insert.run(alerte.traveler_id, trip.id, 'sms', message);
      insert.run(alerte.traveler_id, trip.id, 'push', message);
    });
}

// ---------- Référentiel ----------

app.get('/api/villes', (req, res) => {
  res.json(villes);
});

app.get('/api/commissions', (req, res) => {
  res.json({
    chauffeur: commissions.chauffeur,
    voyageur: commissions.voyageur,
    lancement: {
      gratuitJusquau: commissions.lancement.gratuitJusquau,
      enCours: commissions.enPeriodeGratuite(),
    },
  });
});

// ---------- Authentification ----------

app.post('/api/register', (req, res) => {
  const { nom, telephone, password } = req.body || {};
  if (!nom || !telephone || !password) {
    return res.status(400).json({ error: 'Nom, téléphone et mot de passe sont requis.' });
  }
  if (String(password).length < 4) {
    return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 4 caractères.' });
  }
  const existing = db.prepare('SELECT id FROM users WHERE telephone = ?').get(telephone);
  if (existing) {
    return res.status(409).json({ error: 'Un compte existe déjà avec ce numéro de téléphone.' });
  }
  const password_hash = hashPassword(password);
  const info = db
    .prepare('INSERT INTO users (nom, telephone, password_hash) VALUES (?, ?, ?)')
    .run(nom.trim(), telephone.trim(), password_hash);
  const token = createSession(info.lastInsertRowid);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json(Object.assign({ token }, profilComplet(user)));
});

app.post('/api/login', (req, res) => {
  const { telephone, password } = req.body || {};
  if (!telephone || !password) {
    return res.status(400).json({ error: 'Téléphone et mot de passe sont requis.' });
  }
  const user = db.prepare('SELECT * FROM users WHERE telephone = ?').get(telephone.trim());
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Téléphone ou mot de passe incorrect.' });
  }
  const token = createSession(user.id);
  res.json(Object.assign({ token }, profilComplet(user)));
});

app.post('/api/logout', requireAuth, (req, res) => {
  destroySession(req.token);
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json(profilComplet(req.user));
});

// ---------- Trajets (rubrique Chauffeur) ----------

app.post('/api/trips', requireAuth, (req, res) => {
  const {
    ville_depart,
    ville_arrivee,
    date_depart,
    heure_depart,
    places_disponibles,
    prix_place,
    vehicule,
    plaque_immatriculation,
    point_rencontre,
    moyens_paiement,
    notes,
    climatisation,
    bagages_acceptes,
    surcharge,
    arrets,
  } = req.body || {};

  if (!ville_depart || !ville_arrivee || !date_depart || !heure_depart) {
    return res.status(400).json({ error: 'Ville de départ, ville d\'arrivée, date et heure sont requis.' });
  }
  if (ville_depart === ville_arrivee) {
    return res.status(400).json({ error: 'La ville de départ et la ville d\'arrivée doivent être différentes.' });
  }
  if (!plaque_immatriculation || !plaque_immatriculation.trim()) {
    return res.status(400).json({ error: 'La plaque d\'immatriculation du véhicule est requise.' });
  }
  if (!point_rencontre || !point_rencontre.trim()) {
    return res.status(400).json({ error: 'Le point de rencontre est requis.' });
  }
  const moyens = Array.isArray(moyens_paiement) ? moyens_paiement.filter(Boolean) : [];
  if (moyens.length === 0 || moyens.some((m) => !MOYENS_PAIEMENT_VALIDES.includes(m))) {
    return res.status(400).json({
      error: `Sélectionnez au moins un moyen de paiement valide (${MOYENS_PAIEMENT_VALIDES.join(', ')}).`,
    });
  }
  const places = parseInt(places_disponibles, 10);
  const prix = parseInt(prix_place, 10);
  if (!Number.isInteger(places) || places < 1 || places > 20) {
    return res.status(400).json({ error: 'Le nombre de places doit être compris entre 1 et 20.' });
  }
  if (!Number.isInteger(prix) || prix < 0) {
    return res.status(400).json({ error: 'Le prix par place doit être un nombre positif (FCFA).' });
  }
  if (date_depart < todayISO()) {
    return res.status(400).json({ error: 'La date de départ ne peut pas être dans le passé.' });
  }
  const arretsValides = itineraire.validerArrets(ville_depart, ville_arrivee, prix, arrets);
  if (!arretsValides.valide) {
    return res.status(400).json({ error: arretsValides.error });
  }

  // Statut recalculé en direct à partir des documents à jour : un chauffeur
  // déjà vérifié dont un document vient d'expirer repasse automatiquement
  // en modération ici, sans intervention manuelle.
  const verifie = verification.statutChauffeur(req.user.id).verifie;
  const type_chauffeur = verifie ? 'abonne' : 'ponctuel';
  const statut = verifie ? 'actif' : 'en_attente_moderation';

  const info = db
    .prepare(
      `INSERT INTO trips
        (driver_id, ville_depart, ville_arrivee, date_depart, heure_depart, places_total, places_disponibles,
         prix_place, vehicule, plaque_immatriculation, point_rencontre, moyens_paiement, notes,
         climatisation, bagages_acceptes, surcharge, arrets, type_chauffeur, statut)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      req.user.id,
      ville_depart,
      ville_arrivee,
      date_depart,
      heure_depart,
      places,
      places,
      prix,
      (vehicule || '').trim(),
      plaque_immatriculation.trim().toUpperCase(),
      point_rencontre.trim(),
      moyens.join(','),
      (notes || '').trim(),
      climatisation ? 1 : 0,
      bagages_acceptes ? 1 : 0,
      surcharge ? 1 : 0,
      JSON.stringify(arretsValides.arrets),
      type_chauffeur,
      statut
    );

  const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(info.lastInsertRowid);
  if (trip.statut === 'actif') notifierAlertesPourTrajet(trip);

  res.status(201).json({
    trip,
    message:
      statut === 'actif'
        ? 'Trajet publié et visible immédiatement (chauffeur vérifié).'
        : 'Trajet enregistré, en attente de modération avant d\'être visible aux voyageurs.',
  });
});

// Recherche publique de trajets (rubrique Voyageurs). Les trajets de
// chauffeurs vérifiés ("abonnés") sont affichés en priorité. Le point de
// rencontre exact et la plaque ne sont révélés qu'après réservation
// confirmée — évite de contourner la plateforme.
// depart/arrivee peuvent être n'importe quel point de la route d'un trajet
// (pas seulement ses deux extrémités publiées) : un trajet Douala -> Yaoundé
// avec des arrêts à Edéa/Pouma/Boumnyebel apparaît aussi pour une recherche
// Edéa -> Yaoundé. Le filtrage sur la route se fait en JS (JSON en base).
app.get('/api/trips', (req, res) => {
  const { depart, arrivee, date } = req.query;
  let sql = `
    SELECT trips.id, trips.driver_id, trips.ville_depart, trips.ville_arrivee, trips.date_depart, trips.heure_depart,
           trips.places_disponibles, trips.prix_place, trips.vehicule, trips.moyens_paiement,
           trips.notes, trips.climatisation, trips.bagages_acceptes, trips.surcharge, trips.arrets,
           trips.type_chauffeur, users.nom AS chauffeur_nom
    FROM trips JOIN users ON users.id = trips.driver_id
    WHERE trips.statut = 'actif'
      AND trips.places_disponibles > 0
      AND trips.date_depart >= ?
  `;
  const params = [todayISO()];
  if (date) {
    sql += ' AND trips.date_depart = ?';
    params.push(date);
  }
  sql += " ORDER BY CASE WHEN trips.type_chauffeur = 'abonne' THEN 0 ELSE 1 END, trips.date_depart ASC, trips.heure_depart ASC";

  const trips = db
    .prepare(sql)
    .all(...params)
    .map((t) => ({ ...t, route: itineraire.construireRoute(t) }))
    .filter((t) => itineraire.dessertTrajet(t.route, depart || null, arrivee || null));

  res.json(
    trips.map(({ driver_id, arrets, ...t }) => {
      const segment = depart && arrivee ? itineraire.trouverSegment(t.route, depart, arrivee) : null;
      return {
        ...t,
        moyens_paiement: t.moyens_paiement.split(','),
        // L'historique (avantage concret du statut vérifié) n'est affiché que
        // pour les chauffeurs vérifiés — un chauffeur ponctuel n'en a pas encore.
        historique: t.type_chauffeur === 'abonne' ? historique.historiqueChauffeur(driver_id) : null,
        // La note moyenne, elle, reste visible pour tous les chauffeurs (même
        // ponctuels) : c'est un signal de confiance indépendant du statut
        // documentaire, construit trajet après trajet.
        avis: avis.noteMoyenne(driver_id),
        // Prix du tronçon exact recherché, si la recherche précisait un
        // départ ET une arrivée (peut différer du prix plein du trajet).
        prix_segment: segment ? segment.prix : null,
      };
    })
  );
});

app.get('/api/trips/mine', requireAuth, (req, res) => {
  const trips = db
    .prepare('SELECT * FROM trips WHERE driver_id = ? ORDER BY date_depart DESC')
    .all(req.user.id);

  const withBookings = trips.map((trip) => {
    const bookings = db
      .prepare(
        `SELECT bookings.id, bookings.places, bookings.statut, bookings.created_at,
                bookings.montee, bookings.descente, bookings.prix_paye,
                bookings.code_verification, bookings.code_verifie_par_chauffeur, bookings.commission_fcfa,
                users.nom AS voyageur_nom, users.telephone AS voyageur_telephone
         FROM bookings JOIN users ON users.id = bookings.traveler_id
         WHERE bookings.trip_id = ? AND bookings.statut = 'confirmee'
         ORDER BY bookings.created_at ASC`
      )
      .all(trip.id);
    return {
      ...trip,
      moyens_paiement: trip.moyens_paiement.split(','),
      route: itineraire.construireRoute(trip),
      bookings,
    };
  });

  res.json(withBookings);
});

app.delete('/api/trips/:id', requireAuth, (req, res) => {
  const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.params.id);
  if (!trip) return res.status(404).json({ error: 'Trajet introuvable.' });
  if (trip.driver_id !== req.user.id) {
    return res.status(403).json({ error: 'Vous ne pouvez annuler que vos propres trajets.' });
  }
  db.prepare("UPDATE trips SET statut = 'annule' WHERE id = ?").run(trip.id);
  res.json({ ok: true });
});

// Le chauffeur saisit le code communiqué de vive voix par le passager à la
// prise en charge, pour confirmer qu'il correspond bien à une réservation.
app.post('/api/trips/:id/verifier-code', requireAuth, (req, res) => {
  const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.params.id);
  if (!trip || trip.driver_id !== req.user.id) {
    return res.status(404).json({ error: 'Trajet introuvable.' });
  }
  const { code } = req.body || {};
  const booking = db
    .prepare(
      `SELECT bookings.*, users.nom AS voyageur_nom
       FROM bookings JOIN users ON users.id = bookings.traveler_id
       WHERE bookings.trip_id = ? AND bookings.code_verification = ? AND bookings.statut = 'confirmee'`
    )
    .get(trip.id, String(code || '').trim());

  if (!booking) {
    return res.status(404).json({ error: 'Code invalide pour ce trajet. Ne faites pas monter cette personne sans réservation confirmée.' });
  }
  db.prepare('UPDATE bookings SET code_verifie_par_chauffeur = 1 WHERE id = ?').run(booking.id);
  res.json({ ok: true, voyageur_nom: booking.voyageur_nom, places: booking.places });
});

// ---------- Réservations (rubrique Voyageurs) ----------

app.post('/api/trips/:id/reserver', requireAuth, (req, res) => {
  const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.params.id);
  if (!trip || trip.statut !== 'actif') {
    return res.status(404).json({ error: 'Trajet introuvable ou annulé.' });
  }
  if (trip.driver_id === req.user.id) {
    return res.status(400).json({ error: 'Vous ne pouvez pas réserver votre propre trajet.' });
  }
  const places = parseInt((req.body || {}).places, 10) || 1;
  if (places < 1) {
    return res.status(400).json({ error: 'Le nombre de places réservées doit être au moins 1.' });
  }
  if (places > trip.places_disponibles) {
    return res.status(409).json({ error: `Seulement ${trip.places_disponibles} place(s) disponible(s).` });
  }

  // montee/descente : par défaut le trajet complet tel que publié. Un
  // voyageur peut aussi réserver un tronçon (ex. Edéa -> Yaoundé) si le
  // chauffeur a déclaré des arrêts intermédiaires sur ce trajet.
  const route = itineraire.construireRoute(trip);
  const montee = (req.body || {}).montee || trip.ville_depart;
  const descente = (req.body || {}).descente || trip.ville_arrivee;
  const segment = itineraire.trouverSegment(route, montee, descente);
  if (!segment) {
    return res.status(400).json({
      error: `Trajet invalide : "${montee}" -> "${descente}" ne correspond pas à un tronçon de cette annonce.`,
    });
  }

  const code = genererCodeVerification();
  const type_voyageur = verification.statutVoyageur(req.user.id).verifie ? 'abonne' : 'ponctuel';
  const commission_fcfa = commissions.calculerCommission(trip.type_chauffeur, segment.prix, places);

  db.prepare(
    `INSERT INTO bookings (trip_id, traveler_id, places, montee, descente, prix_paye, code_verification, type_voyageur, commission_fcfa)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(trip.id, req.user.id, places, montee, descente, segment.prix, code, type_voyageur, commission_fcfa);

  // Simplification assumée pour ce prototype : la place reste bloquée pour
  // tout le trajet, même si ce voyageur descend avant l'arrivée finale (pas
  // de suivi de disponibilité par tronçon — voir la note dans db.js).
  db.prepare('UPDATE trips SET places_disponibles = places_disponibles - ? WHERE id = ?').run(
    places,
    trip.id
  );

  const chauffeur = db.prepare('SELECT nom, telephone FROM users WHERE id = ?').get(trip.driver_id);
  const updatedTrip = db.prepare('SELECT * FROM trips WHERE id = ?').get(trip.id);
  res.status(201).json({
    ok: true,
    message: 'Réservation confirmée. Gardez votre code : donnez-le au chauffeur à la prise en charge pour confirmer votre identité.',
    code_verification: code,
    chauffeur,
    plaque_immatriculation: trip.plaque_immatriculation,
    montee,
    descente,
    prix_paye: segment.prix,
    // Le point de rencontre précis n'est déclaré que pour la ville de départ
    // du trajet ; pour une montée à un arrêt intermédiaire, il se convient
    // par téléphone directement avec le chauffeur (voir README).
    point_rencontre: montee === trip.ville_depart ? trip.point_rencontre
      : `À convenir par téléphone avec le chauffeur (montée à ${montee}).`,
    vehicule: trip.vehicule,
    moyens_paiement: trip.moyens_paiement.split(','),
    trip: { ...updatedTrip, moyens_paiement: updatedTrip.moyens_paiement.split(','), route },
  });
});

app.get('/api/reservations/mine', requireAuth, (req, res) => {
  const rows = db
    .prepare(
      `SELECT bookings.id AS booking_id, bookings.places, bookings.statut AS booking_statut, bookings.created_at,
              bookings.montee, bookings.descente, bookings.prix_paye,
              bookings.code_verification, bookings.code_verifie_par_chauffeur,
              trips.id AS trip_id, trips.ville_depart, trips.ville_arrivee, trips.date_depart, trips.heure_depart,
              trips.prix_place, trips.vehicule, trips.plaque_immatriculation, trips.point_rencontre,
              trips.moyens_paiement, trips.statut AS trip_statut,
              users.nom AS chauffeur_nom, users.telephone AS chauffeur_telephone
       FROM bookings
       JOIN trips ON trips.id = bookings.trip_id
       JOIN users ON users.id = trips.driver_id
       WHERE bookings.traveler_id = ?
       ORDER BY trips.date_depart DESC`
    )
    .all(req.user.id);
  res.json(
    rows.map((r) => ({
      ...r,
      moyens_paiement: r.moyens_paiement.split(','),
      point_rencontre: r.montee === r.ville_depart
        ? r.point_rencontre
        : `À convenir par téléphone avec le chauffeur (montée à ${r.montee}).`,
    }))
  );
});

app.delete('/api/reservations/:id', requireAuth, (req, res) => {
  const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(req.params.id);
  if (!booking) return res.status(404).json({ error: 'Réservation introuvable.' });
  if (booking.traveler_id !== req.user.id) {
    return res.status(403).json({ error: 'Vous ne pouvez annuler que vos propres réservations.' });
  }
  if (booking.statut === 'annulee') {
    return res.json({ ok: true });
  }
  db.prepare("UPDATE bookings SET statut = 'annulee' WHERE id = ?").run(booking.id);
  db.prepare('UPDATE trips SET places_disponibles = places_disponibles + ? WHERE id = ?').run(
    booking.places,
    booking.trip_id
  );
  res.json({ ok: true });
});

// ---------- Alertes (voyageurs vérifiés) ----------

app.post('/api/alertes', requireAuth, (req, res) => {
  if (!verification.statutVoyageur(req.user.id).verifie) {
    return res.status(403).json({
      error: 'Les alertes sont réservées aux voyageurs vérifiés (pièce d\'identité valide en base). Passez par un administrateur pour faire vérifier votre document.',
    });
  }
  const { ville_depart, ville_arrivee } = req.body || {};
  if (!ville_depart || !ville_arrivee) {
    return res.status(400).json({ error: 'Ville de départ et ville d\'arrivée sont requises.' });
  }
  const info = db
    .prepare('INSERT INTO alertes (traveler_id, ville_depart, ville_arrivee) VALUES (?, ?, ?)')
    .run(req.user.id, ville_depart, ville_arrivee);
  const alerte = db.prepare('SELECT * FROM alertes WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json({ alerte });
});

app.get('/api/alertes/mine', requireAuth, (req, res) => {
  const alertes = db
    .prepare('SELECT * FROM alertes WHERE traveler_id = ? ORDER BY created_at DESC')
    .all(req.user.id);
  res.json(alertes);
});

app.delete('/api/alertes/:id', requireAuth, (req, res) => {
  const alerte = db.prepare('SELECT * FROM alertes WHERE id = ?').get(req.params.id);
  if (!alerte || alerte.traveler_id !== req.user.id) {
    return res.status(404).json({ error: 'Alerte introuvable.' });
  }
  db.prepare('DELETE FROM alertes WHERE id = ?').run(alerte.id);
  res.json({ ok: true });
});

// ---------- Notifications (simulation SMS + push/email) ----------

app.get('/api/notifications/mine', requireAuth, (req, res) => {
  const rows = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(req.user.id);
  res.json(rows);
});

app.post('/api/notifications/:id/lu', requireAuth, (req, res) => {
  db.prepare('UPDATE notifications SET lu = 1 WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ ok: true });
});

// ---------- Avis (notation après trajet, dans les deux sens) ----------

// Réservations pour lesquelles l'utilisateur connecté (chauffeur ou
// voyageur selon le cas) peut encore laisser un avis.
app.get('/api/avis/a-donner', requireAuth, (req, res) => {
  res.json(avis.avisEnAttente(req.user.id));
});

// Avis reçus par l'utilisateur connecté, plus sa note moyenne globale.
app.get('/api/avis/recus', requireAuth, (req, res) => {
  res.json({ ...avis.noteMoyenne(req.user.id), avis: avis.avisRecus(req.user.id) });
});

app.post('/api/avis', requireAuth, (req, res) => {
  const { booking_id, note, commentaire } = req.body || {};
  const booking = db
    .prepare(
      `SELECT bookings.*, trips.driver_id, trips.date_depart
       FROM bookings JOIN trips ON trips.id = bookings.trip_id
       WHERE bookings.id = ?`
    )
    .get(booking_id);
  if (!booking) return res.status(404).json({ error: 'Réservation introuvable.' });
  if (booking.statut !== 'confirmee') {
    return res.status(400).json({ error: 'Réservation annulée : impossible de laisser un avis.' });
  }
  if (!booking.code_verifie_par_chauffeur) {
    return res.status(403).json({
      error: 'Avis réservé aux trajets où le code a été vérifié par le chauffeur — preuve que le trajet a réellement eu lieu.',
    });
  }
  if (booking.date_depart >= todayISO()) {
    return res.status(400).json({ error: 'Ce trajet n\'a pas encore eu lieu.' });
  }

  let role_auteur;
  let cible_id;
  if (req.user.id === booking.driver_id) {
    role_auteur = 'chauffeur';
    cible_id = booking.traveler_id;
  } else if (req.user.id === booking.traveler_id) {
    role_auteur = 'voyageur';
    cible_id = booking.driver_id;
  } else {
    return res.status(403).json({ error: 'Vous n\'êtes pas concerné par cette réservation.' });
  }

  const noteInt = parseInt(note, 10);
  if (!Number.isInteger(noteInt) || noteInt < 1 || noteInt > 5) {
    return res.status(400).json({ error: 'La note doit être un nombre entier entre 1 et 5.' });
  }

  try {
    db.prepare(
      `INSERT INTO avis (booking_id, trip_id, auteur_id, cible_id, role_auteur, note, commentaire)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(booking.id, booking.trip_id, req.user.id, cible_id, role_auteur, noteInt, (commentaire || '').trim());
  } catch (e) {
    return res.status(409).json({ error: 'Vous avez déjà laissé un avis pour ce trajet.' });
  }

  res.status(201).json({ ok: true });
});

// ---------- Documents (dépôt par l'utilisateur lui-même) ----------

// L'utilisateur dépose son propre document (avec une photo optionnelle en
// base64) ; il reste 'en_attente' tant qu'un admin ne l'a pas revu — aucun
// document auto-déclaré ne compte pour le statut vérifié avant ce contrôle.
app.post('/api/documents', requireAuth, (req, res) => {
  const { type, numero, date_expiration, image_base64 } = req.body || {};
  if (!TYPES_DOCUMENT_VALIDES.includes(type)) {
    return res.status(400).json({ error: `Type de document invalide (${TYPES_DOCUMENT_VALIDES.join(', ')}).` });
  }
  if (!date_expiration) {
    return res.status(400).json({ error: 'La date d\'expiration est requise.' });
  }
  if (image_base64 && image_base64.length > 6 * 1024 * 1024) {
    return res.status(400).json({ error: 'Photo trop volumineuse (6 Mo maximum).' });
  }
  db.prepare(
    `INSERT INTO documents (user_id, type, numero, date_expiration, image_base64, statut_admin)
     VALUES (?, ?, ?, ?, ?, 'en_attente')`
  ).run(req.user.id, type, (numero || '').trim(), date_expiration, image_base64 || null);

  res.status(201).json(profilComplet(req.user));
});

// Certificat de perte : renvoie le document complet (avec sa photo) pour que
// l'utilisateur puisse l'imprimer et l'utiliser comme copie de secours en
// cas de perte du document physique. Restreint au propriétaire du document.
app.get('/api/documents/:id/certificat', requireAuth, (req, res) => {
  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
  if (!doc || doc.user_id !== req.user.id) {
    return res.status(404).json({ error: 'Document introuvable.' });
  }
  const expire = doc.statut_admin === 'approuve' && doc.date_expiration < todayISO();
  res.json({
    document: { ...doc, statut_affiche: expire ? 'expire' : doc.statut_admin },
    user: publicUser(req.user),
  });
});

app.get('/api/documents/mine', requireAuth, (req, res) => {
  const documents = db
    .prepare(
      `SELECT id, type, numero, date_expiration, statut_admin, motif_rejet, verifie_le, created_at,
              (image_base64 IS NOT NULL) AS a_une_photo
       FROM documents WHERE user_id = ? ORDER BY created_at DESC`
    )
    .all(req.user.id);
  res.json(documents.map((d) => ({ ...d, a_une_photo: !!d.a_une_photo })));
});

// ---------- Administration (modération + documents) ----------

app.get('/api/admin/trips/en-attente', requireAuth, requireAdmin, (req, res) => {
  const trips = db
    .prepare(
      `SELECT trips.*, users.nom AS chauffeur_nom, users.telephone AS chauffeur_telephone
       FROM trips JOIN users ON users.id = trips.driver_id
       WHERE trips.statut = 'en_attente_moderation'
       ORDER BY trips.created_at ASC`
    )
    .all();
  res.json(trips.map((t) => ({ ...t, moyens_paiement: t.moyens_paiement.split(',') })));
});

// Aucune annonce ne peut être validée tant qu'il manque, ne serait-ce
// qu'un seul, des documents requis pour le chauffeur — la modération
// manuelle ne permet pas de contourner cette règle.
app.post('/api/admin/trips/:id/valider', requireAuth, requireAdmin, (req, res) => {
  const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.params.id);
  if (!trip) return res.status(404).json({ error: 'Trajet introuvable.' });

  const statutChauffeur = verification.statutChauffeur(trip.driver_id);
  if (!statutChauffeur.verifie) {
    const manquants = statutChauffeur.documents
      .filter((d) => !d.valide)
      .map((d) => `${d.label} (${d.statut})`);
    return res.status(400).json({
      error: `Impossible de valider : dossier chauffeur incomplet — ${manquants.join(', ')}. Complétez ou approuvez ces documents avant de valider ce trajet.`,
    });
  }

  // Le dossier est désormais complet : le chauffeur devient "vérifié" pour
  // de bon (pas seulement pour ce trajet), ses prochaines annonces se
  // publieront donc directement.
  db.prepare("UPDATE trips SET statut = 'actif', motif_refus = NULL, type_chauffeur = 'abonne' WHERE id = ?").run(trip.id);
  const updated = db.prepare('SELECT * FROM trips WHERE id = ?').get(trip.id);
  notifierAlertesPourTrajet(updated);
  res.json({ ok: true, trip: updated });
});

app.post('/api/admin/trips/:id/refuser', requireAuth, requireAdmin, (req, res) => {
  const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.params.id);
  if (!trip) return res.status(404).json({ error: 'Trajet introuvable.' });
  const motif = (req.body || {}).motif || 'Non conforme aux règles de la plateforme.';
  db.prepare("UPDATE trips SET statut = 'refuse', motif_refus = ? WHERE id = ?").run(motif, trip.id);
  res.json({ ok: true });
});

app.get('/api/admin/users', requireAuth, requireAdmin, (req, res) => {
  const users = db.prepare('SELECT * FROM users ORDER BY created_at DESC').all();
  res.json(users.map(publicUser));
});

// Statut détaillé (chauffeur + voyageur) et documents d'un utilisateur,
// pour que l'admin voie ce qui manque ou a expiré avant d'en ajouter un.
app.get('/api/admin/users/:id/documents', requireAuth, requireAdmin, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'Utilisateur introuvable.' });
  const documents = db
    .prepare(
      `SELECT id, type, numero, date_expiration, statut_admin, motif_rejet, verifie_le, created_at,
              (image_base64 IS NOT NULL) AS a_une_photo
       FROM documents WHERE user_id = ? ORDER BY type, created_at DESC`
    )
    .all(user.id);
  res.json({
    user: publicUser(user),
    documents: documents.map((d) => ({ ...d, a_une_photo: !!d.a_une_photo })),
    statutChauffeur: verification.statutChauffeur(user.id),
    statutVoyageur: verification.statutVoyageur(user.id),
  });
});

// Enregistre directement un document déjà approuvé pour un utilisateur (cas
// où l'admin a lui-même contrôlé le document — présentation physique, photo
// WhatsApp reçue hors plateforme — sans passer par une soumission en attente).
app.post('/api/admin/users/:id/documents', requireAuth, requireAdmin, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'Utilisateur introuvable.' });
  const { type, numero, date_expiration } = req.body || {};
  if (!TYPES_DOCUMENT_VALIDES.includes(type)) {
    return res.status(400).json({ error: `Type de document invalide (${TYPES_DOCUMENT_VALIDES.join(', ')}).` });
  }
  if (!date_expiration) {
    return res.status(400).json({ error: 'La date d\'expiration est requise.' });
  }
  db.prepare(
    `INSERT INTO documents (user_id, type, numero, date_expiration, statut_admin, verifie_le)
     VALUES (?, ?, ?, ?, 'approuve', datetime('now'))`
  ).run(user.id, type, (numero || '').trim(), date_expiration);

  res.status(201).json({
    statutChauffeur: verification.statutChauffeur(user.id),
    statutVoyageur: verification.statutVoyageur(user.id),
  });
});

// File d'attente des documents déposés par les utilisateurs eux-mêmes, en
// attente de revue par un administrateur.
app.get('/api/admin/documents/en-attente', requireAuth, requireAdmin, (req, res) => {
  const documents = db
    .prepare(
      `SELECT documents.id, documents.type, documents.numero, documents.date_expiration, documents.created_at,
              documents.image_base64, users.id AS user_id, users.nom AS user_nom, users.telephone AS user_telephone
       FROM documents JOIN users ON users.id = documents.user_id
       WHERE documents.statut_admin = 'en_attente'
       ORDER BY documents.created_at ASC`
    )
    .all();
  res.json(documents);
});

app.post('/api/admin/documents/:id/approuver', requireAuth, requireAdmin, (req, res) => {
  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Document introuvable.' });
  const date_expiration = (req.body || {}).date_expiration || doc.date_expiration;
  db.prepare(
    "UPDATE documents SET statut_admin = 'approuve', date_expiration = ?, motif_rejet = NULL, verifie_le = datetime('now') WHERE id = ?"
  ).run(date_expiration, doc.id);
  res.json({
    ok: true,
    statutChauffeur: verification.statutChauffeur(doc.user_id),
    statutVoyageur: verification.statutVoyageur(doc.user_id),
  });
});

app.post('/api/admin/documents/:id/rejeter', requireAuth, requireAdmin, (req, res) => {
  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Document introuvable.' });
  const motif = (req.body || {}).motif || 'Document illisible ou non conforme.';
  db.prepare(
    "UPDATE documents SET statut_admin = 'rejete', motif_rejet = ?, verifie_le = datetime('now') WHERE id = ?"
  ).run(motif, doc.id);
  res.json({ ok: true });
});

// ---------- Démarrage ----------

app.listen(PORT, () => {
  console.log(`IzyTrafic est lancé : http://localhost:${PORT}`);
});
