// commissions.js — grille tarifaire validée par Ludovic (28/08/2026) pour le
// lancement du pilote sur le corridor Douala–Yaoundé.
//
// Principe : la commission est calculée sur le prix RÉELLEMENT payé pour la
// réservation (le tronçon exact réservé si le trajet a des arrêts
// intermédiaires — voir itineraire.js — pas forcément le prix plein du
// trajet), et dépend du type de chauffeur au moment de la publication du
// trajet. "Abonné" ne désigne pas un abonnement payant : c'est un statut de
// vérification (documents à jour, voir verification.js), gratuit, qui donne
// une commission réduite et une publication prioritaire en échange d'un
// historique et d'un contrôle fait une fois pour toutes (tant que les
// documents restent valides).
//
// Lancement : pour susciter l'adhésion sur le corridor pilote, la commission
// est à 0% pour tout le monde (abonnés et ponctuels) jusqu'à la date fixée
// ci-dessous. Passé cette date, la grille normale s'applique automatiquement
// — repousser le lancement se fait en changeant uniquement cette date.
//
// Aucun de ces montants n'est prélevé réellement dans ce prototype (pas de
// passerelle Mobile Money branchée) : ils sont calculés et affichés pour
// valider le modèle avant d'intégrer un vrai moyen d'encaissement.
'use strict';

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

module.exports = {
  chauffeur: {
    abonne: {
      commissionPourcent: 5, // commission réduite : contrepartie de la vérification documentaire
      plafondFCFA: null, // pas de plafond pour ce palier
      avantages: [
        'Publication instantanée (pas de modération par annonce)',
        'Badge "chauffeur vérifié"',
        'Annonces prioritaires dans les résultats de recherche',
      ],
    },
    ponctuel: {
      commissionPourcent: 10,
      plafondFCFA: 2000, // la commission ne dépasse jamais 2000 FCFA, même sur un long trajet cher
      avantages: [
        'Aucune inscription préalable requise, mais documents vérifiés à chaque annonce',
      ],
    },
  },
  voyageur: {
    abonne: {
      commissionPourcent: 0,
      avantages: [
        'Alertes SMS + notification push/email dès qu\'un trajet correspondant est validé',
      ],
    },
    ponctuel: {
      commissionPourcent: 0,
      avantages: [
        'Recherche libre sur la web app, sans alerte automatique',
      ],
    },
  },

  // Lancement du pilote Douala–Yaoundé : commission gratuite pour tout le
  // monde pendant 3 mois, pour ne pas freiner l'adoption le temps que
  // l'app fasse ses preuves.
  lancement: {
    gratuitJusquau: '2026-11-28',
  },

  enPeriodeGratuite(dateReference) {
    return (dateReference || todayISO()) < this.lancement.gratuitJusquau;
  },

  // Calcule la commission (en FCFA, arrondie) prélevée sur une réservation,
  // selon le type de chauffeur au moment de la publication du trajet, et le
  // prix réellement payé pour le tronçon réservé (prixParPlace x nombrePlaces).
  calculerCommission(typeChauffeur, prixParPlace, nombrePlaces) {
    if (this.enPeriodeGratuite()) return 0;
    const grille = this.chauffeur[typeChauffeur] || this.chauffeur.ponctuel;
    const total = prixParPlace * nombrePlaces;
    const brute = Math.round((total * grille.commissionPourcent) / 100);
    return grille.plafondFCFA != null ? Math.min(brute, grille.plafondFCFA) : brute;
  },
};
