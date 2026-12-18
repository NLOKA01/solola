import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { randomUUID } from 'node:crypto';

// Adresse de MinIO dans le réseau Docker (ou localhost en développement).
const endpoint = `http${process.env.MINIO_USE_SSL === 'true' ? 's' : ''}://${process.env.MINIO_ENDPOINT || 'localhost'}:${process.env.MINIO_PORT || 9000}`;
const bucket = process.env.MINIO_BUCKET || 'solola-files';
const s3 = new S3Client({
  region: 'us-east-1', endpoint, forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.MINIO_ACCESS_KEY || 'minioadmin',
    secretAccessKey: process.env.MINIO_SECRET_KEY || 'minioadmin'
  }
});

// Envoie un fichier dans MinIO ; l'URL stockée est relative à l'API (/api/files/<clé>).
export async function storeFile(file) {
  const safeName = (file.originalname || 'fichier').replace(/[^a-zA-Z0-9._-]/g, '_');
  const key = `${Date.now()}-${randomUUID()}-${safeName}`;
  await s3.send(new PutObjectCommand({
    Bucket: bucket, Key: key, Body: file.buffer, ContentType: file.mimetype, ContentLength: file.size
  }));
  return { key, url: `/api/files/${encodeURIComponent(key)}` };
}

// Lit un fichier (avec support de l'en-tête Range pour la lecture audio/vidéo).
export async function getFile(key, range) {
  return s3.send(new GetObjectCommand({ Bucket: bucket, Key: key, Range: range }));
}
