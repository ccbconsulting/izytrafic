# IzyTrafic — Covoiturage interurbain (prototype v9)

Plateforme de mise en relation entre chauffeurs qui voyagent déjà d'une ville
camerounaise à une autre et voyageurs cherchant une place, sur les trajets
**interurbains uniquement**. Alternative organisée à l'autostop informel.

Cette version **fixe la grille de commissions** pour le lancement du pilote
sur le corridor Douala–Yaoundé (voir "Commissions et lancement" plus bas) :
5 % pour un chauffeur vérifié, 10 % plafonnés à 2000 FCFA pour un chauffeur
ponctuel, et **gratuit pour tout le monde pendant les 3 premiers mois** pour
ne pas freiner l'adoption. Elle inclut toujours les arrêts intermédiaires
(réserver un tronçon d'un trajet, ex. Edéa → Yaoundé sur une annonce Douala →
Yaoundé), le certificat de perte imprimable pour chaque document déposé, la
notation après trajet, le dépôt de documents en self-service (avec file de
revue admin), la publication verrouillée sur un dossier documentaire
complet, l'historique des chauffeurs vérifiés, et les conditions de voyage
(climatisation, bagages, surcharge) sur chaque annonce.

## Déploiement

Le projet est prêt pour un déploiement sur [Render](https://render.com) :

- `render.yaml` définit le service web (Node, plan Starter) et un disque
  persistant monté sur `/var/data`, pour que la base SQLite survive aux
  redéploiements (le chemin de la base est configurable via la variable
  d'environnement `DB_PATH`, qui pointe vers ce disque en production).
- `create-admin.js` crée le compte administrateur réel à partir de
  variables d'environnement (`ADMIN_NOM`, `ADMIN_TELEPHONE`,
  `ADMIN_PASSWORD`) — contrairement à `seed.js`, ce script ne crée aucun
  compte ou trajet de démonstration : `seed.js` est réservé aux tests
  locaux, jamais à la production.
- Voir le guide complet fourni séparément (`deploiement-render.md`) pour
  la marche à suivre pas à pas : dépôt GitHub, création du service Render,
  création de l'admin, tests avant ouverture au public.

## Design (v9 : rafraîchissement léger)

Avant la mise en ligne, l'interface a reçu un rafraîchissement visuel —
structure et fonctionnalités inchangées, mais plus soigné et pensé mobile
d'abord (une majorité de chauffeurs/voyageurs y accéderont depuis leur
téléphone) :

- Palette resserrée, ombres légères sur les cartes et boutons, états
  hover/focus visibles au clavier comme à la souris.
- Menu mobile en hamburger sous 720px de large (au lieu d'une barre de
  navigation qui débordait sur petit écran).
- Icônes sur les badges (moyens de paiement, climatisation, bagages,
  surcharge) pour une lecture plus rapide des annonces.
- Taille de police des champs de formulaire fixée à 16px pour éviter le
  zoom automatique de Safari sur iPhone à la saisie.
- Correctif d'un bug d'affichage : les formulaires (`form.panel`,
  `.grid-2`) utilisent CSS Grid, qui par défaut n'autorise pas un champ à
  rétrécir sous la taille de son contenu (`min-width: auto`) — un champ un
  peu large forçait alors tout le formulaire à déborder de son cadre. Fixé
  en forçant `min-width: 0` sur les éléments de grille.

Aucun changement de logique métier dans cette passe : les fichiers
JS/serveur ne sont touchés que pour de petits ajustements d'affichage
(icônes de badges, menu mobile, correction d'un double point dans le
bandeau de lancement).

## Installation et démarrage

Prérequis : Node.js **22.5 ou plus récent** (module SQLite intégré à Node,
`node:sqlite`, aucune compilation native nécessaire).

```bash
npm install
npm run seed     # (optionnel) crée les comptes et trajets de démonstration
npm start
```

Puis ouvrir **http://localhost:3000**.

### Comptes de démonstration (mot de passe : `demo1234`)

