// avis.js — notation après trajet (chauffeur <-> voyageur). Verrouillée sur
// une réservation dont le code a été vérifié par le chauffeur : c'est la
// même preuve "le trajet a réellement eu lieu" que celle utilisée pour
// l'historique du chauffeur (voir historique.js), réutilisée ici pour
// empêcher les faux avis sur des trajets jamais effectués.
'use strict';

const db = require('./db');

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

// Note moyenne reçue par un utilisateur, tous rôles confondus (en tant que
// chauffeur ou voyageur) — c'est la réputation globale de la personne.
function noteMoyenne(userId) {
  const row = db
    .prepare('SELECT AVG(note) AS moyenne, COUNT(*) AS nombre FROM avis WHERE cible_id = ?')
    .get(userId);
  return {
    moyenne: row.nombre > 0 ? Math.round(row.moyenne * 10) / 10 : null,
    nombre: row.nombre,
  };
}

// Avis reçus par un utilisateur, avec le contexte du trajet et le rôle dans
// lequel il a été noté (déduit du rôle de l'auteur : un chauffeur qui note
// note toujours un voyageur, et inversement).
function avisRecus(userId) {
  const rows = db
    .prepare(
      `SELECT avis.id, avis.note, avis.commentaire, avis.created_at, avis.role_auteur,
              users.nom AS auteur_nom, trips.ville_depart, trips.ville_arrivee, trips.date_depart
       FROM avis
       JOIN users ON users.id = avis.auteur_id
       JOIN trips ON trips.id = avis.trip_id
       WHERE avis.cible_id = ?
       ORDER BY avis.created_at DESC`
    )
    .all(userId);
  return rows.map((r) => ({
    ...r,
    role_cible: r.role_auteur === 'chauffeur' ? 'voyageur' : 'chauffeur',
  }));
}

// Réservations pour lesquelles l'utilisateur peut encore laisser un avis :
// trajet passé, code vérifié par le chauffeur (preuve du trajet réel), et
// pas déjà noté par lui pour cette réservation précise.
function avisEnAttente(userId) {
  const today = todayISO();

  const commeChauffeur = db
    .prepare(
      `SELECT bookings.id AS booking_id, trips.id AS trip_id, trips.ville_depart, trips.ville_arrivee,
              trips.date_depart, users.id AS autre_id, users.nom AS autre_nom, 'chauffeur' AS role_auteur
       FROM bookings
       JOIN trips ON trips.id = bookings.trip_id
       JOIN users ON users.id = bookings.traveler_id
       WHERE trips.driver_id = ?
         AND bookings.statut = 'confirmee'
         AND bookings.code_verifie_par_chauffeur = 1
         AND trips.date_depart < ?
         AND NOT EXISTS (SELECT 1 FROM avis WHERE avis.booking_id = bookings.id AND avis.auteur_id = ?)`
    )
    .all(userId, today, userId);

  const commeVoyageur = db
    .prepare(
      `SELECT bookings.id AS booking_id, trips.id AS trip_id, trips.ville_depart, trips.ville_arrivee,
              trips.date_depart, users.id AS autre_id, users.nom AS autre_nom, 'voyageur' AS role_auteur
       FROM bookings
       JOIN trips ON trips.id = bookings.trip_id
       JOIN users ON users.id = trips.driver_id
       WHERE bookings.traveler_id = ?
         AND bookings.statut = 'confirmee'
         AND bookings.code_verifie_par_chauffeur = 1
         AND trips.date_depart < ?
         AND NOT EXISTS (SELECT 1 FROM avis WHERE avis.booking_id = bookings.id AND avis.auteur_id = ?)`
    )
    .all(userId, today, userId);

  return [...commeChauffeur, ...commeVoyageur];
}

module.exports = { noteMoyenne, avisRecus, avisEnAttente };
