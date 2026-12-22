// 규칙 기반 모듈 자동 배치 (부지 검토)
//
// 규칙 (2026-12-18 사용자 확정)
//  1. 14장 블록 고정: 경사 방향 2장 × 좌우 7장 (모듈 세로 배치), 다 못 들어가는 자리는 비움
//  2. 지번 외곽 경계(여러 필지는 합친 외곽)에서 2m 안쪽선 — 블록이 이 선을 넘으면 안 됨
//  3. 모듈 경사 10°, 설계 태양 고도 23° 에서 앞줄 그림자가 뒷줄에 닿지 않는 간격
//  4. 앞뒤 간격(남측 끝 기준 피치)은 100mm 단위로 올림, 블록 좌우 간격 100mm
//  5. 정남향, 줄마다 땅 모양에 맞춰 좌우 위치 조정
//  6. 원지형의 남북 역경사(북쪽으로 내려가는 경사) 10° 이상인 곳은 배치 제외 (평지 가정에서는 적용 안 함)
//
// 배치 제외 조건 (켜고 끄기)
//  - 역경사 ≥ 기준°  : 계획면·원지형에서만 (평지 가정은 경사를 무시하므로)
//  - 급경사 ≥ 기준°  : 경사 크기(방향 무관) — 개발행위·산지전용 경사 기준 검토용, 모든 지형 처리에 적용
//  - 음영 손실 ≥ 기준% : 일조 분석의 부지 음영 지도(연간 손실)가 있을 때
//  - 지목 도로·구거·하천·제방·유지 필지, 사용자가 고른 필지
//  - 실제 도로: 수치지형도 도로중심선(지목과 무관한 농로·소로·임도) 폭/2 + 여유 만큼 빼고 배치
//
// 지형 처리 (토목 가정)
//  - flat   : 평지 가정 (경사 보정 없음)
//  - plane  : 구역마다 절토=성토가 되는 계획 평면(최소제곱)으로 정지한다고 가정 → 구역별 피치 1개
//  - terrain: 원지형 그대로 — 줄마다 뒤쪽 지형 경사로 피치 계산
//  역경사 β 에서 필요한 그림자 간격 g = h / (tanα − tanβ)  (h: 블록 앞뒤 높이차, α: 태양 고도)

import buffer from "@turf/buffer";
import union from "@turf/union";
import difference from "@turf/difference";
import { featureCollection, feature } from "@turf/helpers";
import type { Feature, MultiPolygon, Polygon } from "geojson";
import { geometriesBox, gridBounds, lngLatToPx, loadDemGrid, polygonMask, rgbaToDataUrl, type DemGrid } from "./demGrid";
import type { GeoGeometry, MapOverlay, ReviewParcel, RoadLine } from "./types";
import { shadeAt, type ShadeMap } from "./shadeMap";
import { toTm, zoneForLon } from "./tm";

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

export type TerrainMode = "flat" | "plane" | "terrain";

export const TERRAIN_MODE_LABEL: Record<TerrainMode, string> = {
  flat: "평지 가정",
  plane: "토목 계획면",
  terrain: "원지형 그대로",
};

export interface ModulePreset {
  label: string;
  watt: number;
  /** 짧은 변(mm) — 좌우 방향 */
  width: number;
  /** 긴 변(mm) — 경사 방향 */
  length: number;
}

export const LAYOUT_MODULES: ModulePreset[] = [
  // 첫 항목이 기본값
  { label: "트리나·큐셀 730W", watt: 730, width: 1303, length: 2384 },
  { label: "LONGI·JINKO 660W", watt: 660, width: 1134, length: 2382 },
  // 650W 크기는 기존 640W(1134×2382)와 같다고 가정 — 실제 규격이 다르면 수정
  { label: "한화큐셀 650W", watt: 650, width: 1134, length: 2382 },
];

