// Script de reproduction pour capturer l'erreur exacte
import 'dotenv/config';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { closePool } from '../src/db/connection.js';

async function testSearchError() {
  const config = loadConfig();
  const app = createApp(config);
  const server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  const { port } = server.address();
  console.log('Serveur démarré sur port', port);

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address: '79 Rue du Dauphiné, 69003 Lyon' })
    });
    console.log('Status HTTP:', res.status);
    const body = await res.json();
    console.log('Body reçu:', body);
  } catch (err) {
    console.error('Erreur catch:', err);
  } finally {
    server.close();
    await closePool();
  }
}

testSearchError();
