// seed.js — données de démonstration (admin, chauffeurs, voyageurs, documents, trajets, alertes)
'use strict';

const db = require('./db');
const { hashPassword } = require('./auth');
const verification = require('./verification');
const commissions = require('./commissions');
const crypto = require('crypto');

function addDays(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

function ensureUser(nom, telephone, est_admin = 0) {
  let user = db.prepare('SELECT * FROM users WHERE telephone = ?').get(telephone);
  if (user) return user;
  const info = db
    .prepare('INSERT INTO users (nom, telephone, password_hash, est_admin) VALUES (?, ?, ?, ?)')
    .run(nom, telephone, hashPassword('demo1234'), est_admin);
  user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  console.log(`Compte créé : ${nom} (${telephone}) — mot de passe : demo1234`);
  return user;
}

// Document déjà approuvé, saisi directement par un admin (contrôle fait
// hors plateforme) — voir aussi soumettreDocumentEnAttente ci-dessous.
function ajouterDocument(user, type, date_expiration, numero = '') {
  db.prepare(
    `INSERT INTO documents (user_id, type, numero, date_expiration, statut_admin, verifie_le)
     VALUES (?, ?, ?, ?, 'approuve', datetime('now'))`
  ).run(user.id, type, numero, date_expiration);
}

// Document déposé par l'utilisateur lui-même, en attente de revue admin —
// pour démontrer la file d'attente de vérification.
function soumettreDocumentEnAttente(user, type, date_expiration, numero = '') {
  db.prepare(
    `INSERT INTO documents (user_id, type, numero, date_expiration, statut_admin)
     VALUES (?, ?, ?, ?, 'en_attente')`
  ).run(user.id, type, numero, date_expiration);
}

function addTrip(driver, trajet) {
  // Statut recalculé à partir des documents, comme le fera l'app en usage réel.
  const verifie = verification.statutChauffeur(driver.id).verifie;
  const type_chauffeur = verifie ? 'abonne' : 'ponctuel';
  const statut = type_chauffeur === 'abonne' ? 'actif' : 'en_attente_moderation';
  db.prepare(
    `INSERT INTO trips
      (driver_id, ville_depart, ville_arrivee, date_depart, heure_depart, places_total, places_disponibles,
       prix_place, vehicule, plaque_immatriculation, point_rencontre, moyens_paiement, notes,
       climatisation, bagages_acceptes, surcharge, arrets, type_chauffeur, statut)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    driver.id,
    trajet.ville_depart,
    trajet.ville_arrivee,
    trajet.date_depart,
    trajet.heure_depart,
    trajet.places,
    trajet.places,
    trajet.prix,
    trajet.vehicule,
    trajet.plaque,
    trajet.point_rencontre,
    trajet.moyens_paiement.join(','),
    trajet.notes || '',
    trajet.climatisation ? 1 : 0,
    trajet.bagages_acceptes ? 1 : 0,
    trajet.surcharge ? 1 : 0,
    JSON.stringify(trajet.arrets || []),
    type_chauffeur,
    statut
  );
}

// Trajet déjà passé, avec une réservation dont le code a été vérifié par le
// chauffeur — condition requise pour laisser un avis. Sert à démontrer la
// notation dans les deux sens (chauffeur <-> voyageur) dès le premier
// lancement, sans attendre qu'un vrai trajet arrive à échéance.
function addTrajetPasseAvecAvis(driver, traveler, trajet) {
  const verifie = verification.statutChauffeur(driver.id).verifie;
  const type_chauffeur = verifie ? 'abonne' : 'ponctuel';
  const info = db
    .prepare(
      `INSERT INTO trips
        (driver_id, ville_depart, ville_arrivee, date_depart, heure_depart, places_total, places_disponibles,
         prix_place, vehicule, plaque_immatriculation, point_rencontre, moyens_paiement, notes,
         climatisation, bagages_acceptes, surcharge, type_chauffeur, statut)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'actif')`
    )
    .run(
      driver.id, trajet.ville_depart, trajet.ville_arrivee, trajet.date_depart, trajet.heure_depart,
      trajet.places, trajet.places - 1, trajet.prix, trajet.vehicule, trajet.plaque, trajet.point_rencontre,
      trajet.moyens_paiement.join(','), trajet.notes || '',
      trajet.climatisation ? 1 : 0, trajet.bagages_acceptes ? 1 : 0, trajet.surcharge ? 1 : 0,
      type_chauffeur
    );
  const trip_id = info.lastInsertRowid;

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const type_voyageur = verification.statutVoyageur(traveler.id).verifie ? 'abonne' : 'ponctuel';
  const commission_fcfa = commissions.calculerCommission(type_chauffeur, trajet.prix, 1);
  const bookingInfo = db
    .prepare(
      `INSERT INTO bookings (trip_id, traveler_id, places, code_verification, type_voyageur, commission_fcfa, code_verifie_par_chauffeur)
       VALUES (?, ?, 1, ?, ?, ?, 1)`
    )
    .run(trip_id, traveler.id, code, type_voyageur, commission_fcfa);
  const booking_id = bookingInfo.lastInsertRowid;

  db.prepare(
    `INSERT INTO avis (booking_id, trip_id, auteur_id, cible_id, role_auteur, note, commentaire)
     VALUES (?, ?, ?, ?, 'chauffeur', ?, ?)`
  ).run(booking_id, trip_id, driver.id, traveler.id, 5, 'Voyageuse ponctuelle, à l\'heure au point de rencontre.');
  db.prepare(
    `INSERT INTO avis (booking_id, trip_id, auteur_id, cible_id, role_auteur, note, commentaire)
     VALUES (?, ?, ?, ?, 'voyageur', ?, ?)`
  ).run(booking_id, trip_id, traveler.id, driver.id, 5, 'Trajet confortable, chauffeur ponctuel et courtois.');
}

function seed() {
  const existing = db.prepare('SELECT COUNT(*) AS n FROM trips').get();
  if (existing.n > 0) {
    console.log('Des trajets existent déjà — pas de nouvelle donnée de démonstration ajoutée.');
    return;
  }

  ensureUser('Admin IzyTrafic', '600000000', 1);

  const paul = ensureUser('Paul Etoundi', '677000001');
  const marie = ensureUser('Marie Ngono', '699000002');
  const ibrahim = ensureUser('Ibrahim Sali', '655000003');
  const sarah = ensureUser('Sarah Vérifiée', '611000004');
  ensureUser('Junior Ponctuel', '622000005'); // voyageur ponctuel, aucun document

  // Paul : les 5 documents chauffeur sont valides -> statut "abonné" (vérifié).
  ['cni', 'permis_conduire', 'carte_grise', 'assurance', 'visite_technique'].forEach((type) =>
    ajouterDocument(paul, type, addDays(300))
  );

  // Marie : a déposé elle-même sa CNI (en attente de revue admin) mais
  // n'a encore fourni aucun des 4 autres documents chauffeur -> son statut
  // reste "non vérifié" tant que le dossier n'est pas complet, même une
  // fois cette CNI approuvée. Démontre la file d'attente de vérification.
  soumettreDocumentEnAttente(marie, 'cni', addDays(500));

  // Ibrahim : presque tout en règle, MAIS l'assurance a expiré la semaine
  // dernière -> démontre la suspension automatique du statut "abonné" :
  // malgré 4 documents valides sur 5, il repasse en "ponctuel" tant que
  // l'assurance n'est pas renouvelée.
  ['cni', 'permis_conduire', 'carte_grise', 'visite_technique'].forEach((type) =>
    ajouterDocument(ibrahim, type, addDays(300))
  );
  ajouterDocument(ibrahim, 'assurance', addDays(-7));

  // Sarah : CNI valide -> voyageuse vérifiée, éligible aux alertes.
  ajouterDocument(sarah, 'cni', addDays(1000));
  // Junior : voyageur ponctuel, pas de CNI en base -> pas d'alertes.

  console.log('Statuts calculés :');
  console.log('  Paul (chauffeur) :', verification.statutChauffeur(paul.id).verifie ? 'ABONNÉ (vérifié)' : 'ponctuel');
  console.log('  Marie (chauffeur) :', verification.statutChauffeur(marie.id).verifie ? 'abonné' : 'PONCTUEL');
  console.log('  Ibrahim (chauffeur) :', verification.statutChauffeur(ibrahim.id).verifie ? 'abonné' : 'PONCTUEL (assurance expirée)');
  console.log('  Sarah (voyageuse) :', verification.statutVoyageur(sarah.id).verifie ? 'ABONNÉE (vérifiée)' : 'ponctuelle');

  // Trajets du chauffeur vérifié : publiés instantanément.
  addTrip(paul, {
    ville_depart: 'Douala', ville_arrivee: 'Yaoundé',
    date_depart: addDays(1), heure_depart: '07:00',
    places: 3, prix: 4000, vehicule: 'Toyota Corolla grise',
    plaque: 'LT 123 AB', point_rencontre: 'Carrefour Ndokoti, devant la station Total',
    moyens_paiement: ['cash', 'orange_money'],
    // Arrêts intermédiaires réels sur cet axe : un voyageur peut réserver
    // uniquement Edéa -> Yaoundé, ou Douala -> Pouma, etc.
    arrets: [
      { ville: 'Edéa', prix_cumule: 1500 },
      { ville: 'Pouma', prix_cumule: 2500 },
      { ville: 'Boumnyebel', prix_cumule: 3000 },
    ],
    climatisation: true, bagages_acceptes: true, surcharge: false,
  });
  addTrip(paul, {
    ville_depart: 'Yaoundé', ville_arrivee: 'Douala',
    date_depart: addDays(2), heure_depart: '15:30',
    places: 2, prix: 4000, vehicule: 'Toyota Corolla grise',
    plaque: 'LT 123 AB', point_rencontre: 'Agence Général Express, Mvan',
    moyens_paiement: ['cash', 'orange_money', 'mtn_momo'],
    climatisation: true, bagages_acceptes: true, surcharge: false,
  });

  // Trajets des chauffeurs non vérifiés : en attente de modération.
  addTrip(marie, {
    ville_depart: 'Douala', ville_arrivee: 'Bafoussam',
    date_depart: addDays(1), heure_depart: '06:30',
    places: 4, prix: 6000, vehicule: 'Hyundai Tucson',
    plaque: 'LT 456 CD', point_rencontre: 'Rond-point Deido',
    moyens_paiement: ['cash', 'mtn_momo'],
    notes: 'Un sac par personne.',
    climatisation: true, bagages_acceptes: true, surcharge: false,
  });
  addTrip(marie, {
    ville_depart: 'Bafoussam', ville_arrivee: 'Douala',
    date_depart: addDays(3), heure_depart: '13:00',
    places: 3, prix: 6000, vehicule: 'Hyundai Tucson',
    plaque: 'LT 456 CD', point_rencontre: 'Marché A, devant la pharmacie',
    moyens_paiement: ['cash'],
    climatisation: true, bagages_acceptes: true, surcharge: false,
  });
  addTrip(ibrahim, {
    ville_depart: 'Yaoundé', ville_arrivee: 'Bamenda',
    date_depart: addDays(2), heure_depart: '08:00',
    places: 2, prix: 8000, vehicule: 'Nissan Pathfinder',
    plaque: 'CE 789 EF', point_rencontre: 'Carrefour Warda',
    moyens_paiement: ['cash', 'orange_money'],
    notes: 'Assurance en cours de renouvellement — en attente de modération.',
    climatisation: false, bagages_acceptes: true, surcharge: true,
  });

  // Alerte de démonstration : Sarah (voyageuse vérifiée) est intéressée par
  // Douala -> Yaoundé. Comme Paul est vérifié, son trajet ci-dessus a déjà
  // déclenché une notification simulée au moment de sa publication.
  db.prepare('INSERT INTO alertes (traveler_id, ville_depart, ville_arrivee) VALUES (?, ?, ?)').run(
    sarah.id, 'Douala', 'Yaoundé'
  );
  const trajetPaul = db
    .prepare("SELECT * FROM trips WHERE driver_id = ? AND ville_depart = 'Douala' AND ville_arrivee = 'Yaoundé'")
    .get(paul.id);
  if (trajetPaul) {
    ['sms', 'push'].forEach((canal) => {
      db.prepare('INSERT INTO notifications (user_id, trip_id, canal, message) VALUES (?, ?, ?, ?)').run(
        sarah.id, trajetPaul.id, canal,
        `Nouveau trajet Douala → Yaoundé le ${trajetPaul.date_depart} à ${trajetPaul.heure_depart}, ${trajetPaul.prix_place} FCFA/place. Réservez sur IzyTrafic.`
      );
    });
  }

  // Trajet passé de Paul avec Sarah, code déjà vérifié -> avis mutuels de
  // démonstration (visibles dans "Mon espace" > Avis reçus pour les deux
  // comptes, et la note moyenne de Paul apparaît sur ses trajets à venir).
  addTrajetPasseAvecAvis(paul, sarah, {
    ville_depart: 'Douala', ville_arrivee: 'Yaoundé',
    date_depart: addDays(-5), heure_depart: '07:00',
    places: 3, prix: 4000, vehicule: 'Toyota Corolla grise',
    plaque: 'LT 123 AB', point_rencontre: 'Carrefour Ndokoti, devant la station Total',
    moyens_paiement: ['cash', 'orange_money'],
    climatisation: true, bagages_acceptes: true, surcharge: false,
  });

  console.log('Trajets, documents, alertes et notifications de démonstration ajoutés.');
  console.log('Grille de commissions actuelle :', JSON.stringify({
    chauffeur_abonne: commissions.chauffeur.abonne.commissionPourcent + '%',
    chauffeur_ponctuel: commissions.chauffeur.ponctuel.commissionPourcent + '%',
  }));
}

seed();
