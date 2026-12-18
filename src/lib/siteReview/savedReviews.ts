import { query } from "@/lib/db";
import type { LayoutOptions } from "./autoLayout";

/** 저장된 부지 검토 — 결과가 아니라 "다시 조회하는 데 필요한 입력"을 저장 (토지 정보는 조회 때마다 최신으로) */
export interface SavedReviewOptions {
  /** 입력한 행정구역 → 확정한 정식 법정동 (모호한 주소 선택을 다시 묻지 않도록) */
  regions: Record<string, string>;
  radius: number;
  slopeLimit: number;
  slopeOn: boolean;
  setbackOn: boolean;
  setbackDist: number;
  /** 자동 배치 조건 (배치를 실행한 상태로 저장했을 때만) — 불러오면 조회 후 배치까지 재실행 */
  layout?: LayoutOptions;
  /** 직접 맞춘 지적 위치 보정 (m, 동·북 +) — 없으면 불러올 때 자동 추정 */
  cadShift?: { dx: number; dy: number };
}

export interface SavedReviewSummary {
  parcels: number;
  area: number;
  ok: number;
  review: number;
  block: number;
  /** 자동 배치 결과 요약 */
  layoutModules?: number;
  layoutKw?: number;
}

export interface SavedReview {
  id: number;
  name: string;
  input_text: string;
  options: SavedReviewOptions;
  summary: SavedReviewSummary | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

let ready = false;
export async function initSavedReviews() {
  if (ready) return;
  await query(`
    CREATE TABLE IF NOT EXISTS site_reviews (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      input_text TEXT NOT NULL,
      options JSONB NOT NULL DEFAULT '{}'::jsonb,
      summary JSONB,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT now(),
      updated_at TIMESTAMPTZ DEFAULT now()
    )
  `);
  ready = true;
}
