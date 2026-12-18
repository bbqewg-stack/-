// 지적 위치 보정 — 연속지적도(VWorld LP_PA_CBND_BUBUN)가 위성사진·지형과 어긋난 곳(지적 불부합)을 평행 이동으로 맞춤
//
// 연속지적도는 옛 종이 지적도를 이어 붙인 자료라 산간·농촌에서 수십 m 어긋나는 곳이 있다
// (예: 대구 동구 용수동 847-2 일대 동쪽 약 53m·남쪽 약 16m). 위성사진·정밀 지형·수치지형도(도로·건물)는
// 서로 맞으므로, 필지만 옮겨서 실제 땅 위치에서 경사·음영·배치를 계산한다.
// 카카오·네이버의 '지적편집도'는 이런 어긋남을 이미 보정한 자료라 그쪽과 비교하면 잘 맞는다.
//
// 자동 추정: 지목이 '도'(도로)인 필지와 수치지형도 도로 중심선이 가장 많이 겹치는 이동량을 찾는다.
import { geometriesBox, lngLatToPx, polygonMask, type GridFrame } from "./demGrid";
import type { GeoGeometry, NeighborParcel, ReviewParcel, RoadLine } from "./types";

/** 필지 이동량 (m) — dx: 동쪽 +, dy: 북쪽 + */
export interface CadShift {
  dx: number;
  dy: number;
}

export type CadShiftSource = "none" | "auto" | "manual";

export const ZERO_SHIFT: CadShift = { dx: 0, dy: 0 };

export function isZeroShift(s: CadShift) {
  return s.dx === 0 && s.dy === 0;
}

const M_PER_DEG_LAT = 110950;

function shiftRings(coords: unknown, dLng: number, dLat: number): unknown {
  if (Array.isArray(coords) && typeof coords[0] === "number") return [(coords[0] as number) + dLng, (coords[1] as number) + dLat, ...coords.slice(2)];
  return (coords as unknown[]).map(c => shiftRings(c, dLng, dLat));
}

function degShift(s: CadShift, lat: number) {
  return { dLng: s.dx / (M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180)), dLat: s.dy / M_PER_DEG_LAT };
}

function geomLat(g: GeoGeometry) {
  const [, s, , n] = geometriesBox([g]);
  return (s + n) / 2;
}

export function shiftGeometry(g: GeoGeometry, s: CadShift): GeoGeometry {
  const { dLng, dLat } = degShift(s, geomLat(g));
  return { type: g.type, coordinates: shiftRings(g.coordinates, dLng, dLat) as GeoGeometry["coordinates"] };
}

export function shiftParcels(list: ReviewParcel[], s: CadShift): ReviewParcel[] {
  if (isZeroShift(s)) return list;
  return list.map(p => {
    if (!p.geometry && !p.point) return p;
    const lat = p.point?.lat ?? (p.geometry ? geomLat(p.geometry) : 0);
    const { dLng, dLat } = degShift(s, lat);
    return {
      ...p,
      geometry: p.geometry ? shiftGeometry(p.geometry, s) : p.geometry,
      point: p.point ? { lat: p.point.lat + dLat, lng: p.point.lng + dLng } : p.point,
    };
  });
}

export function shiftNeighbors(list: NeighborParcel[], s: CadShift): NeighborParcel[] {
  if (isZeroShift(s)) return list;
  return list.map(n => ({ ...n, geometry: shiftGeometry(n.geometry, s) }));
}

/** "동쪽 53m · 남쪽 16m" */
export function describeShift(s: CadShift) {
  const parts: string[] = [];
  if (s.dx) parts.push(`${s.dx > 0 ? "동" : "서"}쪽 ${Math.abs(s.dx)}m`);
  if (s.dy) parts.push(`${s.dy > 0 ? "북" : "남"}쪽 ${Math.abs(s.dy)}m`);
  return parts.join(" · ") || "이동 없음";
}

export interface ShiftEstimate {
  /** 믿을 만한 결과일 때만 값, 아니면 null (지적이 이미 맞거나 판단 자료 부족) */
  shift: CadShift | null;
  /** 가장 잘 맞는 이동량 (참고) */
  best: CadShift;
  /** 도로선 표본 중 도로 필지 안에 든 비율 — 보정 전 / 보정 후 */
  before: number;
  after: number;
  samples: number;
  reason?: string;
}

const Z = 17; // 약 1m 격자
const SEARCH_M = 100; // ±100m 탐색