| Nom | Téléphone | Statut |
|---|---|---|
| Admin IzyTrafic | 600000000 | Administrateur (modération, documents) |
| Paul Etoundi | 677000001 | Chauffeur **vérifié** (5 documents à jour → publication immédiate) — son trajet Douala → Yaoundé de demain a des arrêts à Edéa/Pouma/Boumnyebel |
| Marie Ngono | 699000002 | Chauffeur **non vérifié** — a déposé elle-même sa CNI (en attente de revue admin), mais aucun des 4 autres documents chauffeur : son dossier reste incomplet même une fois la CNI approuvée |
| Ibrahim Sali | 655000003 | Chauffeur **non vérifié** — 4 documents sur 5 valides, mais son **assurance a expiré la semaine dernière** → statut automatiquement suspendu malgré le reste en règle |
| Sarah Vérifiée | 611000004 | Voyageuse **vérifiée** (CNI valide → alertes actives) — a un trajet passé avec Paul, noté dans les deux sens |
| Junior Ponctuel | 622000005 | Voyageur **non vérifié** (pas de CNI en base) |

Paul et Sarah ont un trajet passé en commun dont le code a été vérifié : ils
se sont mutuellement notés 5/5. Connectez-vous sur l'un des deux comptes et
ouvrez "Mon espace" → "Avis reçus" pour le voir, ou lancez une recherche
Douala → Yaoundé pour voir la note moyenne de Paul affichée sur ses trajets.

Quatre scénarios à essayer :
- **Arrêt intermédiaire** : recherchez un trajet Edéa → Yaoundé (ou Douala →
  Pouma) : le trajet de Paul apparaît avec le tarif du tronçon exact, alors
  que son annonce est publiée comme Douala → Yaoundé.
- **Avis après trajet** : connectez-vous en Paul ou Junior, publiez/réservez
  un trajet daté d'aujourd'hui ou avant, faites vérifier le code par le
  chauffeur (bouton "Vérifier le code" dans "Mon espace"), puis retrouvez la
  réservation dans "Avis à donner" une fois la date passée.
- **Suspension/réactivation** : recherchez Ibrahim (655000003), renouvelez
  son "Assurance véhicule" avec une date future → son statut redevient
  vérifié, sa prochaine annonce se publie instantanément.
- **File de revue** : ouvrez l'onglet Admin → "Documents en attente de
  vérification" → vous y trouverez la CNI déposée par Marie ; approuvez-la,
  puis constatez qu'elle reste non vérifiée tant que les 4 autres documents
  chauffeur manquent, et qu'une tentative de valider une de ses annonces est
  **refusée** avec le détail de ce qui manque.

## Le modèle de vérification (le cœur de cette version)

Un chauffeur ou un voyageur n'est jamais "abonné" au sens d'un paiement
récurrent : c'est un **statut calculé en direct** à partir de ses documents
(table `documents`, calcul dans `verification.js`), recalculé à chaque
action qui en dépend (publier un trajet, réserver, créer une alerte, valider
une annonce). Aucune valeur n'est mise en cache côté serveur : si un document
expire, le statut retombe automatiquement au contrôle suivant.

**Règle stricte : aucune annonce ne peut être publiée s'il manque ne
serait-ce qu'un seul document requis** — que ce soit à la publication
automatique (chauffeur déjà vérifié) ou à la validation manuelle d'un
administrateur pour un chauffeur non vérifié. `/api/admin/trips/:id/valider`
revérifie le dossier complet du chauffeur et refuse la validation avec le
détail des pièces manquantes/expirées si le dossier n'est pas complet — la
modération manuelle ne permet pas de contourner cette règle.

**Documents suivis pour un chauffeur** (les 5 doivent être présents,
approuvés et non expirés) : Carte nationale d'identité (CNI), permis de
conduire, carte grise du véhicule, assurance véhicule, visite technique.

**Document suivi pour un voyageur** : la CNI uniquement — un même compte
chauffeur+voyageur n'a besoin que d'une seule CNI pour les deux statuts.

**Effet du statut :**

