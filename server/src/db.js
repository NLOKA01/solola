import pg from 'pg';
import dotenv from 'dotenv';
dotenv.config({ path: new URL('../../.env', import.meta.url) });
const { Pool } = pg;
export const pool = new Pool({ connectionString: process.env.DATABASE_URL });
export async function query(sql, params = []) { return pool.query(sql, params); }
