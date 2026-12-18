// 최근 검색한 지번 (직원 계정별 최근 5건) — 저장된 부지(직원 공용)와 별개
import { query } from "@/lib/db";

export const RECENT_LIMIT = 5;

export interface RecentSearch {
  id: number;
  input_text: string;
  /** 입력의 행정구역 → 확정된 행정구역 (재조회 시 다시 고르지 않게) */
  regions: Record<string, string>;
  label: string;
  parcels: number;
  area: number;
  searched_at: string;
}

let ready = false;
export async function initRecentSearches() {
  if (ready) return;
  await query(`
    CREATE TABLE IF NOT EXISTS site_review_recent (
      id SERIAL PRIMARY KEY,
      user_email TEXT NOT NULL,
      input_text TEXT NOT NULL,
      regions JSONB NOT NULL DEFAULT '{}'::jsonb,
      label TEXT NOT NULL DEFAULT '',
      parcels INTEGER NOT NULL DEFAULT 0,
      area REAL NOT NULL DEFAULT 0,
      searched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (user_email, input_text)
    )
  `);
  ready = true;
}

export async function listRecent(email: string): Promise<RecentSearch[]> {
  await initRecentSearches();
  const r = await query(
    `SELECT id, input_text, regions, label, parcels, area, searched_at FROM site_review_recent
     WHERE user_email = $1 ORDER BY searched_at DESC LIMIT $2`,
    [email, RECENT_LIMIT],
  );
  return r.rows as RecentSearch[];
}

/** 같은 입력이면 시각만 갱신, 계정별 최근 5건만 남김 */
export async function recordRecent(email: string, v: Omit<RecentSearch, "id" | "searched_at">) {
  await initRecentSearches();
  await query(
    `INSERT INTO site_review_recent (user_email, input_text, regions, label, parcels, area, searched_at)
     VALUES ($1, $2, $3, $4, $5, $6, now())
     ON CONFLICT (user_email, input_text) DO UPDATE SET
       regions = EXCLUDED.regions, label = EXCLUDED.label, parcels = EXCLUDED.parcels, area = EXCLUDED.area, searched_at = now()`,
    [email, v.input_text, JSON.stringify(v.regions), v.label, v.parcels, v.area],
  );
  await query(
    `DELETE FROM site_review_recent WHERE user_email = $1 AND id NOT IN (
       SELECT id FROM site_review_recent WHERE user_email = $1 ORDER BY searched_at DESC LIMIT $2
     )`,
    [email, RECENT_LIMIT],
  );
}

export async function removeRecent(email: string, id: number | null) {
  await initRecentSearches();
  if (id === null) await query(`DELETE FROM site_review_recent WHERE user_email = $1`, [email]);
  else await query(`DELETE FROM site_review_recent WHERE user_email = $1 AND id = $2`, [email, id]);
}
