// verification.js — calcule EN DIRECT le statut "vérifié" d'un utilisateur à
// partir de ses documents, plutôt que de faire confiance à une valeur mise en
// cache. Résultat : dès qu'un document dépasse sa date d'expiration (ou n'a
// jamais été approuvé), le statut retombe automatiquement au prochain
// contrôle — pas besoin de tâche de fond pour "suspendre" un compte, et
// aucune annonce ne peut être publiée tant qu'un seul document manque.
'use strict';

const db = require('./db');

const DOCUMENTS_CHAUFFEUR = ['cni', 'permis_conduire', 'carte_grise', 'assurance', 'visite_technique'];
const DOCUMENTS_VOYAGEUR = ['cni'];

const LABELS_DOCUMENT = {
  cni: 'Carte nationale d\'identité',
  permis_conduire: 'Permis de conduire',
  carte_grise: 'Carte grise du véhicule',
  assurance: 'Assurance véhicule',
  visite_technique: 'Visite technique',
};

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function documentsDuType(userId, type) {
  return db
    .prepare('SELECT * FROM documents WHERE user_id = ? AND type = ? ORDER BY created_at DESC')
    .all(userId, type);
}

// Un type de document est "valide" s'il existe AU MOINS UNE soumission
// approuvée et non expirée (peu importe qu'une soumission plus récente,
// encore en attente ou rejetée, existe aussi). Le statut affiché reflète
// en priorité la situation la plus favorable, puis la plus récente.
function evaluerDocument(userId, type) {
  const docs = documentsDuType(userId, type);
  if (docs.length === 0) {
    return { type, label: LABELS_DOCUMENT[type], present: false, valide: false, statut: 'manquant' };
  }

  const approuveValide = docs.find((d) => d.statut_admin === 'approuve' && d.date_expiration >= todayISO());
  if (approuveValide) {
    return {
      type, label: LABELS_DOCUMENT[type], present: true, valide: true,
      statut: 'valide', date_expiration: approuveValide.date_expiration,
    };
  }

  const dernier = docs[0];
  if (dernier.statut_admin === 'en_attente') {
    return {
      type, label: LABELS_DOCUMENT[type], present: true, valide: false,
      statut: 'non_verifie', date_expiration: dernier.date_expiration,
    };
  }
  if (dernier.statut_admin === 'rejete') {
    return {
      type, label: LABELS_DOCUMENT[type], present: true, valide: false,
      statut: 'rejete', date_expiration: dernier.date_expiration, motif_rejet: dernier.motif_rejet,
    };
  }
  // Un document a bien été approuvé un jour, mais il est expiré et aucun
  // renouvellement n'est encore en attente ou approuvé.
  return {
    type, label: LABELS_DOCUMENT[type], present: true, valide: false,
    statut: 'expire', date_expiration: dernier.date_expiration,
  };
}

function statutPour(userId, typesRequis) {
  const documents = typesRequis.map((t) => evaluerDocument(userId, t));
  const verifie = documents.every((d) => d.valide);
  return { verifie, documents };
}

function statutChauffeur(userId) {
  return statutPour(userId, DOCUMENTS_CHAUFFEUR);
}

function statutVoyageur(userId) {
  return statutPour(userId, DOCUMENTS_VOYAGEUR);
}

module.exports = {
  DOCUMENTS_CHAUFFEUR,
  DOCUMENTS_VOYAGEUR,
  LABELS_DOCUMENT,
  statutChauffeur,
  statutVoyageur,
};