/** 도로 필지(지목 '도') vs 수치지형도 도로선으로 지적 어긋남 추정 — 필지·도로 모두 보정 전(원래) 좌표 */
export function estimateCadastralShift(neighbors: NeighborParcel[], site: ReviewParcel[], roads: RoadLine[]): ShiftEstimate {
  const fail = (reason: string, samples = 0): ShiftEstimate => ({ shift: null, best: ZERO_SHIFT, before: 0, after: 0, samples, reason });
  const roadParcels = [
    ...neighbors.filter(n => /도$/.test(n.jibun)).map(n => n.geometry),
    ...site.filter(p => p.geometry && p.landChar?.jimok === "도로").map(p => p.geometry!),
  ];
  if (roadParcels.length < 3 || !roads.length) return fail("주변에 도로 자료가 부족합니다");

  // 도로 필지 격자 (탐색 범위만큼 여유)
  const [w, s, e, n] = geometriesBox(roadParcels);
  const lat = (s + n) / 2;
  const mpp = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** Z;
  const pad = Math.ceil(SEARCH_M / mpp) + 2;
  const [x0, y0] = lngLatToPx(Z, w, n);
  const [x1, y1] = lngLatToPx(Z, e, s);
  const frame: GridFrame = { z: Z, x0: Math.floor(x0) - pad, y0: Math.floor(y0) - pad, w: 0, h: 0 };
  frame.w = Math.ceil(x1) + pad - frame.x0;
  frame.h = Math.ceil(y1) + pad - frame.y0;
  if (frame.w * frame.h > 9_000_000) return fail("범위가 너무 넓습니다");
  const mask = polygonMask(frame, roadParcels);

  // 도로 중심선을 약 2m 간격 표본으로 (격자 안쪽만)
  const xs: number[] = [], ys: number[] = [];
  for (const r of roads)
    for (const line of r.lines)
      for (let i = 1; i < line.length; i++) {
        const [ax, ay] = lngLatToPx(Z, line[i - 1][0], line[i - 1][1]);
        const [bx, by] = lngLatToPx(Z, line[i][0], line[i][1]);
        const k = Math.max(1, Math.round((Math.hypot(bx - ax, by - ay) * mpp) / 2));
        for (let j = 0; j < k; j++) {
          const x = ax + ((bx - ax) * j) / k - frame.x0, y = ay + ((by - ay) * j) / k - frame.y0;
          if (x >= pad && y >= pad && x < frame.w - pad && y < frame.h - pad) {
            xs.push(x);
            ys.push(y);
          }
        }
      }
  const N = xs.length;
  if (N < 100) return fail("주변에 도로 자료가 부족합니다", N);

  // 필지를 (sx, sy)픽셀 옮겼을 때 도로선이 도로 필지 안에 드는 표본 수
  const score = (sx: number, sy: number) => {
    let c = 0;
    for (let i = 0; i < N; i++) {
      const x = Math.floor(xs[i] - sx), y = Math.floor(ys[i] - sy);
      if (x >= 0 && y >= 0 && x < frame.w && y < frame.h && mask[y * frame.w + x]) c++;
    }
    return c;
  };
  const R = Math.round(SEARCH_M / mpp);
  let best = { c: -1, sx: 0, sy: 0 };
  for (let sy = -R; sy <= R; sy += 2)
    for (let sx = -R; sx <= R; sx += 2) {
      const c = score(sx, sy);
      if (c > best.c) best = { c, sx, sy };
    }
  const coarse = best;
  for (let sy = coarse.sy - 2; sy <= coarse.sy + 2; sy++)
    for (let sx = coarse.sx - 2; sx <= coarse.sx + 2; sx++) {
      const c = score(sx, sy);
      if (c > best.c) best = { c, sx, sy };
    }
  const base = score(0, 0);
  const shift: CadShift = { dx: Math.round(best.sx * mpp), dy: Math.round(-best.sy * mpp) };
  const before = base / N, after = best.c / N;
  const dist = Math.hypot(shift.dx, shift.dy);
  // 믿을 조건: 겹침이 뚜렷하게 늘고(1.8배·표본의 15% 이상) 이동이 의미 있을 때(5m 이상)
  // 도로 필지가 없는 농로가 많은 곳(에프2 등)은 겹침이 낮아 자동 적용하지 않음
  const confident = after >= 0.15 && best.c >= base * 1.8 && best.c - base >= 60 && dist >= 5;
  return {
    shift: confident ? shift : null,
    best: shift,
    before,
    after,
    samples: N,
    reason: confident ? undefined : dist < 5 || best.c < base * 1.2 ? "지적도가 위성사진과 잘 맞습니다" : "뚜렷한 어긋남이 확인되지 않아 원래 위치로 둡니다",
  };
}

/** 추정용 도로선: 주변 필지 범위 전체 (자동 배치의 도로 제외용 fetchRoads보다 넓게) */
export async function fetchRoadsInBox(geoms: GeoGeometry[]): Promise<RoadLine[] | null> {
  if (!geoms.length) return [];
  const [w, s, e, n] = geometriesBox(geoms);
  const bbox = [w, s, Math.min(e, w + 0.059), Math.min(n, s + 0.049)].map(v => v.toFixed(5)).join(",");
  try {
    const d = await (await fetch(`/api/site-review/roads?bbox=${bbox}`)).json();
    return d?.ok ? (d.roads as RoadLine[]) : null;
  } catch {
    return null;
  }
}
