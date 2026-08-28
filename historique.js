// historique.js — historique d'un chauffeur (avantage concret du statut
// "vérifié" : contrairement à un chauffeur ponctuel, son passé sur la
// plateforme devient un signal de confiance visible des voyageurs).
'use strict';

const db = require('./db');

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function historiqueChauffeur(driverId) {
  const user = db.prepare('SELECT created_at FROM users WHERE id = ?').get(driverId);
  if (!user) return null;

  const trajets_publies = db
    .prepare("SELECT COUNT(*) AS n FROM trips WHERE driver_id = ? AND statut != 'refuse'")
    .get(driverId).n;

  const trajets_completes = db
    .prepare("SELECT COUNT(*) AS n FROM trips WHERE driver_id = ? AND statut = 'actif' AND date_depart < ?")
    .get(driverId, todayISO()).n;

  const passagers_verifies = db
    .prepare(
      `SELECT COALESCE(SUM(b.places), 0) AS n
       FROM bookings b JOIN trips t ON t.id = b.trip_id
       WHERE t.driver_id = ? AND b.code_verifie_par_chauffeur = 1`
    )
    .get(driverId).n;

  return {
    membre_depuis: user.created_at.slice(0, 10),
    trajets_publies,
    trajets_completes,
    passagers_verifies,
  };
}

module.exports = { historiqueChauffeur };