export interface LayoutOptions {
  module: ModulePreset;
  /** 블록 좌우 모듈 수 */
  cols: number;
  /** 블록 경사 방향 모듈 수 */
  rows: number;
  /** 블록 안 모듈 사이 간격(mm) */
  innerGap: number;
  /** 블록 좌우 간격(mm) */
  blockGap: number;
  /** 모듈 경사(°) */
  tilt: number;
  /** 설계 태양 고도(°) */
  sunAlt: number;
  /** 경계 안쪽 이격(m) */
  inset: number;
  /** 피치 올림 단위(mm) */
  pitchStep: number;
  /** 배치 제외 역경사(°) */
  reverseLimit: number;
  terrain: TerrainMode;
  /** 역경사 제외 (계획면·원지형에서만 적용) */
  reverseOn: boolean;
  /** 급경사(경사 크기) 제외 */
  steepOn: boolean;
  steepLimit: number;
  /** 음영 손실 제외 (%) — 부지 음영 지도가 있어야 적용 */
  shadeOn: boolean;
  shadeLimit: number;
  /** 지목 도로·구거·하천·제방·유지 필지 제외 */
  waterOn: boolean;
  /** 배치에서 뺄 필지 (parcelKey) */
  excluded: string[];
  /** 실제 도로(수치지형도 도로선) 제외, 도로 가장자리에서 띄울 여유(m) */
  roadOn: boolean;
  roadMargin: number;
  /** 비포장 길은 도로로 보지 않음 — 논두렁 길·흙 농로는 공사 때 없어지고,
   *  필지 경계를 따라 나 있어 경계마다 띠 모양으로 배치가 빠지는 원인이 됨 */
  roadIgnoreUnpaved: boolean;
  /** 토목 계획면 남북 경사 직접 지정(°) — + 남향(북쪽이 높음), − 역경사. null = 절성토 균형으로 자동 계산 */
  planeSlope: number | null;
}

export const DEFAULT_LAYOUT_OPTIONS: LayoutOptions = {
  module: LAYOUT_MODULES[0],
  cols: 7,
  rows: 2,
  innerGap: 10,
  blockGap: 100,
  tilt: 10,
  sunAlt: 23,
  inset: 2,
  pitchStep: 100,
  reverseLimit: 10,
  terrain: "plane",
  reverseOn: true,
  steepOn: false,
  steepLimit: 15,
  shadeOn: false,
  shadeLimit: 8,
  waterOn: false,
  excluded: [],
  roadOn: true,
  roadMargin: 1,
  roadIgnoreUnpaved: true,
  planeSlope: null,
};

/** 수치지형도 도로중심선 포장재질 코드 중 비포장 (RDQ006 = 포장 — 도심·국도 전부, RDQ005 = 시골 좁은 길·산길에만 나옴, RDQ000 = 미분류는 도로로 봄) */
const UNPAVED = "RDQ005";

/** 붙은 필지 사이 틈을 메우는 폭(m) — 이보다 2배 좁은 틈은 한 덩어리로 봄 */
const GAP_CLOSE = 0.5;

/** 도로 폭 자료가 없을 때 가정 폭(m) */
const ROAD_DEFAULT_WIDTH = 3;

/** 예전에 저장된 조건(항목 일부 없음)도 현재 기본값으로 채워 쓴다 */
export function normalizeLayoutOptions(o: Partial<LayoutOptions> | null | undefined): LayoutOptions {
  return { ...DEFAULT_LAYOUT_OPTIONS, ...(o ?? {}), excluded: Array.isArray(o?.excluded) ? o.excluded : [] };
}

