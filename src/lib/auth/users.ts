// 접속 허용 사용자 목록 (Supabase PostgreSQL)
import { query } from "@/lib/db";
import { adminEmail, type Role } from "./session";

export interface AppUser {
  email: string;
  name: string;
  role: Role;
  created_at: string;
  last_login_at: string | null;
  added_by: string | null;
}

let ready: Promise<void> | null = null;

function ensureTable() {
  if (!ready) {
    ready = query(`
      CREATE TABLE IF NOT EXISTS app_users (
        email TEXT PRIMARY KEY,
        name TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin','user')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_login_at TIMESTAMPTZ,
        added_by TEXT
      )
    `).then(() => undefined).catch(e => {
      ready = null;
      throw e;
    });
  }
  return ready;
}

export const normEmail = (e: string) => e.trim().toLowerCase();

/** 접속 허용 여부 + 권한. 최초 관리자(ADMIN_EMAIL)는 목록에 없어도 자동 등록 */
export async function findUser(email: string): Promise<AppUser | null> {
  await ensureTable();
  const e = normEmail(email);
  const r = await query(`SELECT * FROM app_users WHERE email = $1`, [e]);
  if (r.rows[0]) return r.rows[0] as AppUser;
  if (e && e === adminEmail()) {
    const ins = await query(
      `INSERT INTO app_users (email, name, role, added_by) VALUES ($1, '', 'admin', 'system')
       ON CONFLICT (email) DO UPDATE SET role = 'admin' RETURNING *`,
      [e]
    );
    return ins.rows[0] as AppUser;
  }
  return null;
}

export async function touchLogin(email: string, name: string) {
  await ensureTable();
  await query(
    `UPDATE app_users SET last_login_at = now(), name = CASE WHEN name = '' THEN $2 ELSE name END WHERE email = $1`,
    [normEmail(email), name]
  );
}

export async function listUsers(): Promise<AppUser[]> {
  await ensureTable();
  const r = await query(`SELECT * FROM app_users ORDER BY role = 'admin' DESC, created_at ASC`);
  return r.rows as AppUser[];
}

export async function addUser(email: string, name: string, role: Role, by: string) {
  await ensureTable();
  await query(
    `INSERT INTO app_users (email, name, role, added_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, role = EXCLUDED.role`,
    [normEmail(email), name.trim(), role, by]
  );
}

export async function updateUser(email: string, patch: { name?: string; role?: Role }) {
  await ensureTable();
  await query(
    `UPDATE app_users SET name = COALESCE($2, name), role = COALESCE($3, role) WHERE email = $1`,
    [normEmail(email), patch.name ?? null, patch.role ?? null]
  );
}

export async function removeUser(email: string) {
  await ensureTable();
  await query(`DELETE FROM app_users WHERE email = $1`, [normEmail(email)]);
}

export async function countAdmins(): Promise<number> {
  await ensureTable();
  const r = await query(`SELECT count(*)::int AS n FROM app_users WHERE role = 'admin'`);
  return r.rows[0].n as number;
}
