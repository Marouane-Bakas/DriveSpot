# DriveSpots — Cartographie et Persistance MySQL des parcours de conduite

DriveSpots aide les responsables d’agence et les moniteurs d’auto-école à préparer leurs parcours. À partir d’une adresse géographique, l’application visualise les aménagements routiers utiles aux leçons de conduite dans un carré de **3 km × 3 km** centré sur ce point de départ.

Cette version intègre une véritable **couche de persistance relationnelle MySQL** permettant d'éviter les requêtes Overpass répétitives et de calculer les clusters métier directement dans le moteur de base de données.

---

## 1. Modélisation et Schéma de Données (MPD)

La base de données `drivespot_db` est organisée autour de 4 tables relationnelles :

```mermaid
erDiagram
    searches ||--o{ search_pois : "contient"
    pois ||--o{ search_pois : "associé à"
    searches ||--o{ clusters : "possède"

    searches {
        BIGINT id PK
        DECIMAL(10,7) center_latitude
        DECIMAL(10,7) center_longitude
        VARCHAR(50) center_key UK "Ex: 45.75800:4.85500"
        DECIMAL(10,7) south
        DECIMAL(10,7) west
        DECIMAL(10,7) north
        DECIMAL(10,7) east
        ENUM status "'en_cours','termine','erreur'"
        DATETIME created_at
        DATETIME updated_at
    }

    pois {
        BIGINT id PK
        VARCHAR(20) osm_type
        BIGINT osm_id
        VARCHAR(255) name
        VARCHAR(100) category
        VARCHAR(150) category_label
        DECIMAL(10,7) latitude
        DECIMAL(10,7) longitude
        VARCHAR(100) source
        JSON tags
        DATETIME created_at
        DATETIME updated_at
    }

    search_pois {
        BIGINT id PK
        BIGINT search_id FK
        BIGINT poi_id FK
        DATETIME created_at
    }

    clusters {
        BIGINT id PK
        BIGINT search_id FK
        DECIMAL(10,7) latitude "Position moyenne"
        DECIMAL(10,7) longitude "Position moyenne"
        DECIMAL(10,3) grid_latitude "Arrondi à 3 décimales"
        DECIMAL(10,3) grid_longitude "Arrondi à 3 décimales"
        INT poi_count
        INT category_count ">= 3 catégories distinctes"
        DATETIME created_at
    }
```

### Contraintes clés et index :
- **searches** : `center_key` est unique (`UNIQUE KEY`), calculée sur les coordonnées GPS arrondies à 5 décimales (`latitude.toFixed(5):longitude.toFixed(5)`).
- **pois** : couple `(osm_type, osm_id)` unique (`UNIQUE KEY`) pour empêcher les doublons d'objets OpenStreetMap.
- **search_pois** : couple `(search_id, poi_id)` unique avec suppression en cascade (`ON DELETE CASCADE`).
- **clusters** : triplet `(search_id, grid_latitude, grid_longitude)` unique. Calculé directement par MySQL avec `calculate_search_clusters(searchId)`.

---

## 2. Installation et Configuration MySQL

### Prérequis
- **Node.js** >= 22 LTS
- **MySQL** 8.0+ ou **MariaDB** 10.4+ (ex: via XAMPP, Docker ou service natif)

### Initialisation de la base de données

1. Ouvrir votre outil d'administration préféré (**DBeaver**, **phpMyAdmin** ou terminal MySQL).
2. Exécuter le script SQL situé dans `database/schema.sql` :
   ```bash
   mysql -u root -p < database/schema.sql
   ```
   *(Ou exécuter l'intégralité du contenu du fichier dans l'éditeur SQL de DBeaver / phpMyAdmin)*.

3. Configurer le fichier `.env` :
   ```env
   PORT=3000
   GEOGOUV_COMPLETION_ENDPOINT=https://data.geopf.fr/geocodage/completion/
   NEXTGIS_OVERPASS_URL=https://overpass.nextgis.com/my-votre-cle/api/interpreter
   GEOCODING_TIMEOUT_MS=8000
   OVERPASS_TIMEOUT_MS=30000
   PUBLIC_USER_AGENT=DriveSpots/1.0 (+https://github.com/sixcamille/tp-sgbd)

   # Configuration MySQL
   DB_HOST=localhost
   DB_PORT=3306
   DB_USER=root
   DB_PASSWORD=
   DB_NAME=drivespot_db
   ```

---

## 3. Lancement et Utilisation

Installer les dépendances et démarrer l'application :

```bash
npm install
npm run dev
```

Accéder à l'application sur `http://localhost:3000`.

- **Première recherche d'une adresse** (ex: *Place Bellecour, Lyon*) :
  - Interrogation de l'API Overpass NextGIS.
  - Normalisation des POI.
  - Sauvegarde de la recherche et des POI dans MySQL au sein d'une transaction.
  - Calcul et stockage des clusters par la procédure stockée MySQL.
  - Source retournée : `OpenStreetMap`.
- **Deuxième recherche de la même adresse** :
  - Détection automatique de la recherche existante via `center_key`.
  - Chargement instantané des POI et clusters précalculés depuis MySQL.
  - Aucun appel réseau vers Overpass.
  - Source retournée : `BDD`.

---

## 4. Tests et Validation

Deux suites de tests sont disponibles :

1. **Test de connexion MySQL :**
   ```bash
   node scripts/test-db.js
   ```
   *Affiche `Connexion BDD réussie`.*

2. **Suite de tests d'intégration (Scénarios 1 à 10 complets) :**
   ```bash
   node scripts/test-repository.js
   ```
   *Vérifie la connexion, l'enregistrement, la lecture, la déduplication, le calcul des clusters en SQL, la sélection dynamique de la source, la persistance, l'actualisation et la parité d'arrondi sur coordonnées négatives.*

3. **Tests unitaires automatisés Node.js :**
   ```bash
   node --test tests/bounds.test.js tests/clusters.test.js tests/config.test.js tests/geocoding.test.js tests/normalizePoi.test.js tests/osm.test.js tests/requestJson.test.js tests/search.test.js tests/app.test.js
   ```

---

## 5. Mesure Réelle des Performances

Les mesures suivantes ont été effectuées en conditions réelles sur la zone dense de la **Place Bellecour, 69002 Lyon** (périmètre de 3 km × 3 km, 4 239 POI réels) :

| Indicateur | Première recherche (OSM) | Deuxième recherche (MySQL) | Gain / Amélioration |
| :--- | :---: | :---: | :---: |
| **Temps total mesuré** | **5 310 ms** | **266 ms** | **Accélération × 20** |
| **Temps serveur API** | 4 942 ms | 78.7 ms | **Accélération × 62** |
| **Source de données** | `OpenStreetMap` | `BDD` | Aucune dépendance externe en cache |
| **Nombre de POI** | 4 239 | 4 239 | Données strictement identiques |
| **Nombre de clusters** | 145 | 145 | Calcul SQL rigoureusement équivalent |

---

## 6. Architecture Technique

- `database/schema.sql` : Définition DDL des tables, index, clés étrangères et procédure stockée `calculate_search_clusters`.
- `src/db/connection.js` : Pool de connexions géré avec `mysql2/promise` et `dotenv`.
- `src/repositories/poiRepository.js` : Implémentation du Repository Pattern (transactions ACID, déduplication, requêtes préparées).
- `src/providers/databaseProvider.js` : Fournisseur de POI hybride (décision dynamique Overpass vs BDD).
- `src/services/search.js` : Orchestrateur de recherche DriveSpot.
- `scripts/test-db.js` & `scripts/test-repository.js` : Scripts de vérification et d'intégration.
