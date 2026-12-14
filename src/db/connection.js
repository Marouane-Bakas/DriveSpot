// Configuration centralisée du pool de connexions MySQL.
// Gère automatiquement la création de la base de données et des tables si elles n'existent pas encore !
import 'dotenv/config';
import mysql from 'mysql2/promise';

let pool = null;
let isInitialized = false;

// Schéma SQL d'auto-initialisation compatible DriveSpot.sql
const AUTO_INIT_SQL = `
  CREATE TABLE IF NOT EXISTS \`searches\` (
    \`id\` int(11) NOT NULL AUTO_INCREMENT,
    \`center_key\` varchar(50) NOT NULL,
    \`center_latitude\` decimal(10,7) NOT NULL,
    \`center_longitude\` decimal(10,7) NOT NULL,
    \`bounds\` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL,
    \`status\` varchar(20) DEFAULT 'loading',
    \`created_at\` timestamp NOT NULL DEFAULT current_timestamp(),
    PRIMARY KEY (\`id\`),
    UNIQUE KEY \`center_key\` (\`center_key\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

  CREATE TABLE IF NOT EXISTS \`pois\` (
    \`id\` int(11) NOT NULL AUTO_INCREMENT,
    \`osm_type\` varchar(20) NOT NULL,
    \`osm_id\` bigint(20) NOT NULL,
    \`name\` varchar(255) DEFAULT NULL,
    \`category\` varchar(100) NOT NULL,
    \`category_label\` varchar(150) DEFAULT NULL,
    \`latitude\` decimal(10,7) NOT NULL,
    \`longitude\` decimal(10,7) NOT NULL,
    \`source\` varchar(100) DEFAULT NULL,
    \`tags\` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL,
    PRIMARY KEY (\`id\`),
    UNIQUE KEY \`unique_osm\` (\`osm_type\`,\`osm_id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

  CREATE TABLE IF NOT EXISTS \`search_pois\` (
    \`search_id\` int(11) NOT NULL,
    \`poi_id\` int(11) NOT NULL,
    PRIMARY KEY (\`search_id\`,\`poi_id\`),
    KEY \`poi_id\` (\`poi_id\`)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

  CREATE TABLE IF NOT EXISTS \`clusters\` (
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
`;

/**
 * S'assure que la base de données et les tables existent.
 * Crée la base à la volée dès la première requête si elle est absente.
 */
async function ensureDatabaseExists() {
  if (isInitialized) return;

  const dbHost = process.env.DB_HOST || 'localhost';
  const dbPort = Number.parseInt(process.env.DB_PORT || '3306', 10);
  const dbUser = process.env.DB_USER || 'root';
  const dbPassword = process.env.DB_PASSWORD || '';
  const dbName = process.env.DB_NAME || 'DriveSpot';

  // Connexion racine sans base pour vérifier / créer la BDD
  const rootConn = await mysql.createConnection({
    host: dbHost,
    port: dbPort,
    user: dbUser,
    password: dbPassword,
    multipleStatements: true,
  });

  try {
    await rootConn.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;`);
    await rootConn.query(`USE \`${dbName}\`;`);
    await rootConn.query(AUTO_INIT_SQL);

    // Création de la procédure de calcul si absente
    try {
      await rootConn.query(`
        CREATE PROCEDURE IF NOT EXISTS \`calculate_search_clusters\`(IN p_search_id INT)
        BEGIN
          DELETE FROM \`clusters\` WHERE \`search_id\` = p_search_id;

          INSERT INTO \`clusters\` (
            \`search_id\`, \`cell_latitude\`, \`cell_longitude\`,
            \`latitude\`, \`longitude\`, \`poi_count\`, \`category_count\`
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
    } catch (_) {
      // Procédure déjà existante
    }

    isInitialized = true;
    console.log(`[MySQL] Base de données '${dbName}' vérifiée et prête.`);
  } finally {
    await rootConn.end();
  }
}

export function getPool() {
  if (!pool) {
    pool = mysql.createPool({
      host: process.env.DB_HOST || 'localhost',
      port: Number.parseInt(process.env.DB_PORT || '3306', 10),
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '',
      database: process.env.DB_NAME || 'DriveSpot',
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      decimalNumbers: true,
      multipleStatements: true,
    });
  }
  return pool;
}

export async function testConnection() {
  await ensureDatabaseExists();
  const currentPool = getPool();
  const connection = await currentPool.getConnection();
  try {
    await connection.ping();
    return true;
  } finally {
    connection.release();
  }
}

export async function closePool() {
  if (pool) {
    await pool.end();
    pool = null;
    isInitialized = false;
  }
}