/** 켜진 제외 조건 요약 (도면 주석·목록 표시용) */
export function layoutExclusionText(o: LayoutOptions): string {
  const n = normalizeLayoutOptions(o);
  return [
    n.reverseOn && n.terrain !== "flat" ? `역경사 ${n.reverseLimit}° 이상` : "",
    n.steepOn ? `경사 ${n.steepLimit}° 이상` : "",
    n.shadeOn ? `음영 손실 ${n.shadeLimit}% 이상` : "",
    n.waterOn ? "도로·구거·하천 지목" : "",
    n.roadOn ? `실제 도로(${n.roadIgnoreUnpaved ? "포장도로만, " : ""}+${n.roadMargin}m)` : "",
    n.excluded.length ? `지정 필지 ${n.excluded.length}곳` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** 필지 식별 (저장·재조회 후에도 같은 값) */
export const parcelKey = (p: Pick<ReviewParcel, "region" | "jibun">) => `${p.region} ${p.jibun}`.trim();

/** 공공 수리·교통 지목 (배치 제외 옵션 대상) */
export const WATER_JIMOK = /도로|구거|하천|제방|유지|철도/;

export const EXCLUDE_COLORS = {
  reverse: "#a855f7",
  steep: "#ea580c",
  shade: "#475569",
  road: "#dc2626",
} as const;

/** 블록 치수 (m) */
export function blockGeometry(o: LayoutOptions) {
  const W = (o.cols * o.module.width + (o.cols - 1) * o.innerGap) / 1000;
  const L = (o.rows * o.module.length + (o.rows - 1) * o.innerGap) / 1000;
  const d = L * Math.cos(o.tilt * RAD);
  const h = L * Math.sin(o.tilt * RAD);
  return { W, L, d, h };
}

/** 역경사 β(°, 북쪽으로 내려가면 +)에서 필요한 피치 (m) — [계산값, 올림값] */
export function pitchFor(o: LayoutOptions, betaDeg: number): [number, number] {
  const { d, h } = blockGeometry(o);
  const denom = Math.tan(o.sunAlt * RAD) - Math.tan(betaDeg * RAD);
  const g = denom > 0.02 ? h / denom : h / 0.02;
  const raw = d + g;
  const step = o.pitchStep / 1000;
  return [raw, Math.ceil(raw / step - 1e-9) * step];
}

export interface LayoutBlock {
  /** [SW, SE, NE, NW] 경위도 */
  ring: [number, number][];
  zone: number;
  row: number;
}

export interface LayoutZone {
  index: number;
  /** 배치 가능 면적(2m 안쪽, ㎡) */
  area: number;
  blocks: number;
  /** 줄 수 */
  rows: number;
  /** 피치(mm): 계획면·평지는 1개, 원지형은 범위 */
  pitchMin: number;
  pitchMax: number;
  /** 계획면 남북 경사(°, 역경사 +) — plane 모드, 실제 적용한 값 */
  planeNs?: number;
  /** 절성토 균형으로 계산한 남북 경사(°, 역경사 +) — 직접 지정했을 때 비교용 */
  planeNsAuto?: number;
  /** 계획면 동서 경사(°) — 참고 */
  planeEw?: number;
  /** 절토·성토량(㎥), 최대 절토·성토 높이(m) — plane 모드 */
  cut?: number;
  fill?: number;
  maxCut?: number;
  maxFill?: number;
}

export interface LayoutResult {
  options: LayoutOptions;
  blocks: LayoutBlock[];
  zones: LayoutZone[];
  modules: number;
  kw: number;
  /** 2m 안쪽선 */
  insetArea: Feature<Polygon | MultiPolygon> | null;
  /** 역경사 제외 면적(㎡, 안쪽선 안) */
  reverseArea: number;
  /** 조건별 제외 면적(㎡, 안쪽선 안 — 겹치면 앞 조건에 셈)과 제외 필지 */
  excluded: { reverse: number; steep: number; shade: number; road: number; parcels: string[] };
  /** 제외 구역 표시 이미지 */
  overlay: MapOverlay | null;
  precise: boolean;
  demRes: number;
  warnings: string[];
}

// ── 지역 평면 좌표 (부지 중심 기준 m) ──
// 축은 TM 도면 좌표(도북)에 맞춘다: 도면에서 줄이 수평으로 나오도록.
// 진북과의 차이(자오선 수렴각)는 원점에서 1° 떨어진 곳에서 약 0.5° — 발전량 영향 없음.
function localFrame(lng0: number, lat0: number) {
  const p = lat0 * RAD;
  const KY = 111132.954 - 559.822 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p);
  const KX = 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p) + 0.118 * Math.cos(5 * p);
  const zone = zoneForLon(lng0);
  const [ax, ay] = toTm(lng0, lat0, zone);
  const [bx, by] = toTm(lng0, lat0 + 100 / KY, zone);
  const alpha = Math.atan2(bx - ax, by - ay); // 진북이 도면에서 기울어진 각
  const ca = Math.cos(alpha), sa = Math.sin(alpha);
  /** 진북 기준 (x,y) → 도북 기준 (u,v) */
  const xyToUv = (x: number, y: number): [number, number] => [x * ca + y * sa, -x * sa + y * ca];
  const uvToXy = (u: number, v: number): [number, number] => [u * ca - v * sa, u * sa + v * ca];
  return {
    convergence: alpha * DEG,
    xyToUv,
    uvToXy,
    to: (lng: number, lat: number): [number, number] => xyToUv((lng - lng0) * KX, (lat - lat0) * KY),
    from: (u: number, v: number): [number, number] => {
      const [x, y] = uvToXy(u, v);
      return [lng0 + x / KX, lat0 + y / KY];
    },
  };
}

type Ring = [number, number][];

/** 수평선 y 와 다각형(구멍 포함)이 겹치는 x 구간 (짝홀 규칙) */
function scanIntervals(rings: Ring[], y: number): [number, number][] {
  const xs: number[] = [];
  for (const r of rings)
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if ((yi > y) !== (yj > y)) xs.push(xi + ((y - yi) / (yj - yi)) * (xj - xi));
    }
  xs.sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (let k = 0; k + 1 < xs.length; k += 2) out.push([xs[k], xs[k + 1]]);
  return out;
}

function intersectIntervals(a: [number, number][], b: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    const lo = Math.max(a[i][0], b[j][0]), hi = Math.min(a[i][1], b[j][1]);
    if (hi > lo) out.push([lo, hi]);
    if (a[i][1] < b[j][1]) i++;
    else j++;
  }
  return out;
}

