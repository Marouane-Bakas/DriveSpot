#!/usr/bin/env node
import assert from 'node:assert/strict';
import { testConnection, closePool, getPool } from '../src/db/connection.js';
import { poiRepository } from '../src/repositories/poiRepository.js';
import { calculateBoundingBox } from '../src/services/bounds.js';
import { groupPois } from '../src/services/clusters.js';

async function runTests() {
  console.log('--- DÉBUT DE LA SUITE DE TESTS SUR LA BASE DriveSpot (DriveSpot.sql) ---');

  // TEST 1 : Connexion
  console.log('\n[TEST 1] Connexion à la BDD...');
  await testConnection();
  console.log('Connexion BDD réussie');

  const pool = getPool();

  // Nettoyage de la base de test pour démarrer sur un état propre
  await pool.query('SET FOREIGN_KEY_CHECKS = 0');
  await pool.query('TRUNCATE TABLE clusters');
  await pool.query('TRUNCATE TABLE search_pois');
  await pool.query('TRUNCATE TABLE pois');
  await pool.query('TRUNCATE TABLE searches');
  await pool.query('SET FOREIGN_KEY_CHECKS = 1');

  // TEST 2 : Enregistrement
  console.log('\n[TEST 2] Enregistrement d\'une recherche avec 2 POI fictifs...');
  const center1 = { latitude: 45.758, longitude: 4.855 };
  const bounds1 = calculateBoundingBox(center1.latitude, center1.longitude);
  const poisTest2 = [
    {
      osmType: 'node',
      osmId: 9001,
      name: 'Feu Fictif 1',
      category: 'feu_tricolore',
      categoryLabel: 'Feu tricolore',
      latitude: 45.75801,
      longitude: 4.85501,
      source: 'OpenStreetMap',
      tags: { highway: 'traffic_signals' },
    },
    {
      osmType: 'node',
      osmId: 9002,
      name: 'Stop Fictif 2',
      category: 'stop',
      categoryLabel: 'Stop',
      latitude: 45.75802,
      longitude: 4.85502,
      source: 'OpenStreetMap',
      tags: { highway: 'stop' },
    },
  ];

  const searchId1 = await poiRepository.saveSearch({
    center: center1,
    bounds: bounds1,
    pois: poisTest2,
  });
  assert.ok(searchId1 > 0, 'L\'identifiant de recherche doit être supérieur à 0');
  console.log(`Recherche enregistrée avec l'ID ${searchId1}`);

  // TEST 3 : Lecture
  console.log('\n[TEST 3] Retrouver la recherche à partir de ses coordonnées GPS...');
  const foundSearchId = await poiRepository.findSearch(center1);
  assert.equal(foundSearchId, searchId1, 'La recherche trouvée doit correspondre à celle enregistrée');
  console.log(`Recherche retrouvée avec succès : ${foundSearchId}`);

  // TEST 4 : Récupération des POI
  console.log('\n[TEST 4] Retrouver les deux POI avec toutes leurs propriétés...');
  const loadedPois = await poiRepository.findPois(searchId1);
  assert.equal(loadedPois.length, 2, 'Il doit y avoir exactement 2 POI');
  assert.equal(loadedPois[0].osmType, 'node');
  assert.equal(loadedPois[0].osmId, 9001);
  assert.equal(loadedPois[0].name, 'Feu Fictif 1');
  assert.equal(loadedPois[0].category, 'feu_tricolore');
  assert.equal(loadedPois[0].categoryLabel, 'Feu tricolore');
  assert.equal(loadedPois[0].latitude, 45.75801);
  assert.equal(loadedPois[0].longitude, 4.85501);
  assert.equal(loadedPois[0].source, 'OpenStreetMap');
  assert.deepEqual(loadedPois[0].tags, { highway: 'traffic_signals' });
  console.log('Propriétés des POI vérifiées avec succès.');

  // TEST 5 : Absence de doublons
  console.log('\n[TEST 5] Absence de doublons lors d\'un ré-enregistrement...');
  const searchCountBefore = (await pool.query('SELECT COUNT(*) AS c FROM searches'))[0][0].c;
  const poiCountBefore = await poiRepository.countPois();

  await poiRepository.saveSearch({
    center: center1,
    bounds: bounds1,
    pois: poisTest2,
  });

  const searchCountAfter = (await pool.query('SELECT COUNT(*) AS c FROM searches'))[0][0].c;
  const poiCountAfter = await poiRepository.countPois();

  assert.equal(searchCountAfter, searchCountBefore, 'Le nombre de recherches ne doit pas augmenter');
  assert.equal(poiCountAfter, poiCountBefore, 'Le nombre de POI ne doit pas augmenter');
  console.log('Absence de doublons validée.');

  // TEST 6 : Calcul des clusters
  console.log('\n[TEST 6] Calcul des clusters MySQL (>= 3 catégories distinctes dans la même case)...');
  const centerCluster = { latitude: 48.8566, longitude: 2.3522 };
  const boundsCluster = calculateBoundingBox(centerCluster.latitude, centerCluster.longitude);
  const poisCluster = [
    {
      osmType: 'node',
      osmId: 9101,
      name: 'Feu Paris',
      category: 'feu_tricolore',
      categoryLabel: 'Feu tricolore',
      latitude: 48.85661,
      longitude: 2.35221,
      source: 'OpenStreetMap',
      tags: { highway: 'traffic_signals' },
    },
    {
      osmType: 'node',
      osmId: 9102,
      name: 'Stop Paris',
      category: 'stop',
      categoryLabel: 'Stop',
      latitude: 48.85662,
      longitude: 2.35222,
      source: 'OpenStreetMap',
      tags: { highway: 'stop' },
    },
    {
      osmType: 'node',
      osmId: 9103,
      name: 'Passage Piéton Paris',
      category: 'passage_pieton',
      categoryLabel: 'Passage piéton',
      latitude: 48.85663,
      longitude: 2.35223,
      source: 'OpenStreetMap',
      tags: { highway: 'crossing' },
    },
  ];

  const searchClusterId = await poiRepository.saveSearch({
    center: centerCluster,
    bounds: boundsCluster,
    pois: poisCluster,
  });

  const clusters = await poiRepository.findClusters(searchClusterId);
  assert.equal(clusters.length, 1, 'Un cluster doit être généré');
  assert.equal(clusters[0].count, 3, 'Le cluster doit regrouper 3 POI');
  assert.equal(clusters[0].categoryCount, 3, 'Le cluster doit comporter 3 catégories distinctes');
  assert.equal(clusters[0].gridLatitude, 48.857);
  assert.equal(clusters[0].gridLongitude, 2.352);
  console.log('Calcul des clusters MySQL validé avec succès.');

  // TEST 7 : Recherche déjà existante via le provider DriveSpot
  console.log('\n[TEST 7] Test de la sélection de source (OSM puis BDD)...');
  const { createDatabaseProvider } = await import('../src/providers/databaseProvider.js');
  let overpassCallCount = 0;
  const mockOsmProvider = {
    source: 'OpenStreetMap',
    async fetchPois() {
      overpassCallCount++;
      return poisCluster;
    },
  };

  const dbProvider = createDatabaseProvider({
    osmProvider: mockOsmProvider,
    repository: poiRepository,
  });

  // Premier appel pour une nouvelle position
  const centerNew = { latitude: 43.6047, longitude: 1.4442 }; // Toulouse
  const boundsNew = calculateBoundingBox(centerNew.latitude, centerNew.longitude);

  const res1 = await dbProvider.fetchPois({ center: centerNew, bounds: boundsNew });
  assert.equal(res1.source, 'OpenStreetMap', 'La première recherche doit avoir pour source OpenStreetMap');
  assert.equal(overpassCallCount, 1, 'Overpass doit avoir été appelé 1 fois');

  // Deuxième appel pour la même position
  const res2 = await dbProvider.fetchPois({ center: centerNew, bounds: boundsNew });
  assert.equal(res2.source, 'BDD', 'La deuxième recherche doit avoir pour source BDD');
  assert.equal(overpassCallCount, 1, 'Overpass ne doit PAS être rappelé une seconde fois');
  console.log('Sélection intelligente de la source validée.');

  // TEST 8 : Persistance
  console.log('\n[TEST 8] Vérification de la persistance en base...');
  const verifySearch = await poiRepository.findSearch(centerNew);
  const verifyPois = await poiRepository.findPois(verifySearch);
  assert.ok(verifySearch > 0, 'La recherche doit être persistée');
  assert.ok(verifyPois.length > 0, 'Les POI doivent être persistés');
  console.log('Persistance en base vérifiée.');

  // TEST 9 : Actualisation sans doublons de clusters
  console.log('\n[TEST 9] Actualisation et remplacement des clusters sans doublons...');
  await poiRepository.calculateAndSaveClusters(searchClusterId);
  const clustersAfterRecalc = await poiRepository.findClusters(searchClusterId);
  assert.equal(clustersAfterRecalc.length, 1, 'Il ne doit toujours y avoir qu\'un seul cluster après recalcul');
  console.log('Idempotence et remplacement des clusters validés.');

  // TEST 10 : Coordonnées négatives et parité d'arrondi
  console.log('\n[TEST 10] Vérification des coordonnées négatives et parité d\'arrondi...');
  const centerNeg = { latitude: -21.11514, longitude: 55.53638 }; // La Réunion
  const boundsNeg = calculateBoundingBox(centerNeg.latitude, centerNeg.longitude);
  const poisNeg = [
    {
      osmType: 'node',
      osmId: 9201,
      name: 'Feu Sud',
      category: 'feu_tricolore',
      categoryLabel: 'Feu tricolore',
      latitude: -21.11501,
      longitude: 55.53601,
      source: 'OpenStreetMap',
      tags: { highway: 'traffic_signals' },
    },
    {
      osmType: 'node',
      osmId: 9202,
      name: 'Stop Sud',
      category: 'stop',
      categoryLabel: 'Stop',
      latitude: -21.11502,
      longitude: 55.53602,
      source: 'OpenStreetMap',
      tags: { highway: 'stop' },
    },
    {
      osmType: 'node',
      osmId: 9203,
      name: 'Passage Sud',
      category: 'passage_pieton',
      categoryLabel: 'Passage piéton',
      latitude: -21.11503,
      longitude: 55.53603,
      source: 'OpenStreetMap',
      tags: { highway: 'crossing' },
    },
  ];

  const searchNegId = await poiRepository.saveSearch({
    center: centerNeg,
    bounds: boundsNeg,
    pois: poisNeg,
  });

  const clustersNeg = await poiRepository.findClusters(searchNegId);
  assert.equal(clustersNeg.length, 1, 'Un cluster doit être calculé en coordonnées négatives');
  assert.equal(clustersNeg[0].gridLatitude, -21.115, 'L\'arrondi négatif doit correspondre');
  assert.equal(clustersNeg[0].gridLongitude, 55.536);

  // Comparer avec la fonction JS de référence
  const jsClusters = groupPois(poisNeg);
  assert.equal(clustersNeg[0].gridLatitude, jsClusters[0].gridLatitude);
  assert.equal(clustersNeg[0].gridLongitude, jsClusters[0].gridLongitude);
  assert.equal(clustersNeg[0].count, jsClusters[0].count);
  assert.equal(clustersNeg[0].categoryCount, jsClusters[0].categoryCount);
  console.log('Parité parfaite entre le calcul SQL et la référence JavaScript sur coordonnées négatives.');

  console.log('\n========================================');
  console.log('TOUS LES TESTS (TEST 1 À 10) ONT RÉUSSI SUR DriveSpot !');
  console.log('========================================');
}

runTests()
  .catch((err) => {
    console.error('\nÉCHEC DU TEST :', err);
    process.exit(1);
  })
  .finally(async () => {
    await closePool();
  });
