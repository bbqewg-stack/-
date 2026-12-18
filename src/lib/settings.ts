// 회사 공통 설정 (관리자만 변경) — key/value(JSONB)
import { query } from "@/lib/db";

let ready: Promise<void> | null = null;

export function initSettings() {
  ready ??= query(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL,
      updated_by TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)
    .then(() => undefined)
    .catch(e => {
      ready = null; // 실패하면 다음 요청에서 다시 시도
      throw e;
    });
  return ready;
}

export interface SettingRow<T> {
  value: T;
  updated_by: string | null;
  updated_at: string;
}

export async function getSetting<T>(key: string): Promise<SettingRow<T> | null> {
  await initSettings();
  const r = await query("SELECT value, updated_by, updated_at FROM app_settings WHERE key = $1", [key]);
  return (r.rows[0] as SettingRow<T>) ?? null;
}

export async function setSetting(key: string, value: unknown, by: string): Promise<SettingRow<unknown>> {
  await initSettings();
  const r = await query(
    `INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ($1, $2, $3, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()
     RETURNING value, updated_by, updated_at`,
    [key, JSON.stringify(value), by],
  );
  return r.rows[0] as SettingRow<unknown>;
}
