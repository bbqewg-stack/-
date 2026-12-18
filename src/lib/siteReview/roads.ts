// 실제 도로선(수치지형도) 불러오기 — 같은 범위는 한 번만 요청
import { geometriesBox } from "./demGrid";
import type { ReviewParcel, RoadLine } from "./types";

const cache = new Map<string, Promise<RoadLine[] | null>>();

/** 대상 필지 범위(+약 50m)의 도로선, 실패하면 null */
export function fetchRoads(parcels: ReviewParcel[]): Promise<RoadLine[] | null> {
  const geoms = parcels.filter(p => p.status === "done" && p.geometry).map(p => p.geometry!);
  if (!geoms.length) return Promise.resolve([]);
  const [w, s, e, n] = geometriesBox(geoms);
  const m = 0.0006;
  const key = [w - m, s - m, e + m, n + m].map(v => v.toFixed(5)).join(",");
  let p = cache.get(key);
  if (!p) {
    p = fetch(`/api/site-review/roads?bbox=${key}`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => (d?.ok ? (d.roads as RoadLine[]) : null))
      .catch(() => null);
    p.then(v => v === null && cache.delete(key)); // 실패는 다음에 다시 시도
    cache.set(key, p);
  }
  return p;
}
