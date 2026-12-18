#!/bin/sh
# Génère un certificat HTTPS auto-signé pour le développement (valable 1 an).
# Usage : sh scripts/gen-cert.sh [adresse-IP-ou-nom-de-la-machine]
HOST="${1:-localhost}"
case "$HOST" in
  *[!0-9.]*) SAN="DNS:localhost,DNS:$HOST,IP:127.0.0.1" ;;
  *) SAN="DNS:localhost,IP:127.0.0.1,IP:$HOST" ;;
esac
mkdir -p certs
openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
  -keyout certs/solola.key -out certs/solola.crt \
  -subj "/CN=$HOST/O=Solola" -addext "subjectAltName=$SAN"
echo "Certificats créés dans ./certs — mets HTTPS_ENABLED=true dans .env"
