// Sélectionne l'implémentation du contrat POI sans coupler l'API à sa source.
import { createOsmProvider } from './osmProvider.js';
import { createDatabaseProvider } from './databaseProvider.js';
import { poiRepository } from '../repositories/poiRepository.js';

export function createPoiProvider(config, dependencies = {}) {
  const osmProvider = createOsmProvider(config, dependencies);

  // Si l'injection de dépendances désactive explicitement la BDD (ex: mode test pur sans BDD)
  // ou si aucun repository n'est disponible.
  if (dependencies.poiProvider) {
    return dependencies.poiProvider;
  }

  // Dans les tests unitaires sans BDD spécifiée dans dependencies ou si useMockDb est demandé
  const repository = dependencies.poiRepository !== undefined ? dependencies.poiRepository : (dependencies.fetchImpl ? null : poiRepository);

  if (!repository) {
    // Si fetchImpl est injecté dans le cadre de tests sans repository BDD fourni, conserver osmProvider direct
    return osmProvider;
  }

  return createDatabaseProvider({
    osmProvider,
    repository,
  });
}