function subtractIntervals(a: [number, number][], cuts: [number, number][]): [number, number][] {
  let cur = a;
  for (const [c0, c1] of cuts) {
    const next: [number, number][] = [];
    for (const [s, e] of cur) {
      if (c1 <= s || c0 >= e) next.push([s, e]);
      else {
        if (c0 > s) next.push([s, c0]);
        if (c1 < e) next.push([c1, e]);
      }
    }
    cur = next;
  }
  return cur;
}

/** 블록 몸체가 통째로 들어가는 x 구간: 띠 [y0,y1] 안의 모든 수평선에서 다각형 내부 */
function stripIntervals(rings: Ring[], y0: number, y1: number): [number, number][] {
  const EPS = 1e-6;
  const ys = [y0 + EPS, y1 - EPS];
  for (const r of rings) for (const [, y] of r) if (y > y0 && y < y1) ys.push(y - EPS, y + EPS);
  let acc: [number, number][] | null = null;
  for (const y of ys) {
    const iv = scanIntervals(rings, y);
    acc = acc ? intersectIntervals(acc, iv) : iv;
    if (acc.length === 0) break;
  }
  return acc ?? [];
}

function polygonsOf(f: Feature<Polygon | MultiPolygon>): number[][][][] {
  return f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
}

function ringArea(r: Ring) {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return Math.abs(a / 2);
}

// ── 표고 격자 위 남북 경사(평활) ──
interface Terrain {
  grid: DemGrid;
  /** 픽셀별 역경사(°, 북쪽으로 내려가면 +), NaN = 자료 없음 */
  beta: Float32Array;
  /** 픽셀별 경사 크기(°, 방향 무관) */
  slope: Float32Array;
  /** 지역 좌표(m) → 픽셀 인덱스 (범위 밖 -1) */
  index: (x: number, y: number) => number;
  /** 픽셀 → 지역 좌표(m) */
  center: (i: number) => [number, number];
}

function buildTerrain(grid: DemGrid, lng0: number, lat0: number): Terrain {
  const { w, h, data, res } = grid;
  // 약 10m 창으로 평활 (작은 둔덕·자료 잡음 무시)
  const n = Math.max(1, Math.round(5 / res));
  const beta = new Float32Array(w * h).fill(NaN);
  const slope = new Float32Array(w * h).fill(NaN);
  for (let y = n; y < h - n; y++)
    for (let x = n; x < w - n; x++) {
      let zs = 0, zn = 0, ze = 0, zw = 0, k = 0;
      for (let t = -n; t <= n; t++) {
        zs += data[(y + n) * w + x + t]; // 픽셀 y 가 클수록 남쪽
        zn += data[(y - n) * w + x + t];
        ze += data[(y + t) * w + x + n];
        zw += data[(y + t) * w + x - n];
        k++;
      }
      const gns = (zs - zn) / k / (2 * n * res);
      const gew = (ze - zw) / k / (2 * n * res);
      const b = Math.atan(gns) * DEG;
      if (Number.isFinite(b)) beta[y * w + x] = b;
      const sl = Math.atan(Math.hypot(gns, gew)) * DEG;
      if (Number.isFinite(sl)) slope[y * w + x] = sl;
    }
  const [cx, cy] = lngLatToPx(grid.z, lng0, lat0);
  const index = (x: number, y: number) => {
    const px = Math.floor(cx + x / res - grid.x0), py = Math.floor(cy - y / res - grid.y0);
    return px < 0 || py < 0 || px >= w || py >= h ? -1 : py * w + px;
  };
  const center = (i: number): [number, number] => {
    const px = (i % w) + 0.5 + grid.x0, py = Math.floor(i / w) + 0.5 + grid.y0;
    return [(px - cx) * res, -(py - cy) * res];
  };
  return { grid, beta, slope, index, center };
}

/** 최소제곱 평면 z = a + b·x + c·y (3×3 정규방정식) */
/** 남북 기울기 c를 정해 두고 높이 a·동서 기울기 b만 맞춤 (경사 직접 지정용, 절토=성토 유지) */
function fitPlaneFixedC(pts: { x: number; y: number; z: number }[], c: number) {
  let n = 0, sx = 0, sz = 0, sxx = 0, sxz = 0;
  for (const p of pts) {
    const z = p.z - c * p.y;
    n++; sx += p.x; sz += z; sxx += p.x * p.x; sxz += p.x * z;
  }
  if (n < 2) return null;
  const mx = sx / n, mz = sz / n;
  const Cxx = sxx - n * mx * mx;
  const b = Math.abs(Cxx) < 1e-9 ? 0 : (sxz - n * mx * mz) / Cxx;
  return { a: mz - b * mx, b, c };
}

