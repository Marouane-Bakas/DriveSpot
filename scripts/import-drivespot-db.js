// Script de migration et d'import du schéma DriveSpot.sql fourni
import fs from 'node:fs';
import mysql from 'mysql2/promise';

async function migrate() {
  const sqlDump = fs.readFileSync('C:/Users/USER/.gemini/antigravity/brain/a20aaae9-0f15-4ab7-9474-f505b18709c5/.user_uploaded/media_1793717156108_0fdff0a2.sql', 'utf8');

  // Connexion au serveur MySQL sans spécifier de base pour créer la base DriveSpot si besoin
  const connection = await mysql.createConnection({
    host: 'localhost',
    port: 3306,
    user: 'root',
    password: '',
    multipleStatements: true,
  });

  console.log('Connecté à MySQL.');

  // Création et sélection de la base DriveSpot
  await connection.query('CREATE DATABASE IF NOT EXISTS `DriveSpot` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;');
  await connection.query('USE `DriveSpot`;');
  console.log('Base `DriveSpot` sélectionnée.');

  // Désactiver les FK temporairement pour importer proprement les tables
  await connection.query('SET FOREIGN_KEY_CHECKS = 0;');
  await connection.query('DROP TRIGGER IF EXISTS `trg_searches_calculate_clusters`;');
  await connection.query('DROP PROCEDURE IF EXISTS `calculate_search_clusters`;');
  await connection.query('DROP TABLE IF EXISTS `clusters`, `search_pois`, `pois`, `searches`;');
  await connection.query('SET FOREIGN_KEY_CHECKS = 1;');

  // Exécution du dump SQL DriveSpot.sql
  await connection.query(sqlDump);
  console.log('Tables et index de DriveSpot.sql créés avec succès !');

  // Ajout du TRIGGER de calcul automatique des clusters adapté à la structure exacte de DriveSpot.sql
  // Noter les colonnes exactes : cell_latitude, cell_longitude, latitude, longitude, poi_count, category_count, status
  const triggerSql = `
  CREATE TRIGGER \`trg_searches_calculate_clusters\`
  AFTER UPDATE ON \`searches\`
  FOR EACH ROW
  BEGIN
    IF NEW.status = 'done' OR NEW.status = 'termine' THEN
      DELETE FROM \`clusters\` WHERE \`search_id\` = NEW.id;

      INSERT INTO \`clusters\` (
        \`search_id\`,
        \`cell_latitude\`,
        \`cell_longitude\`,
        \`latitude\`,
        \`longitude\`,
        \`poi_count\`,
        \`category_count\`
      )
      SELECT
        NEW.id,
        ROUND(p.latitude, 3) AS cell_latitude,
        ROUND(p.longitude, 3) AS cell_longitude,
        AVG(p.latitude) AS latitude,
        AVG(p.longitude) AS longitude,
        COUNT(p.id) AS poi_count,
        COUNT(DISTINCT p.category) AS category_count
      FROM \`search_pois\` sp
      INNER JOIN \`pois\` p ON sp.poi_id = p.id
      WHERE sp.search_id = NEW.id
      GROUP BY ROUND(p.latitude, 3), ROUND(p.longitude, 3)
      HAVING COUNT(DISTINCT p.category) >= 3;
    END IF;
  END;
  `;
  await connection.query(triggerSql);
  console.log('Trigger de calcul automatique des clusters créé sur DriveSpot.');

  // Procédure stockée alternative
  const procedureSql = `
  CREATE PROCEDURE \`calculate_search_clusters\`(IN p_search_id INT)
  BEGIN
    DELETE FROM \`clusters\` WHERE \`search_id\` = p_search_id;

    INSERT INTO \`clusters\` (
      \`search_id\`,
      \`cell_latitude\`,
      \`cell_longitude\`,
      \`latitude\`,
      \`longitude\`,
      \`poi_count\`,
      \`category_count\`
    )
    SELECT
      p_search_id,
      ROUND(p.latitude, 3) AS cell_latitude,
      ROUND(p.longitude, 3) AS cell_longitude,
      AVG(p.latitude) AS latitude,
      AVG(p.longitude) AS longitude,
      COUNT(p.id) AS poi_count,
      COUNT(DISTINCT p.category) AS category_count
    FROM \`search_pois\` sp
    INNER JOIN \`pois\` p ON sp.poi_id = p.id
    WHERE sp.search_id = p_search_id
    GROUP BY ROUND(p.latitude, 3), ROUND(p.longitude, 3)
    HAVING COUNT(DISTINCT p.category) >= 3;
  END;
  `;
  await connection.query(procedureSql);
  console.log('Procédure calculate_search_clusters créée.');

  await connection.end();
  console.log('Migration terminée avec succès !');
}

migrate().catch((err) => {
  console.error('Erreur migration:', err);
  process.exit(1);
});
