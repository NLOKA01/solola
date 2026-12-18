<<<<<<< HEAD
# Solola — messagerie web (projet académique)

**Solola** (« parler » en lingala) est une application de messagerie web : comptes, discussions privées et de groupe, messages temps réel, notes vocales, partage de fichiers, appels audio/vidéo.

## Technologies
| Besoin | Technologie |
|---|---|
| Temps réel (messages, présence, signalisation d'appels) | **Socket.IO** sur **WebSocket** |
| Appels audio/vidéo pair à pair | **PeerJS** (serveur PeerJS privé intégré à l'API, chemin `/peerjs`) |
| Chiffrement des échanges | **HTTPS** (certificat auto-signé en développement) |
| Base de données | **PostgreSQL** |
| Stockage des fichiers, images et vocaux | **MinIO** (compatible S3) |
| Interface | React + Vite |

## Démarrage rapide
```bash
cp .env.example .env              # puis changer JWT_SECRET
docker compose up -d postgres minio minio-init
npm run install:all
npm run db:init --prefix server
npm run dev                       # API : :4000 — client : :5173
```
Ouvrir `http://localhost:5173`, créer deux comptes (deux navigateurs ou profils différents) et discuter.

## Activer HTTPS (obligatoire pour les appels entre deux machines)
Le navigateur n'autorise le micro et la caméra que sur `localhost` ou en HTTPS.
```bash
npm run cert                       # ou : sh scripts/gen-cert.sh 192.168.1.20  (IP de la machine)
# dans .env : HTTPS_ENABLED=true
# dans client/.env : VITE_API_URL=https://192.168.1.20:4000
```
Relancer `npm run dev`, puis ouvrir `https://<adresse>:5173` sur chaque appareil et accepter une fois le certificat auto-signé (aussi pour `https://<adresse>:4000`).

## Fonctionnalités
- Inscription/connexion (bcrypt + JWT).
- Messages en temps réel, indicateur de saisie, présence, modification et suppression (pour moi / pour tous, suppression définitive des messages supprimés).
- Notes vocales enregistrées au micro (MediaRecorder), images compressées avant envoi, fichiers.
- Recherche dans les messages d'une conversation.
- Archivage et suppression d'une ou plusieurs conversations, suppression de groupes (administrateur).
- Appels audio et vidéo privés et de groupe (maillage PeerJS), sonneries, journal d'appels.

## Architecture
- `client/` : React. `src/sounds.js` génère les sonneries (Web Audio).
- `server/src/index.js` : API REST, Socket.IO, serveur PeerJS, HTTPS. `storage.js` : MinIO. `init-db.js` : schéma SQL.
- Les fichiers sont servis par l'API (`/api/files/<clé>`), jamais directement par MinIO : pas de contenu mixte en HTTPS.

## Remarques
- Entre deux réseaux différents, ajouter un serveur TURN (`VITE_TURN_URL` dans `client/.env`).
- Si tu avais déjà lancé l'ancienne version Docker, exécute `docker compose down -v` : la base, l'utilisateur et le bucket s'appellent maintenant `solola`.
=======
# solola
>>>>>>> af4b3467a0fc0c8b5b4d1c223f2dac34be621416