function fitPlane(pts: { x: number; y: number; z: number }[]) {
  let n = 0, sx = 0, sy = 0, sz = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0;
  for (const p of pts) {
    n++; sx += p.x; sy += p.y; sz += p.z;
    sxx += p.x * p.x; syy += p.y * p.y; sxy += p.x * p.y; sxz += p.x * p.z; syz += p.y * p.z;
  }
  if (n < 3) return null;
  // 중심화
  const mx = sx / n, my = sy / n, mz = sz / n;
  const Cxx = sxx - n * mx * mx, Cyy = syy - n * my * my, Cxy = sxy - n * mx * my;
  const Cxz = sxz - n * mx * mz, Cyz = syz - n * my * mz;
  const det = Cxx * Cyy - Cxy * Cxy;
  if (Math.abs(det) < 1e-9) return null;
  const b = (Cxz * Cyy - Cyz * Cxy) / det;
  const c = (Cyz * Cxx - Cxz * Cxy) / det;
  const a = mz - b * mx - c * my;
  return { a, b, c };
}

export interface LayoutContext {
  /** 일조 분석의 부지 음영 지도 (음영 제외용) */
  shade?: ShadeMap | null;
  /** 실제 도로선 (도로 제외용, 불러오지 못했으면 null) */
  roads?: RoadLine[] | null;
}