| | Vérifié ("abonné") | Non vérifié ("ponctuel") |
|---|---|---|
| Chauffeur | 5 % de commission, publication instantanée, badge vérifié, annonces prioritaires, historique visible aux voyageurs | 10 % de commission (plafonnée à 2000 FCFA), chaque annonce passe par la modération admin, pas d'historique affiché |
| Voyageur | Peut créer des alertes (SMS + push/email) | Doit consulter la web app manuellement |

**Aucun frais** pour devenir vérifié : l'incitation est la commission
réduite et la priorité d'affichage, pas un abonnement facturé. Voir
"Commissions et lancement" plus bas pour la grille complète, désormais
fixée pour le pilote (elle n'est plus une simple proposition).

**Dépôt de document par l'utilisateur.** Chauffeurs et voyageurs déposent
eux-mêmes leurs documents depuis "Mon espace" → "Mes documents" (type,
numéro, date d'expiration, photo optionnelle). Le document reste "en
attente" tant qu'un administrateur ne l'a pas revu dans l'onglet Admin →
"Documents en attente de vérification" (approuver / rejeter avec motif) —
rien de ce qui est auto-déclaré ne compte pour le statut vérifié avant ce
contrôle. Un administrateur peut aussi toujours enregistrer un document
déjà approuvé directement pour un utilisateur (contrôle fait hors
plateforme), via le formulaire de recherche par téléphone plus bas dans
l'onglet Admin.

**Certificat de perte.** Depuis "Mon espace" → "Mes documents", le bouton
"Certificat de perte" ouvre une fiche imprimable (type de document, numéro,
date d'expiration, statut sur la plateforme, photo si disponible, date
d'édition) — une copie de secours à présenter aux autorités si le document
physique est perdu ou volé. Une mention rappelle explicitement que ce n'est
pas un document officiel. Restreint au propriétaire du document
(`GET /api/documents/:id/certificat` vérifie que le document lui appartient).

**Historique du chauffeur.** Un chauffeur vérifié construit un historique
visible des voyageurs dans les résultats de recherche : membre depuis
quand, nombre de trajets publiés, trajets effectués, passagers dont le code
a été vérifié à la prise en charge. Un chauffeur non vérifié n'a pas encore
cet historique affiché — c'est un des bénéfices concrets du statut vérifié.

## Conditions de voyage sur chaque annonce

Le chauffeur déclare, pour chaque trajet publié : si le véhicule est
climatisé, s'il accepte les bagages, et s'il roule parfois en surcharge
(plus de passagers que de places prévues). Affiché sous forme de badges
dans les résultats de recherche, pour que le voyageur choisisse en toute
connaissance de cause avant de réserver.

## Arrêts intermédiaires

À la publication, le chauffeur peut déclarer une liste ordonnée de villes
traversées entre le départ et l'arrivée, chacune avec un tarif cumulé depuis
le départ (ex. Douala → Edéa : 1500 FCFA, → Pouma : 2500, → Boumnyebel :
3000, → Yaoundé : 4000). Un voyageur peut alors rechercher et réserver
n'importe quel tronçon de cette route (Edéa → Yaoundé, Douala → Pouma, etc.),
pas seulement le trajet complet ; le prix du tronçon se calcule par
différence des tarifs cumulés, et la commission de la plateforme se calcule
sur ce prix réellement payé, pas sur le prix plein du trajet.

Deux simplifications assumées pour ce prototype, à faire évoluer selon les
retours du pilote :
- **Les places ne sont pas suivies par tronçon** : une place réservée reste
  bloquée sur tout le trajet, même si le voyageur descend avant l'arrivée
  finale. Plus simple et sans risque de surbooking, au prix d'un véhicule
  parfois déclaré complet alors qu'une place se libérerait en cours de
  route.
- **Pas de point de rencontre précis par arrêt intermédiaire** : seul le
  point de rencontre de la ville de départ est enregistré ; pour une montée
  à un arrêt intermédiaire, le lieu exact se négocie par téléphone avec le
  chauffeur une fois la réservation confirmée (son contact est communiqué
  comme pour le reste).

## Commissions et lancement

Grille validée pour le pilote Douala–Yaoundé (`commissions.js`) :

| Chauffeur | Commission | Plafond |
|---|---|---|
| Vérifié ("abonné") | 5 % du prix réellement payé pour le tronçon réservé | aucun |
| Non vérifié ("ponctuel") | 10 % du prix réellement payé | 2000 FCFA maximum par réservation |

Le voyageur, lui, ne paie aucune commission (0 % dans les deux cas) — seul le
chauffeur en est redevable, sur la mise en relation.

**Lancement gratuit.** Pour ne pas freiner l'adoption pendant que la
confiance dans la plateforme se construit, la commission est à **0 % pour
tous les chauffeurs** (vérifiés et non vérifiés) jusqu'au **28 novembre
2026** (3 mois à partir du lancement) — configuré dans `commissions.lancement.gratuitJusquau`,
visible via `GET /api/commissions` et affiché en bandeau sur l'application
tant que la période est en cours. Passé cette date, la grille normale
s'applique automatiquement, sans action nécessaire côté code : il suffit de
décaler la date si le lancement doit durer plus longtemps.

Comme pour les versions précédentes, aucun montant n'est réellement prélevé
dans ce prototype (pas de Mobile Money intégré) : la commission est calculée
et affichée (0 FCFA pendant le lancement, le montant normal ensuite) pour
valider le modèle avant d'automatiser un encaissement réel.

## Sécurité : le code de vérification individuel

Dès qu'une réservation est confirmée, un code à 6 chiffres propre à cette
réservation est généré et montré au voyageur avec la plaque, le modèle du
véhicule et le point de rencontre. Le voyageur donne son code au chauffeur à
la prise en charge ; le chauffeur le saisit dans son espace ("Vérifier le
code") pour confirmer qu'il correspond à une réservation réelle avant de
faire monter la personne. Le point de rencontre exact et la plaque ne sont
révélés qu'après réservation.

## Avis après trajet

Une fois le trajet passé, chauffeur et voyageur peuvent se noter
mutuellement (1 à 5 étoiles + commentaire optionnel), dans "Mon espace" →
"Avis à donner". Deux conditions verrouillent la notation, pour qu'elle
reste crédible :
- le **code de vérification** de la réservation doit avoir été confirmé par
  le chauffeur — la même preuve que le trajet a réellement eu lieu qui
  alimente déjà l'historique du chauffeur ;
- la **date du trajet doit être passée**.

Un seul avis par personne et par réservation (une resoumission renvoie une
erreur explicite plutôt que d'écraser le premier avis). La note moyenne
reçue par un utilisateur (tous rôles confondus) est visible dans "Avis
reçus", et pour un chauffeur, dans les résultats de recherche de tous ses
trajets à venir — y compris s'il est chauffeur ponctuel : la réputation est
indépendante du statut documentaire, elle se construit trajet après trajet.

## Comment ça marche, en un parcours

1. Un chauffeur publie un trajet (point de rencontre, plaque, moyens de
   paiement, climatisation/bagages/surcharge). Statut déterminé en direct
   par son dossier documentaire : immédiat si complet, en attente sinon.
2. Un voyageur recherche (chauffeurs vérifiés en priorité, avec leur
   historique et leur note moyenne), trouve un trajet et réserve une place.
3. La réservation génère un code à 6 chiffres, envoyé au voyageur avec la
   plaque, le véhicule, le point de rencontre exact et le contact du
   chauffeur. Une commission est calculée selon le statut du chauffeur.
4. Au point de rencontre, le voyageur communique son code ; le chauffeur le
   vérifie dans son espace avant de faire monter la personne.
5. Le paiement du trajet se fait directement entre eux. Aucun paiement n'est
   intégré dans l'app — ni le trajet, ni la commission de la plateforme,
   qui reste un chiffre calculé et affiché, pas réellement encaissé.
6. Une fois le trajet passé, chauffeur et voyageur se notent mutuellement.

## Architecture technique

```
server.js       routes API (auth, trajets, réservations, documents, avis, alertes, admin)
db.js           schéma et connexion SQLite (node:sqlite)
verification.js calcule en direct le statut vérifié/non vérifié à partir des documents
historique.js   historique d'un chauffeur (trajets publiés/effectués, passagers vérifiés)
avis.js         notation après trajet, verrouillée sur un code vérifié + une date passée
itineraire.js   construit la route d'un trajet (arrêts inclus) et calcule le prix d'un tronçon
auth.js         hachage de mot de passe, session, garde admin
commissions.js  grille de commissions validée + période de lancement gratuite (pas de frais d'abonnement)
villes.js       liste des villes proposées
seed.js         comptes, documents, trajets et avis de démonstration
public/         interface web (index.html, style.css, app.js)
```

Authentification par jeton opaque (table `sessions`), mot de passe haché en
scrypt (module `crypto` natif). Frontend HTML/CSS/JS vanilla, sans framework.
Les photos de documents sont stockées en base sous forme de data URL
(base64) directement dans la table `documents` — pas de service de stockage
externe dans ce prototype.

## Limites actuelles (prototype, pas encore un produit)

- **Photos de documents stockées en base64 dans SQLite** : fonctionne pour
  une démonstration, mais ne passera pas à l'échelle — un vrai produit
  stockerait les images dans un stockage objet (S3 ou équivalent) et
  garderait seulement une référence en base.
- **Un seul jeu de documents véhicule par compte** (carte grise, assurance,
  visite technique) — pas de gestion de plusieurs véhicules pour un même
  chauffeur.
- **Aucun paiement réel** n'est traité : ni le trajet, ni la commission de
  la plateforme. Les montants sont calculés et affichés pour valider le
  modèle avant d'intégrer Orange Money / MTN MoMo.
- **Aucune vraie passerelle SMS/push** : les notifications sont enregistrées
  en base et affichées dans l'app, pas réellement envoyées sur le téléphone.
- **Vérification du numéro de téléphone absente** à l'inscription (pas de
  SMS/OTP) — n'importe qui peut créer un compte avec n'importe quel numéro.
- **Pas de modération des avis** : un commentaire injurieux ou hors sujet
  reste affiché tel quel — aucun signalement ni suppression par un admin
  n'est prévu pour l'instant.
- **Jetons de session sans expiration**, admin créé manuellement en base
  (pas d'interface de création d'admin) — acceptable en prototype, à
  corriger avant toute mise en production, de même que l'hébergement HTTPS.

## Pistes de prochaines étapes

1. Lancer réellement le pilote sur Douala–Yaoundé (recrutement des premiers
   chauffeurs et voyageurs) — la grille de commissions et la gratuité de
   lancement sont désormais fixées, ce n'est plus un prérequis technique.
2. Migrer le stockage des photos de documents vers un stockage objet dédié.
3. Vérification du numéro par SMS (OTP) à l'inscription.
4. Intégration Mobile Money pour encaisser réellement la commission une fois
   la période de lancement gratuite terminée (28 novembre 2026).
5. Passerelle SMS réelle (ex. fournisseur local ou international) pour les
   alertes et les notifications.
6. Modération des avis (signalement, suppression par un admin en cas
   d'abus) et affichage de la note moyenne du voyageur (pas seulement celle
   du chauffeur) avant que ce dernier n'accepte une réservation.
7. Micro-assurance voyage intégrée (levier naturel via AJOIE INSURANCE).
8. Rappels automatiques avant l'expiration d'un document (30/15/7 jours
   avant), pour que le chauffeur renouvelle avant la suspension plutôt
   qu'après.
9. Gestion de plusieurs véhicules par chauffeur (carte grise/assurance/
   visite technique rattachées à un véhicule précis, pas au compte).
10. Suivi des places par tronçon (plutôt que par trajet entier) pour les
    trajets à arrêts intermédiaires, si le pilote Douala–Yaoundé montre que
    la simplification actuelle fait perdre des réservations valides.
11. Point de rencontre précis par arrêt intermédiaire (au lieu d'une
    coordination par téléphone une fois la réservation confirmée).
