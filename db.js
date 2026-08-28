// db.js — couche base de données (SQLite intégré à Node, module node:sqlite)
'use strict';

const path = require('path');
const { DatabaseSync } = require('node:sqlite');

// Chemin de la base configurable via DB_PATH (utile en production : sur
// Render par exemple, on pointe vers le disque persistant monté, ex.
// /var/data/data.sqlite, pour que les données survivent aux redéploiements).
// Par défaut, garde le comportement local historique (fichier à la racine du projet).
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.sqlite');
const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA foreign_keys = ON;');

// users : chauffeurs et voyageurs sont le même compte (une personne peut être
// les deux). Le statut "vérifié" n'est PAS stocké ici : il est recalculé à
// la demande à partir de la table documents (voir verification.js), pour
// que la suspension automatique en cas de document expiré soit toujours à
// jour, sans tâche de fond à faire tourner.
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nom TEXT NOT NULL,
  telephone TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  est_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

db.exec(`
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// documents : un enregistrement par soumission (un utilisateur peut en
// resoumettre un après rejet, ou le renouveler avant expiration — le
// dernier approuvé et non expiré fait foi, voir verification.js).
// type : 'cni' | 'permis_conduire' | 'carte_grise' | 'assurance' | 'visite_technique'.
// Un même CNI sert à la fois pour le statut chauffeur et le statut voyageur.
// statut_admin : 'en_attente' (déposé par l'utilisateur, pas encore revu) |
// 'approuve' (contrôlé et validé, par l'utilisateur ou directement par un
// admin) | 'rejete' (motif_rejet renseigné).
db.exec(`
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  numero TEXT,
  date_expiration TEXT NOT NULL,
  image_base64 TEXT,
  statut_admin TEXT NOT NULL DEFAULT 'en_attente',
  motif_rejet TEXT,
  verifie_le TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// trips.statut : 'en_attente_moderation' | 'actif' | 'refuse' | 'annule'
// type_chauffeur fige le statut du chauffeur (abonne/ponctuel) au moment de
// la publication, pour que la commission d'une réservation reste cohérente
// même si son statut de vérification change ensuite (document mis à jour
// ou expiré après coup).
db.exec(`
CREATE TABLE IF NOT EXISTS trips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  driver_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ville_depart TEXT NOT NULL,
  ville_arrivee TEXT NOT NULL,
  date_depart TEXT NOT NULL,
  heure_depart TEXT NOT NULL,
  places_total INTEGER NOT NULL,
  places_disponibles INTEGER NOT NULL,
  prix_place INTEGER NOT NULL,
  vehicule TEXT,
  plaque_immatriculation TEXT NOT NULL,
  point_rencontre TEXT NOT NULL,
  moyens_paiement TEXT NOT NULL,
  notes TEXT,
  climatisation INTEGER NOT NULL DEFAULT 0,
  bagages_acceptes INTEGER NOT NULL DEFAULT 0,
  surcharge INTEGER NOT NULL DEFAULT 0,
  -- arrets : arrêts intermédiaires déclarés par le chauffeur, dans l'ordre du
  -- trajet, stockés en JSON ('[]' si aucun) : [{ville, prix_cumule}, ...],
  -- prix_cumule étant le tarif depuis ville_depart jusqu'à cette ville (voir
  -- itineraire.js). Permet à un voyageur de réserver un tronçon du trajet
  -- (ex. Edéa -> Yaoundé sur une annonce Douala -> Yaoundé) sans que le
  -- chauffeur ait besoin de publier une annonce par tronçon possible.
  arrets TEXT NOT NULL DEFAULT '[]',
  type_chauffeur TEXT NOT NULL DEFAULT 'ponctuel',
  statut TEXT NOT NULL DEFAULT 'en_attente_moderation',
  motif_refus TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// bookings.code_verification : code individuel donné au voyageur, à
// communiquer au chauffeur lors de la prise en charge pour confirmer
// l'identité (couplé à la plaque/modèle affichés côté voyageur).
// bookings.montee/descente : villes de prise en charge et de dépose choisies
// par le voyageur sur la route du trajet (par défaut ville_depart/arrivee du
// trajet) ; prix_paye est le tarif de CE tronçon (voir itineraire.js), pas
// forcément le prix plein du trajet. Simplification assumée pour ce
// prototype : une place réservée reste bloquée sur tout le trajet même si
// le voyageur descend avant l'arrivée finale (pas de libération de place au
// niveau du tronçon) — plus simple et plus sûr (jamais de surbooking), quitte
// à parfois refuser du monde par excès de prudence sur un trajet à arrêts.
db.exec(`
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  traveler_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  places INTEGER NOT NULL,
  montee TEXT,
  descente TEXT,
  prix_paye INTEGER,
  code_verification TEXT NOT NULL,
  type_voyageur TEXT NOT NULL DEFAULT 'ponctuel',
  commission_fcfa INTEGER NOT NULL DEFAULT 0,
  statut TEXT NOT NULL DEFAULT 'confirmee',
  code_verifie_par_chauffeur INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// alertes : préférences de recherche sauvegardées par un voyageur abonné.
// Dès qu'un trajet validé correspond, une notification est générée.
db.exec(`
CREATE TABLE IF NOT EXISTS alertes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  traveler_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ville_depart TEXT NOT NULL,
  ville_arrivee TEXT NOT NULL,
  actif INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// notifications : simulation de l'envoi (SMS + push/email). Dans ce
// prototype, aucun SMS ou email n'est réellement envoyé — les messages
// sont enregistrés ici et affichés dans le centre de notifications de
// l'app. Une vraie passerelle (SMS/push) est un développement à part.
db.exec(`
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trip_id INTEGER REFERENCES trips(id) ON DELETE SET NULL,
  canal TEXT NOT NULL,
  message TEXT NOT NULL,
  lu INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// avis : notation après trajet, dans les deux sens (chauffeur -> voyageur et
// voyageur -> chauffeur). Verrouillé sur une réservation dont le code a été
// vérifié par le chauffeur (preuve que le trajet a réellement eu lieu) et
// dont la date est passée — pas d'avis possible sur un trajet fictif ou pas
// encore effectué. role_auteur indique qui écrit l'avis ('chauffeur' ou
// 'voyageur') ; un seul avis par réservation et par auteur (UNIQUE).
db.exec(`
CREATE TABLE IF NOT EXISTS avis (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  trip_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  auteur_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cible_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_auteur TEXT NOT NULL,
  note INTEGER NOT NULL CHECK (note BETWEEN 1 AND 5),
  commentaire TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (booking_id, auteur_id)
);
`);

module.exports = db;