export async function runAutoLayout(parcels: ReviewParcel[], opts: LayoutOptions, ctx: LayoutContext = {}): Promise<LayoutResult> {
  const o = normalizeLayoutOptions(opts);
  const warnings: string[] = [];
  const excludedParcels: string[] = [];
  const empty = (msg: string): LayoutResult => ({
    options: o, blocks: [], zones: [], modules: 0, kw: 0, insetArea: null, reverseArea: 0,
    excluded: { reverse: 0, steep: 0, shade: 0, road: 0, parcels: excludedParcels }, overlay: null, precise: false, demRes: 0, warnings: [msg],
  });

  // 1) 외곽 경계(제외 필지 뺀 나머지) → 안쪽선
  const done = parcels.filter(p => p.status === "done" && p.geometry);
  const excludedSet = new Set(o.excluded);
  const used = done.filter(p => {
    const out = excludedSet.has(parcelKey(p)) || (o.waterOn && WATER_JIMOK.test(p.landChar?.jimok ?? ""));
    if (out) excludedParcels.push(parcelKey(p));
    return !out;
  });
  if (!done.length) return empty("조회된 필지가 없습니다");
  if (!used.length) return empty("배치할 필지가 없습니다 — 모든 필지가 제외되었습니다");
  const polys = used.map(p => feature(p.geometry as Polygon | MultiPolygon));
  let outline: Feature<Polygon | MultiPolygon> | null;
  try {
    // 붙은 필지끼리도 경계 좌표가 수 cm씩 어긋나 가느다란 틈(바깥과 이어진 금)이 남는 경우가 많음 —
    // 그대로 안쪽선을 만들면 그 금이 '이격 × 2' 폭의 띠로 벌어져 필지 경계마다 배치가 빠짐.
    // 그래서 필지마다 GAP_CLOSE만큼 키워 합친 뒤, 안쪽선을 그만큼 더 들여 바깥 경계는 원래대로 맞춤.
    outline = polys.length === 1
      ? polys[0]
      : (union(featureCollection(polys.map(f => (buffer(f, GAP_CLOSE, { units: "meters", steps: 4 }) as Feature<Polygon | MultiPolygon> | undefined) ?? f))) as Feature<Polygon | MultiPolygon> | null);
  } catch {
    outline = null;
  }
  if (!outline) return empty("필지 경계를 합치지 못했습니다");
  const insetBy = o.inset + (polys.length > 1 ? GAP_CLOSE : 0);
  let insetArea = (insetBy > 0 ? buffer(outline, -insetBy, { units: "meters", steps: 8 }) : outline) as Feature<Polygon | MultiPolygon> | null | undefined;
  if (!insetArea || !insetArea.geometry) return empty(`경계에서 ${o.inset}m 안쪽에 남는 면적이 없습니다`);

  const box = geometriesBox([insetArea.geometry as GeoGeometry]);
  const lng0 = (box[0] + box[2]) / 2, lat0 = (box[1] + box[3]) / 2;
  const frame = localFrame(lng0, lat0);
  const areaOf = (f: Feature<Polygon | MultiPolygon>) =>
    polygonsOf(f).reduce((sum, poly) => {
      const rs = poly.map(r => r.map(([lng, lat]) => frame.to(lng, lat)) as Ring);
      return sum + ringArea(rs[0]) - rs.slice(1).reduce((t, r) => t + ringArea(r), 0);
    }, 0);

  // 실제 도로: 도로선을 (폭/2 + 여유)만큼 넓혀 안쪽선에서 뺀다
  let roadArea = 0;
  if (o.roadOn) {
    if (!ctx.roads) warnings.push("도로 자료를 불러오지 못해 실제 도로 제외는 적용하지 않았습니다");
    else {
      const strips: Feature<Polygon | MultiPolygon>[] = [];
      for (const r of ctx.roads) {
        if (o.roadIgnoreUnpaved && r.pave === UNPAVED) continue;
        const half = (r.width > 0 ? r.width : ROAD_DEFAULT_WIDTH) / 2 + o.roadMargin;
        for (const line of r.lines) {
          if (line.length < 2) continue;
          const b = buffer(feature({ type: "LineString", coordinates: line }), half, { units: "meters", steps: 4 }) as Feature<Polygon | MultiPolygon> | undefined;
          if (b?.geometry) strips.push(b);
        }
      }
      if (strips.length) {
        try {
          const before = areaOf(insetArea);
          const roadsAll = strips.length === 1 ? strips[0] : (union(featureCollection(strips)) as Feature<Polygon | MultiPolygon> | null);
          const cut = roadsAll ? (difference(featureCollection([insetArea, roadsAll])) as Feature<Polygon | MultiPolygon> | null) : insetArea;
          if (!cut?.geometry) return empty("실제 도로를 빼고 나면 배치할 면적이 없습니다");
          insetArea = cut;
          roadArea = Math.max(0, before - areaOf(cut));
        } catch {
          warnings.push("도로 영역 계산에 실패해 실제 도로 제외는 적용하지 않았습니다");
        }
      }
    }
  }

  // 2) 표고 — 평지 가정은 역경사를 보지 않음
  const useReverse = o.reverseOn && o.terrain !== "flat";
  const shade = o.shadeOn ? (ctx.shade ?? null) : null;
  if (o.shadeOn && !shade) warnings.push("음영 지도가 없어 음영 제외는 적용하지 않았습니다 — 일조 분석에서 부지 음영 지도를 먼저 계산하세요");
  const needDem = o.terrain !== "flat" || useReverse || o.steepOn || !!shade;
  let terrain: Terrain | null = null;
  if (needDem) {
    try {
      const grid = await loadDemGrid(box, 30);
      terrain = buildTerrain(grid, lng0, lat0);
      if (!grid.precise) warnings.push("정밀 표고가 없어 30m 표고로 계산했습니다 — 경사 판단이 거칠 수 있습니다");
    } catch {
      warnings.push("표고를 불러오지 못해 평지로 계산했습니다");
    }
  }
  const mode: TerrainMode = terrain ? o.terrain : "flat";
  const betaAt = (u: number, v: number) => {
    if (!terrain) return NaN;
    const i = terrain.index(...frame.uvToXy(u, v));
    return i < 0 ? NaN : terrain.beta[i];
  };
  // 칸별 제외 사유: 0 없음, 1 역경사, 2 급경사, 3 음영 (앞 조건 우선)
  const shadeLossAtLngLat = (lng: number, lat: number) => (shade ? shadeAt(shade, lng, lat)?.loss ?? NaN : NaN);
  let reason: Uint8Array | null = null;
  if (terrain) {
    const t = terrain;
    reason = new Uint8Array(t.grid.w * t.grid.h);
    for (let i = 0; i < reason.length; i++) {
      if (useReverse && t.beta[i] >= o.reverseLimit) reason[i] = 1;
      else if (o.steepOn && t.slope[i] >= o.steepLimit) reason[i] = 2;
      else if (shade) {
        const [lng, lat] = frame.from(...frame.xyToUv(...t.center(i)));
        if (shadeLossAtLngLat(lng, lat) >= o.shadeLimit / 100) reason[i] = 3;
      }
    }
  }
  const blocked = (u: number, v: number) => {
    if (reason && terrain) {
      const i = terrain.index(...frame.uvToXy(u, v));
      return i >= 0 && reason[i] > 0;
    }
    return !!shade && shadeLossAtLngLat(...frame.from(u, v)) >= o.shadeLimit / 100;
  };

  const { W, d } = blockGeometry(o);
  const gx = o.blockGap / 1000;
  const blocks: LayoutBlock[] = [];
  const zones: LayoutZone[] = [];

  // 제외 구역 면적·이미지 (안쪽선 안)
  const areaBy = [0, 0, 0, 0];
  let overlay: MapOverlay | null = null;
  const insetMask = terrain ? polygonMask(terrain.grid, [insetArea.geometry as GeoGeometry]) : null;
  if (terrain && insetMask && reason) {
    const { w, h, res } = terrain.grid;
    const rgba = new Uint8ClampedArray(w * h * 4);
    const rgb = [null, EXCLUDE_COLORS.reverse, EXCLUDE_COLORS.steep, EXCLUDE_COLORS.shade].map(c =>
      c ? [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)] : null,
    );
    let any = false;
    for (let i = 0; i < w * h; i++) {
      const r = reason[i];
      if (!insetMask[i] || !r) continue;
      areaBy[r] += res * res;
      const [cr, cg, cb] = rgb[r]!;
      rgba[i * 4] = cr; rgba[i * 4 + 1] = cg; rgba[i * 4 + 2] = cb; rgba[i * 4 + 3] = 150;
      any = true;
    }
    if (any) overlay = { id: "layout-exclude", url: rgbaToDataUrl(w, h, rgba), bounds: gridBounds(terrain.grid), opacity: 0.85 };
  }
  const reverseArea = areaBy[1];

  // 3) 구역(안쪽선의 떨어진 덩어리)마다 배치
  const zonePolys = polygonsOf(insetArea);
  let zoneIndex = 0;
  for (const poly of zonePolys) {
    const rings: Ring[] = poly.map(r => r.map(([lng, lat]) => frame.to(lng, lat)));
    const area = ringArea(rings[0]) - rings.slice(1).reduce((s, r) => s + ringArea(r), 0);
    if (area < W * d) continue;
    const zi = zoneIndex++;
    const zone: LayoutZone = { index: zi, area, blocks: 0, rows: 0, pitchMin: 0, pitchMax: 0 };

    // 계획면 (절토=성토)
    let planeBeta = 0;
    if (mode === "plane" && terrain) {
      const mask = polygonMask(terrain.grid, [{ type: "Polygon", coordinates: poly } as GeoGeometry]);
      const pts: { x: number; y: number; z: number }[] = [];
      for (let i = 0; i < mask.length; i++) {
        if (!mask[i]) continue;
        const z = terrain.grid.data[i];
        if (!Number.isFinite(z) || (reason && reason[i])) continue; // 제외 구역은 정지하지 않음
        const [x, y] = frame.xyToUv(...terrain.center(i));
        pts.push({ x, y, z });
      }
      const auto = fitPlane(pts);
      // 직접 지정: 사용자 + = 남향(북쪽이 높음) → 북쪽(+y)으로 갈수록 높아짐 → c = tan(지정값)
      const pl = o.planeSlope !== null && Number.isFinite(o.planeSlope) ? fitPlaneFixedC(pts, Math.tan(o.planeSlope / DEG)) : auto;
      if (auto) zone.planeNsAuto = Math.atan(-auto.c) * DEG;
      if (pl) {
        planeBeta = Math.atan(-pl.c) * DEG;
        const cell = terrain.grid.res ** 2;
        let cut = 0, fill = 0, maxCut = 0, maxFill = 0;
        for (const p of pts) {
          const r = p.z - (pl.a + pl.b * p.x + pl.c * p.y);
          if (r > 0) { cut += r * cell; maxCut = Math.max(maxCut, r); }
          else { fill -= r * cell; maxFill = Math.max(maxFill, -r); }
        }
        Object.assign(zone, { planeNs: planeBeta, planeEw: Math.atan(pl.b) * DEG, cut, fill, maxCut, maxFill });
      }
    }

    let ymin = Infinity, ymax = -Infinity;
    for (const [, y] of rings[0]) { ymin = Math.min(ymin, y); ymax = Math.max(ymax, y); }

    const fixedPitch = pitchFor(o, mode === "plane" ? planeBeta : 0)[1];

    /** 한 줄 배치: 띠 안 가능 구간 − 역경사 구간 → 구간마다 최대 개수를 가운데 정렬 */
    const placeRow = (ys: number) => {
      let iv = stripIntervals(rings, ys, ys + d);
      if (!iv.length) return [] as number[];
      if (terrain) {
        const cuts: [number, number][] = [];
        for (const [s, e] of iv)
          for (let x = s; x <= e; x += 1) {
            if (blocked(x, ys) || blocked(x, ys + d / 2) || blocked(x, ys + d)) cuts.push([x - 0.5, x + 0.5]);
          }
        if (cuts.length) iv = subtractIntervals(iv, cuts);
      }
      const xs: number[] = [];
      for (const [s, e] of iv) {
        const len = e - s;
        const n = Math.floor((len + gx + 1e-9) / (W + gx));
        if (n <= 0) continue;
        const slack = len - (n * W + (n - 1) * gx);
        const x0 = s + slack / 2;
        for (let k = 0; k < n; k++) xs.push(x0 + k * (W + gx));
      }
      return xs;
    };

    /** 원지형: 이번 줄 뒤쪽(블록 사이 빈 공간) 지형의 최대 역경사로 다음 줄 피치 */
    const rowPitch = (ys: number, xs: number[]) => {
      if (mode !== "terrain") return fixedPitch;
      const [, flat] = pitchFor(o, 0);
      let worst = -90;
      for (const x of xs)
        for (const fx of [0.15, 0.5, 0.85]) {
          const b = betaAt(x + W * fx, ys + d + (flat - d) / 2);
          if (Number.isFinite(b)) worst = Math.max(worst, b);
        }
      if (worst === -90) worst = 0;
      return pitchFor(o, useReverse ? Math.min(worst, o.reverseLimit) : worst)[1];
    };

    // 남북 시작 위치를 0.5m 간격으로 바꿔 보며 가장 많이 들어가는 배치 선택
    let best: { rows: { ys: number; xs: number[]; pitch: number }[]; count: number } = { rows: [], count: -1 };
    const trials = Math.max(1, Math.ceil(fixedPitch / 0.5));
    for (let t = 0; t < trials; t++) {
      const rowsOut: { ys: number; xs: number[]; pitch: number }[] = [];
      let count = 0;
      let ys = ymin + t * 0.5;
      let guard = 0;
      while (ys + d <= ymax && guard++ < 2000) {
        const xs = placeRow(ys);
        const pitch = xs.length ? rowPitch(ys, xs) : 0;
        if (xs.length) {
          rowsOut.push({ ys, xs, pitch });
          count += xs.length;
          ys += pitch;
        } else {
          // 빈 줄: 앞줄 피치는 이미 확보된 위치이므로 0.5m씩 올려 다음 가능 위치 탐색
          ys += 0.5;
        }
      }
      if (count > best.count) best = { rows: rowsOut, count };
    }

    const pitches = best.rows.slice(0, -1).map(r => r.pitch);
    if (!pitches.length) pitches.push(fixedPitch);
    zone.pitchMin = Math.round(Math.min(...pitches) * 1000);
    zone.pitchMax = Math.round(Math.max(...pitches) * 1000);
    zone.rows = best.rows.length;
    zone.blocks = Math.max(0, best.count);
    best.rows.forEach((r, ri) => {
      for (const x of r.xs) {
        blocks.push({
          ring: [frame.from(x, r.ys), frame.from(x + W, r.ys), frame.from(x + W, r.ys + d), frame.from(x, r.ys + d)],
          zone: zi,
          row: ri,
        });
      }
    });
    zones.push(zone);
  }

  if (useReverse && mode === "plane" && zones.some(z => (z.planeNs ?? 0) >= o.reverseLimit)) {
    warnings.push("계획면 자체가 기준 이상 역경사인 구역이 있습니다 — 토목 계획 재검토 필요");
  }
  const modules = blocks.length * o.cols * o.rows;
  return {
    options: o,
    blocks,
    zones,
    modules,
    kw: (modules * o.module.watt) / 1000,
    insetArea,
    reverseArea,
    excluded: { reverse: areaBy[1], steep: areaBy[2], shade: areaBy[3], road: roadArea, parcels: excludedParcels },
    overlay,
    precise: terrain?.grid.precise ?? false,
    demRes: terrain?.grid.res ?? 0,
    warnings,
  };
}

