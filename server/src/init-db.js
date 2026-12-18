import { pool } from './db.js';
const sql = `
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE IF NOT EXISTS users (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), username VARCHAR(40) UNIQUE NOT NULL,
 display_name VARCHAR(80) NOT NULL, email VARCHAR(160) UNIQUE NOT NULL,
 password_hash TEXT NOT NULL, avatar_url TEXT, about TEXT DEFAULT 'Disponible',
 last_seen TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS conversations (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), title VARCHAR(100), is_group BOOLEAN DEFAULT FALSE,
 created_by UUID REFERENCES users(id) ON DELETE SET NULL, created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS conversation_members (
 conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE,
 user_id UUID REFERENCES users(id) ON DELETE CASCADE, role VARCHAR(20) DEFAULT 'member',
 joined_at TIMESTAMPTZ DEFAULT NOW(), archived_at TIMESTAMPTZ, PRIMARY KEY(conversation_id,user_id)
);
CREATE TABLE IF NOT EXISTS messages (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE,
 sender_id UUID REFERENCES users(id) ON DELETE SET NULL, content TEXT, message_type VARCHAR(20) DEFAULT 'text',
 file_name TEXT, file_url TEXT, mime_type TEXT, duration_seconds INTEGER,
 reply_to UUID REFERENCES messages(id) ON DELETE SET NULL, created_at TIMESTAMPTZ DEFAULT NOW(), edited_at TIMESTAMPTZ,
 is_deleted BOOLEAN NOT NULL DEFAULT FALSE
);
ALTER TABLE messages ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE IF NOT EXISTS message_hidden (
 message_id UUID REFERENCES messages(id) ON DELETE CASCADE,
 user_id UUID REFERENCES users(id) ON DELETE CASCADE,
 hidden_at TIMESTAMPTZ DEFAULT NOW(),
 PRIMARY KEY(message_id,user_id)
);
ALTER TABLE conversation_members ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_messages_conversation_date ON messages(conversation_id,created_at DESC);
CREATE TABLE IF NOT EXISTS message_receipts (
 message_id UUID REFERENCES messages(id) ON DELETE CASCADE, user_id UUID REFERENCES users(id) ON DELETE CASCADE,
 delivered_at TIMESTAMPTZ, read_at TIMESTAMPTZ, PRIMARY KEY(message_id,user_id)
);
CREATE TABLE IF NOT EXISTS call_logs (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
 caller_id UUID REFERENCES users(id) ON DELETE SET NULL, call_type VARCHAR(10) NOT NULL,
 started_at TIMESTAMPTZ DEFAULT NOW(), ended_at TIMESTAMPTZ, status VARCHAR(20) DEFAULT 'initiated'
);`;
try { await pool.query(sql); console.log('Base de données initialisée.'); } catch(e) { console.error(e); process.exitCode=1; } finally { await pool.end(); }
