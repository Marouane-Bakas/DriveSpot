// Fournisseur de POI hybride avec tolérance aux pannes et auto-réparation.
import { roundCoordinate } from '../services/clusters.js';

function hydrateClustersWithPois(clusters, pois) {
  if (!Array.isArray(clusters) || clusters.length === 0) return [];

  const poisByCell = new Map();
  for (const poi of pois || []) {
    const key = `${roundCoordinate(poi.latitude).toFixed(3)}:${roundCoordinate(poi.longitude).toFixed(3)}`;
    let cellPois = poisByCell.get(key);
    if (!cellPois) {
      cellPois = [];
      poisByCell.set(key, cellPois);
    }
    cellPois.push(poi);
  }

  return clusters.map((cluster) => ({
    ...cluster,
    pois: Array.isArray(cluster.pois) ? cluster.pois : (poisByCell.get(cluster.id) || []),
  }));
}

export function createDatabaseProvider({ osmProvider, repository }) {
  return {
    source: 'BDD',

    async fetchPois({ center, bounds, signal }) {
      let searchId = null;

      // 1. Essayer de vérifier si la recherche existe déjà en base
      try {
        searchId = await repository.findSearch(center);
      } catch (err) {
        console.warn('[Cache MySQL indisponible, passage vers Overpass]:', err.message);
      }

      // CAS 1 : Recherche trouvée en base -> Lecture instantanée
      if (searchId) {
        try {
          const [pois, clusters] = await Promise.all([
            repository.findPois(searchId),
            repository.findClusters(searchId),
          ]);

          if (Array.isArray(pois) && pois.length > 0) {
            return {
              pois,
              clusters: hydrateClustersWithPois(clusters, pois),
              source: 'BDD',
            };
          }
        } catch (readErr) {
          console.warn('[Erreur lecture BDD, secours Overpass]:', readErr.message);
        }
      }

      // CAS 2 : Non trouvée ou nouvelle -> Appel OSM Overpass
      const pois = await osmProvider.fetchPois({ center, bounds, signal });

      // Tentative d'enregistrement dans MySQL
      let clusters = [];
      try {
        const newSearchId = await repository.saveSearch({ center, bounds, pois });
        clusters = await repository.findClusters(newSearchId);
      } catch (saveErr) {
        console.error('[Erreur lors de la sauvegarde MySQL]:', saveErr.message);
      }

      return {
        pois: pois || [],
        clusters: hydrateClustersWithPois(clusters, pois),
        source: 'OpenStreetMap',
      };
    },
  };
}