/** 블록 안 모듈 칸 (평면 투영, 모듈 사이 간격 반영) */
export function layoutModules(b: LayoutBlock, o: LayoutOptions): [number, number][][] {
  const { W, L } = blockGeometry(o);
  const gap = o.innerGap / 1000;
  return blockModules(b, o.cols, o.rows, gap / W, gap / L);
}

/** 블록 안 모듈 칸 (지도·도면용): 블록 네 모서리를 이선형 보간 */
export function blockModules(b: LayoutBlock, cols: number, rows: number, gapRatioX = 0, gapRatioY = 0): [number, number][][] {
  const [sw, se, ne, nw] = b.ring;
  const at = (u: number, v: number): [number, number] => [
    sw[0] * (1 - u) * (1 - v) + se[0] * u * (1 - v) + ne[0] * u * v + nw[0] * (1 - u) * v,
    sw[1] * (1 - u) * (1 - v) + se[1] * u * (1 - v) + ne[1] * u * v + nw[1] * (1 - u) * v,
  ];
  const out: [number, number][][] = [];
  const cw = (1 - gapRatioX * (cols - 1)) / cols, rh = (1 - gapRatioY * (rows - 1)) / rows;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const u0 = c * (cw + gapRatioX), v0 = r * (rh + gapRatioY);
      out.push([at(u0, v0), at(u0 + cw, v0), at(u0 + cw, v0 + rh), at(u0, v0 + rh)]);
    }
  return out;
}
