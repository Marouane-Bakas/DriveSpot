// Teste la connexion BDD et l'import de DriveSpot.sql
import { getPool, testConnection, closePool } from '../src/db/connection.js';
import fs from 'node:fs';

async function run() {
  console.log('1. Test de connexion au serveur MySQL...');
  const pool = getPool();
  await testConnection();
  console.log('Connexion BDD réussie');

  console.log('2. Création et synchronisation du schéma DriveSpot.sql...');
  const sql = fs.readFileSync('C:/xampp/htdocs/tp-sgbd-drivespot-main/database/schema.sql', 'utf8');

  // Exécution du schéma multi-statements via une connexion dédiée
  const connection = await pool.getConnection();
  try {
    // Exécuter les blocs
    const statements = [
      'SET FOREIGN_KEY_CHECKS = 0;',
      'DROP TRIGGER IF EXISTS `trg_searches_calculate_clusters`;',
      'DROP PROCEDURE IF EXISTS `calculate_search_clusters`;',
      'DROP TABLE IF EXISTS `clusters`;',
      'DROP TABLE IF EXISTS `search_pois`;',
      'DROP TABLE IF EXISTS `pois`;',
      'DROP TABLE IF EXISTS `searches`;',
      'SET FOREIGN_KEY_CHECKS = 1;',
    ];
    for (const stmt of statements) {
      await connection.query(stmt);
    }

    // Création des tables
    await connection.query(`
      CREATE TABLE \`clusters\` (
        \`id\` int(11) NOT NULL AUTO_INCREMENT,
        \`search_id\` int(11) NOT NULL,
        \`cell_latitude\` decimal(10,3) NOT NULL,
        \`cell_longitude\` decimal(10,3) NOT NULL,
        \`latitude\` decimal(10,7) NOT NULL,
        \`longitude\` decimal(10,7) NOT NULL,
        \`poi_count\` int(11) NOT NULL,
        \`category_count\` int(11) NOT NULL,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`unique_search_cell\` (\`search_id\`,\`cell_latitude\`,\`cell_longitude\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
    `);

    await connection.query(`
      CREATE TABLE \`pois\` (
        \`id\` int(11) NOT NULL AUTO_INCREMENT,
        \`osm_type\` varchar(20) NOT NULL,
        \`osm_id\` bigint(20) NOT NULL,
        \`name\` varchar(255) DEFAULT NULL,
        \`category\` varchar(100) NOT NULL,
        \`category_label\` varchar(150) DEFAULT NULL,
        \`latitude\` decimal(10,7) NOT NULL,
        \`longitude\` decimal(10,7) NOT NULL,
        \`source\` varchar(100) DEFAULT NULL,
        \`tags\` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(\`tags\`)),
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`unique_osm\` (\`osm_type\`,\`osm_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
    `);

    await connection.query(`
      CREATE TABLE \`searches\` (
        \`id\` int(11) NOT NULL AUTO_INCREMENT,
        \`center_key\` varchar(50) NOT NULL,
        \`center_latitude\` decimal(10,7) NOT NULL,
        \`center_longitude\` decimal(10,7) NOT NULL,
        \`bounds\` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(\`bounds\`)),
        \`status\` varchar(20) DEFAULT 'loading',
        \`created_at\` timestamp NOT NULL DEFAULT current_timestamp(),
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`center_key\` (\`center_key\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
    `);

    await connection.query(`
      CREATE TABLE \`search_pois\` (
        \`search_id\` int(11) NOT NULL,
        \`poi_id\` int(11) NOT NULL,
        PRIMARY KEY (\`search_id\`,\`poi_id\`),
        KEY \`poi_id\` (\`poi_id\`),
        CONSTRAINT \`search_pois_ibfk_1\` FOREIGN KEY (\`search_id\`) REFERENCES \`searches\` (\`id\`) ON DELETE CASCADE,
        CONSTRAINT \`search_pois_ibfk_2\` FOREIGN KEY (\`poi_id\`) REFERENCES \`pois\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
    `);

    await connection.query(`
      ALTER TABLE \`clusters\`
        ADD CONSTRAINT \`clusters_ibfk_1\` FOREIGN KEY (\`search_id\`) REFERENCES \`searches\` (\`id\`) ON DELETE CASCADE;
    `);

    // Trigger de calcul des clusters
    await connection.query(`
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
    `);

    // Procédure stockée
    await connection.query(`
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
    `);

    console.log('Base DriveSpot et tables initialisées avec succès !');
  } finally {
    connection.release();
    await closePool();
  }
}

run().catch((err) => {
  console.error('Erreur:', err);
  process.exit(1);
});
