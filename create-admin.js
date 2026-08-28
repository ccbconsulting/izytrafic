// create-admin.js — crée (ou met à jour le mot de passe d') UN compte
// administrateur réel, pour la mise en production. Contrairement à seed.js,
// ce script ne crée AUCUN compte de démonstration, chauffeur, trajet ou
// avis fictif : uniquement l'admin, à partir de variables d'environnement.
//
// Usage (une seule fois après le premier déploiement, ou pour changer le
// mot de passe admin plus tard) :
//
//   ADMIN_NOM="Nom Complet" ADMIN_TELEPHONE="6XXXXXXXX" ADMIN_PASSWORD="un-mot-de-passe-solide" node create-admin.js
//
// Sur Render : Shell de l'instance (onglet "Shell" du service) puis lancer
// la commande ci-dessus avec vos propres valeurs.
'use strict';

const db = require('./db');
const { hashPassword } = require('./auth');

const nom = process.env.ADMIN_NOM;
const telephone = process.env.ADMIN_TELEPHONE;
const password = process.env.ADMIN_PASSWORD;

if (!nom || !telephone || !password) {
  console.error(
    'Merci de fournir ADMIN_NOM, ADMIN_TELEPHONE et ADMIN_PASSWORD en variables d\'environnement.\n' +
    'Exemple : ADMIN_NOM="Ludovic" ADMIN_TELEPHONE="6XXXXXXXX" ADMIN_PASSWORD="un-mot-de-passe-solide" node create-admin.js'
  );
  process.exit(1);
}

if (password.length < 8) {
  console.error('ADMIN_PASSWORD trop court (8 caractères minimum). Choisissez un mot de passe plus solide.');
  process.exit(1);
}

const existing = db.prepare('SELECT * FROM users WHERE telephone = ?').get(telephone);

if (existing) {
  db.prepare('UPDATE users SET password_hash = ?, est_admin = 1, nom = ? WHERE id = ?').run(
    hashPassword(password), nom, existing.id
  );
  console.log(`Compte existant (${telephone}) mis à jour en administrateur avec le nouveau mot de passe.`);
} else {
  db.prepare('INSERT INTO users (nom, telephone, password_hash, est_admin) VALUES (?, ?, ?, 1)').run(
    nom, telephone, hashPassword(password)
  );
  console.log(`Compte administrateur créé : ${nom} (${telephone}).`);
}
