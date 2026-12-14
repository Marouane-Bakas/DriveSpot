// Script de test direct du repository avec la base DriveSpot
import 'dotenv/config';
import { testConnection, getPool, closePool } from '../src/db/connection.js';
import { poiRepository } from '../src/repositories/poiRepository.js';

async function diagnose() {
  console.log('1. Test connexion...');
  try {
    await testConnection();
    console.log('Connexion OK');
  } catch (err) {
    console.error('Erreur connexion:', err.message);
    return;
  }

  const pool = getPool();
  try {
    const [databases] = await pool.query('SHOW DATABASES LIKE "DriveSpot"');
    console.log('Databases trouvées:', databases);

    const [tables] = await pool.query('SHOW TABLES');
    console.log('Tables actuelles:', tables);

    // Test findSearch
    const searchId = await poiRepository.findSearch({ latitude: 45.758, longitude: 4.855 });
    console.log('findSearch result:', searchId);
  } catch (err) {
    console.error('Erreur SQL:', err);
  } finally {
    await closePool();
  }
}

diagnose();
