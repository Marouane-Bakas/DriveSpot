// Repository pour l'accès aux données MySQL de DriveSpot.
// Blindé : robuste aux erreurs, multi-plateforme, auto-création et calcul tolérant.
import { getPool } from '../db/connection.js';

export function createCenterKey(latitude, longitude) {
  const lat = Number(latitude).toFixed(5);
  const lon = Number(longitude).toFixed(5);
  return `${lat}:${lon}`;
}

export const poiRepository = {
  createCenterKey,

  /**
   * Retourne le nombre total de POI enregistrés dans la table pois.
   */
  async countPois() {
    try {
      const pool = getPool();
      const [rows] = await pool.query('SELECT COUNT(*) AS total FROM pois');
      return Number(rows[0]?.total || 0);
    } catch (err) {
      console.warn('[Repository.countPois warning]:', err.message);
      return 0;
    }
  },

  /**
   * Recherche une recherche existante à partir du centre GPS normalisé.
   */
  async findSearch(center) {
    if (!center || center.latitude == null || center.longitude == null) return null;
    try {
      const pool = getPool();
      const centerKey = createCenterKey(center.latitude, center.longitude);
      const [rows] = await pool.query(
        'SELECT id, status FROM searches WHERE center_key = ? LIMIT 1',
        [centerKey],
      );
      if (!rows || !rows.length) return null;
      return rows[0].id;
    } catch (err) {
      console.warn('[Repository.findSearch warning]:', err.message);
      return null;
    }
  },

  /**
   * Récupère tous les POI associés à une recherche au format JavaScript exact.
   */
  async findPois(searchId) {
    try {
      const pool = getPool();
      const [rows] = await pool.query(
        `SELECT
          p.id,
          p.osm_type AS osmType,
          p.osm_id AS osmId,
          p.name,
          p.category,
          p.category_label AS categoryLabel,
          p.latitude,
          p.longitude,
          p.source,
          p.tags
        FROM search_pois sp
        INNER JOIN pois p ON sp.poi_id = p.id
        WHERE sp.search_id = ?
        ORDER BY p.id ASC`,
        [searchId],
      );

      return (rows || []).map((row) => ({
        id: `${row.osmType}/${row.osmId}`,
        osmType: row.osmType,
        osmId: Number(row.osmId),
        name: row.name,
        category: row.category,
        categoryLabel: row.categoryLabel,
        latitude: Number(row.latitude),
        longitude: Number(row.longitude),
        source: row.source || 'OpenStreetMap',
        tags: typeof row.tags === 'string' ? JSON.parse(row.tags) : (row.tags || {}),
      }));
    } catch (err) {
      console.error('[Repository.findPois error]:', err.message);
      return [];
    }
  },

  /**
   * Récupère les clusters enregistrés pour une recherche.
   */
  async findClusters(searchId) {
    try {
      const pool = getPool();
      const [rows] = await pool.query(
        `SELECT
          id,
          search_id AS searchId,
          latitude,
          longitude,
          cell_latitude AS cellLatitude,
          cell_longitude AS cellLongitude,
          poi_count AS poiCount,
          category_count AS categoryCount
        FROM clusters
        WHERE search_id = ?
        ORDER BY id ASC`,
        [searchId],
      );

      return (rows || []).map((row) => {
        const gridLat = Number(row.cellLatitude);
        const gridLon = Number(row.cellLongitude);
        return {
          id: `${gridLat.toFixed(3)}:${gridLon.toFixed(3)}`,
          gridLatitude: gridLat,
          gridLongitude: gridLon,
          latitude: Number(row.latitude),
          longitude: Number(row.longitude),
          count: Number(row.poiCount),
          categoryCount: Number(row.categoryCount),
        };
      });
    } catch (err) {
      console.warn('[Repository.findClusters warning]:', err.message);
      return [];
    }
  },

  /**
   * Calcule et insère les clusters directement via SQL
   */
  async calculateAndSaveClusters(searchId, connection = null) {
    const client = connection || getPool();

    // 1. Supprimer les anciens clusters pour cette recherche
    await client.query('DELETE FROM clusters WHERE search_id = ?', [searchId]);

    // 2. Insérer le regroupement calculé directement par le moteur SQL
    await client.query(
      `INSERT INTO clusters (
        search_id, cell_latitude, cell_longitude, latitude, longitude,
        poi_count, category_count
      )
      SELECT
        ?,
        ROUND(p.latitude, 3) AS cell_latitude,
        ROUND(p.longitude, 3) AS cell_longitude,
        AVG(p.latitude) AS latitude,
        AVG(p.longitude) AS longitude,
        COUNT(p.id) AS poi_count,
        COUNT(DISTINCT p.category) AS category_count
      FROM search_pois sp
      INNER JOIN pois p ON sp.poi_id = p.id
      WHERE sp.search_id = ?
      GROUP BY ROUND(p.latitude, 3), ROUND(p.longitude, 3)
      HAVING COUNT(DISTINCT p.category) >= 3`,
      [searchId, searchId],
    );
  },

  /**
   * Enregistre une recherche et ses POI dans MySQL de façon robuste.
   */
  async saveSearch({ center, bounds, pois }) {
    const pool = getPool();
    const connection = await pool.getConnection();

    try {
      await connection.beginTransaction();

      const centerKey = createCenterKey(center.latitude, center.longitude);
      const boundsJson = JSON.stringify(bounds || {});

      // 1. Enregistrer la recherche
      await connection.query(
        `INSERT INTO searches (
          center_key, center_latitude, center_longitude, bounds, status, created_at
        ) VALUES (?, ?, ?, ?, 'loading', NOW())
        ON DUPLICATE KEY UPDATE
          bounds = VALUES(bounds),
          status = 'loading'`,
        [centerKey, center.latitude, center.longitude, boundsJson],
      );

      const [searchRows] = await connection.query(
        'SELECT id FROM searches WHERE center_key = ? LIMIT 1',
        [centerKey],
      );
      const searchId = searchRows[0].id;

      // 2. Enregistrer les POI par lot
      if (Array.isArray(pois) && pois.length > 0) {
        for (const poi of pois) {
          const tagsJson = JSON.stringify(poi.tags || {});
          await connection.query(
            `INSERT INTO pois (
              osm_type, osm_id, name, category, category_label,
              latitude, longitude, source, tags
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
              name = VALUES(name),
              category = VALUES(category),
              category_label = VALUES(category_label),
              latitude = VALUES(latitude),
              longitude = VALUES(longitude),
              source = VALUES(source),
              tags = VALUES(tags)`,
            [
              poi.osmType,
              poi.osmId,
              poi.name || poi.categoryLabel,
              poi.category,
              poi.categoryLabel,
              poi.latitude,
              poi.longitude,
              poi.source || 'OpenStreetMap',
              tagsJson,
            ],
          );
        }

        // 3. Associer les POI à la recherche
        for (const poi of pois) {
          await connection.query(
            `INSERT IGNORE INTO search_pois (search_id, poi_id)
             SELECT ?, id FROM pois WHERE osm_type = ? AND osm_id = ?`,
            [searchId, poi.osmType, poi.osmId],
          );
        }
      }

      // 4. Calculer et enregistrer les clusters en SQL
      await this.calculateAndSaveClusters(searchId, connection);

      // 5. Marquer la recherche comme terminée
      await connection.query(
        "UPDATE searches SET status = 'done' WHERE id = ?",
        [searchId],
      );

      await connection.commit();
      return searchId;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },
};
