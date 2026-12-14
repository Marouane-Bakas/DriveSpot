// Orchestre une recherche sans dépendre de l'origine concrète des POI.
import { performance } from 'node:perf_hooks';
import { calculateBoundingBox } from './bounds.js';
import { groupPois } from './clusters.js';

export function createSearchService({ poiProvider }) {
  return {
    async search(center, { signal } = {}) {
      const startedAt = performance.now();
      const bounds = calculateBoundingBox(center.latitude, center.longitude);
      
      // Le fournisseur garantit ici des POI déjà normalisés.
      const result = await poiProvider.fetchPois({ center, bounds, signal });

      // Supporte à la fois le contrat simple (tableau de POI) et le contrat enrichi ({ pois, clusters, source })
      const pois = Array.isArray(result) ? result : (result?.pois || []);
      const clusters = result && result.clusters ? result.clusters : groupPois(pois);
      const source = (result && result.source) || poiProvider.source || 'OpenStreetMap';

      return {
        center,
        bounds,
        pois,
        clusters,
        source,
        serverDurationMs: Math.round((performance.now() - startedAt) * 10) / 10,
      };
    },
  };
}
