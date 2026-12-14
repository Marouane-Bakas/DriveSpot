#!/usr/bin/env node
import { testConnection, closePool } from '../src/db/connection.js';

async function main() {
  try {
    await testConnection();
    console.log('Connexion BDD réussie');
    process.exit(0);
  } catch (error) {
    console.error('Erreur de connexion BDD :', error.message);
    process.exit(1);
  } finally {
    await closePool();
  }
}

main();
