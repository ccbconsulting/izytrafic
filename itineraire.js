// itineraire.js — gère les arrêts intermédiaires d'un trajet (ex. Douala ->
// Edéa -> Pouma -> Boumnyebel -> Yaoundé) : construit la "route" complète
// d'un trajet, valide la grille tarifaire déclarée par le chauffeur, et
// calcule le prix d'un tronçon réservé par un voyageur (ex. Edéa -> Yaoundé
// sur une annonce publiée comme Douala -> Yaoundé).
'use strict';

// Construit la route complète d'un trajet : ville de départ (prix 0), les
// arrêts intermédiaires dans l'ordre déclaré, puis la ville d'arrivée (au
// prix plein du trajet).
function construireRoute(trip) {
  let arrets = [];
  try {
    arrets = JSON.parse(trip.arrets || '[]');
  } catch (e) {
    arrets = [];
  }
  return [
    { ville: trip.ville_depart, prix_cumule: 0 },
    ...arrets,
    { ville: trip.ville_arrivee, prix_cumule: trip.prix_place },
  ];
}

// Valide la liste d'arrêts intermédiaires soumise à la publication d'un
// trajet : villes distinctes entre elles et des deux extrémités, tarifs
// strictement croissants et strictement inférieurs au prix plein du trajet
// (la route doit rester dans l'ordre de progression du trajet).
function validerArrets(ville_depart, ville_arrivee, prix_place, arretsBruts) {
  if (!Array.isArray(arretsBruts) || arretsBruts.length === 0) {
    return { valide: true, arrets: [] };
  }
  const villesVues = new Set([ville_depart, ville_arrivee]);
  const arrets = [];
  let dernierPrix = 0;
  for (const brut of arretsBruts) {
    const ville = (brut && brut.ville ? String(brut.ville) : '').trim();
    const prix_cumule = parseInt(brut && brut.prix_cumule, 10);
    if (!ville) {
      return { valide: false, error: 'Chaque arrêt intermédiaire doit avoir un nom de ville.' };
    }
    if (villesVues.has(ville)) {
      return { valide: false, error: `La ville "${ville}" apparaît plusieurs fois dans le trajet.` };
    }
    if (!Number.isInteger(prix_cumule) || prix_cumule <= dernierPrix) {
      return {
        valide: false,
        error: `Le tarif jusqu'à "${ville}" (${brut && brut.prix_cumule}) doit être un nombre croissant par rapport à l'arrêt précédent.`,
      };
    }
    if (prix_cumule >= prix_place) {
      return {
        valide: false,
        error: `Le tarif jusqu'à "${ville}" doit être inférieur au prix plein du trajet (${prix_place} FCFA).`,
      };
    }
    villesVues.add(ville);
    dernierPrix = prix_cumule;
    arrets.push({ ville, prix_cumule });
  }
  return { valide: true, arrets };
}

// Trouve le tronçon [montee, descente] sur la route d'un trajet et calcule
// son prix (différence des tarifs cumulés). Retourne null si l'une des deux
// villes n'est pas sur cette route, ou si l'ordre est invalide (on ne peut
// pas descendre avant d'être monté).
function trouverSegment(route, montee, descente) {
  const iMontee = route.findIndex((p) => p.ville === montee);
  const iDescente = route.findIndex((p) => p.ville === descente);
  if (iMontee === -1 || iDescente === -1 || iMontee >= iDescente) return null;
  return {
    montee,
    descente,
    prix: route[iDescente].prix_cumule - route[iMontee].prix_cumule,
  };
}

// Est-ce que ce trajet dessert bien un déplacement de `depart` vers
// `arrivee` (dans cet ordre) ? Utilisé pour la recherche : `depart` et/ou
// `arrivee` peuvent être n'importe quel point de la route, pas seulement les
// deux extrémités du trajet publié.
function dessertTrajet(route, depart, arrivee) {
  const iDepart = depart ? route.findIndex((p) => p.ville === depart) : 0;
  const iArrivee = arrivee ? route.findIndex((p) => p.ville === arrivee) : route.length - 1;
  if (iDepart === -1 || iArrivee === -1) return false;
  return iDepart < iArrivee;
}

module.exports = { construireRoute, validerArrets, trouverSegment, dessertTrajet };
