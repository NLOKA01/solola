# Solola — Parler, simplement

Application de messagerie web React + Express + PostgreSQL + Socket.IO + MinIO + PeerJS.

## Changements de cette version
- Nouvelle identité visuelle beige, brun et blanc avec le logo `Solola`.
- Aperçu des images intégré et optimisation côté navigateur (redimensionnement 1920 px max + WebP lorsque le gain est réel).
- Notes vocales via `MediaRecorder` : autorisation microphone, enregistrement, durée, annulation et envoi direct.
- Recherche de messages texte et noms de pièces jointes dans la conversation ouverte.
- Archivage et restauration des conversations.
- Sélection multiple, archivage groupé et suppression groupée des conversations.
- Suppression d'une conversation pour soi ; suppression d'un groupe pour tous par un administrateur.
- Suppression personnelle des marqueurs « message supprimé ».
- Fermeture automatique des menus contextuels lorsque l'on clique à l'extérieur ou appuie sur Échap.
- Migration SQL idempotente de `archived_at` sur `conversation_members`.

## Installation / mise à jour
1. Sauvegarder le dossier actuel.
2. Décompresser cette archive dans le dossier du projet.
3. Conserver le `.env` local existant. Ne pas remplacer les secrets.
4. À la racine :

```powershell
docker compose up -d --build api
```

5. Dans un autre PowerShell :

```powershell
cd client
npm install
npm run dev
```

6. Ouvrir `http://localhost:5173`.

La migration `archived_at` est exécutée automatiquement par `init-db.js` au démarrage de l'API, si le projet exécute déjà ce script dans son point d'entrée. Vérifier `docker compose logs api` au premier démarrage.

## Notes vocales
Le navigateur doit être sur `localhost` ou HTTPS et l'utilisateur doit autoriser le microphone. Le bouton microphone lance un enregistrement ; le trombone reste réservé aux fichiers existants.

## Appels audio/vidéo entre utilisateurs
Les appels utilisent PeerJS + Socket.IO pour la signalisation. STUN Google est configuré comme aide à la traversée NAT. Pour que les appels fonctionnent de manière fiable entre réseaux mobiles, Wi-Fi d'entreprise et NAT restrictifs, configurer un serveur TURN accessible depuis Internet :
- `VITE_TURN_URL` (ex. `turn:turn.example.com:3478`)
- `VITE_TURN_USERNAME`
- `VITE_TURN_CREDENTIAL`

Ces variables sont intégrées au bundle frontend : en production, utiliser des identifiants TURN temporaires générés côté serveur, pas un secret permanent exposé au navigateur. Sans TURN, certains appels peuvent échouer selon les réseaux. Le service PeerJS public par défaut dépend également de la disponibilité de son infrastructure ; en production, héberger son propre PeerServer et configurer `VITE_PEER_HOST`, `VITE_PEER_PORT`, `VITE_PEER_PATH` si l'implémentation est étendue.

## Limites et sécurité
- Le chiffrement de bout en bout n'est pas implémenté ; ne pas présenter les échanges comme chiffrés de bout en bout.
- Les pièces jointes sont accessibles via le bucket MinIO public en lecture configuré par le compose. Pour des données privées, remplacer cela par des URL présignées avec durée de vie courte.
- Le projet est un socle fonctionnel, pas encore une solution de production auditée. Activer HTTPS, changer les identifiants MinIO par défaut, protéger les secrets et mettre en place un serveur TURN.
- La suppression de conversation « pour moi » retire l'appartenance de l'utilisateur ; les autres membres conservent leur historique. La suppression d'un groupe pour tous est réservée à un administrateur du groupe.
