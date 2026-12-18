// 수목 위치 — 주변 필지 중 지목이 '임'(임야)인 곳에만 수목 높이를 적용
// 주변 필지 조회 범위 밖은 알 수 없으므로 임야로 가정(보수적), 대상 필지 안은 벌채 가정으로 수목 없음

import { PRECISE_Z } from "./elevation";
import { geometriesBox, lngLatToPx, polygonMask } from "./demGrid";
import type { GeoGeometry, NeighborParcel } from "./types";

export interface ForestMask {
  z: number;
  x0: number;
  y0: number;
  w: number;
  h: number;
  /** 0 = 임야 아님, 1 = 임야, 2 = 대상 필지 */
  mask: Uint8Array;
  /** 조회 범위 안 임야 필지 수 */
  forestCount: number;
}

/** "산12임" · "109-3 답" → 지목 약칭 ("임", "답") */
export function jimokOfNeighbor(jibun: string) {
  return jibun.trim().match(/[^\d\s-]+$/)?.[0] ?? "";
}

export function buildForestMask(neighbors: NeighborParcel[], site: GeoGeometry[]): ForestMask | null {
  if (neighbors.length === 0 || site.length === 0) return null;
  const box = geometriesBox([...neighbors.map(n => n.geometry), ...site]);
  const z = PRECISE_Z;
  const [ax, ay] = lngLatToPx(z, box[0], box[3]);
  const [bx, by] = lngLatToPx(z, box[2], box[1]);
  const x0 = Math.floor(ax), y0 = Math.floor(ay);
  const frame = { z, x0, y0, w: Math.ceil(bx) - x0 + 1, h: Math.ceil(by) - y0 + 1 };
  if (frame.w * frame.h > 4_000_000) return null;
  const forest = neighbors.filter(n => jimokOfNeighbor(n.jibun) === "임");
  const mask = polygonMask(frame, forest.map(n => n.geometry));
  polygonMask(frame, site, mask, 2);
  return { ...frame, mask, forestCount: forest.length };
}

/** 전역 z15 픽셀 좌표의 수목 여부 (조회 범위 밖은 임야로 가정) */
export function treeAtPx(f: ForestMask, gx: number, gy: number) {
  const x = Math.floor(gx) - f.x0, y = Math.floor(gy) - f.y0;
  if (x < 0 || y < 0 || x >= f.w || y >= f.h) return true;
  return f.mask[y * f.w + x] === 1;
}

export function treeAt(f: ForestMask, lng: number, lat: number) {
  const [gx, gy] = lngLatToPx(f.z, lng, lat);
  return treeAtPx(f, gx, gy);
}
