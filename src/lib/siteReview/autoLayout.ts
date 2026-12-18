// 규칙 기반 모듈 자동 배치 (부지 검토)
//
// 규칙 (2026-12-18 사용자 확정)
//  1. 14장 블록 고정: 경사 방향 2장 × 좌우 7장 (모듈 세로 배치), 다 못 들어가는 자리는 비움
//  2. 지번 외곽 경계(여러 필지는 합친 외곽)에서 2m 안쪽선 — 블록이 이 선을 넘으면 안 됨
//  3. 모듈 경사 10°, 설계 태양 고도 23° 에서 앞줄 그림자가 뒷줄에 닿지 않는 간격
//  4. 앞뒤 간격(남측 끝 기준 피치)은 100mm 단위로 올림, 블록 좌우 간격 100mm
//  5. 정남향, 줄마다 땅 모양에 맞춰 좌우 위치 조정
//  6. 원지형의 남북 역경사(북쪽으로 내려가는 경사) 10° 이상인 곳은 배치 제외
//
// 지형 처리 (토목 가정)
//  - flat   : 평지 가정 (경사 보정 없음)
//  - plane  : 구역마다 절토=성토가 되는 계획 평면(최소제곱)으로 정지한다고 가정 → 구역별 피치 1개
//  - terrain: 원지형 그대로 — 줄마다 뒤쪽 지형 경사로 피치 계산
//  역경사 β 에서 필요한 그림자 간격 g = h / (tanα − tanβ)  (h: 블록 앞뒤 높이차, α: 태양 고도)

import buffer from "@turf/buffer";
import union from "@turf/union";
import { featureCollection, feature } from "@turf/helpers";
import type { Feature, MultiPolygon, Polygon } from "geojson";
import { geometriesBox, gridBounds, lngLatToPx, loadDemGrid, polygonMask, rgbaToDataUrl, type DemGrid } from "./demGrid";
import type { GeoGeometry, MapOverlay, ReviewParcel } from "./types";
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
  { label: "트리나 720W", watt: 720, width: 1303, length: 2384 },
  { label: "트리나·큐셀 730W", watt: 730, width: 1303, length: 2384 },
  { label: "LONGI·JINKO 660W", watt: 660, width: 1134, length: 2382 },
  { label: "한화큐셀 640W", watt: 640, width: 1134, length: 2382 },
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
};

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
  /** 계획면 남북 경사(°, 역경사 +) — plane 모드 */
  planeNs?: number;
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
  /** 역경사 제외 표시 이미지 */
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
  for (let y = n; y < h - n; y++)
    for (let x = n; x < w - n; x++) {
      let zs = 0, zn = 0, k = 0;
      for (let dx = -n; dx <= n; dx++) {
        zs += data[(y + n) * w + x + dx]; // 픽셀 y 가 클수록 남쪽
        zn += data[(y - n) * w + x + dx];
        k++;
      }
      const b = Math.atan((zs - zn) / k / (2 * n * res)) * DEG;
      if (Number.isFinite(b)) beta[y * w + x] = b;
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
  return { grid, beta, index, center };
}

/** 최소제곱 평면 z = a + b·x + c·y (3×3 정규방정식) */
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

export async function runAutoLayout(parcels: ReviewParcel[], o: LayoutOptions): Promise<LayoutResult> {
  const warnings: string[] = [];
  const empty = (msg: string): LayoutResult => ({
    options: o, blocks: [], zones: [], modules: 0, kw: 0, insetArea: null, reverseArea: 0, overlay: null, precise: false, demRes: 0, warnings: [msg],
  });

  // 1) 외곽 경계 → 안쪽선
  const polys = parcels
    .filter(p => p.status === "done" && p.geometry)
    .map(p => feature(p.geometry as Polygon | MultiPolygon));
  if (!polys.length) return empty("조회된 필지가 없습니다");
  let outline: Feature<Polygon | MultiPolygon> | null;
  try {
    outline = polys.length === 1 ? polys[0] : (union(featureCollection(polys)) as Feature<Polygon | MultiPolygon> | null);
  } catch {
    outline = null;
  }
  if (!outline) return empty("필지 경계를 합치지 못했습니다");
  const insetArea = (o.inset > 0 ? buffer(outline, -o.inset, { units: "meters", steps: 8 }) : outline) as Feature<Polygon | MultiPolygon> | undefined;
  if (!insetArea || !insetArea.geometry) return empty(`경계에서 ${o.inset}m 안쪽에 남는 면적이 없습니다`);

  const box = geometriesBox([insetArea.geometry as GeoGeometry]);
  const lng0 = (box[0] + box[2]) / 2, lat0 = (box[1] + box[3]) / 2;
  const frame = localFrame(lng0, lat0);

  // 2) 표고
  const needDem = o.terrain !== "flat" || o.reverseLimit < 90;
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
  const blocked = (x: number, y: number) => {
    const b = betaAt(x, y);
    return Number.isFinite(b) && b >= o.reverseLimit;
  };

  const { W, d } = blockGeometry(o);
  const gx = o.blockGap / 1000;
  const blocks: LayoutBlock[] = [];
  const zones: LayoutZone[] = [];

  // 역경사 제외 면적·이미지 (안쪽선 안)
  let reverseArea = 0;
  let overlay: MapOverlay | null = null;
  const insetMask = terrain ? polygonMask(terrain.grid, [insetArea.geometry as GeoGeometry]) : null;
  if (terrain && insetMask) {
    const { w, h, res } = terrain.grid;
    const rgba = new Uint8ClampedArray(w * h * 4);
    let any = false;
    for (let i = 0; i < w * h; i++) {
      const b = terrain.beta[i];
      if (!insetMask[i] || !(b >= o.reverseLimit)) continue;
      reverseArea += res * res;
      rgba[i * 4] = 168; rgba[i * 4 + 1] = 85; rgba[i * 4 + 2] = 247; rgba[i * 4 + 3] = 150;
      any = true;
    }
    if (any) overlay = { id: "layout-reverse", url: rgbaToDataUrl(w, h, rgba), bounds: gridBounds(terrain.grid), opacity: 0.85 };
  }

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
        const b = terrain.beta[i];
        if (!Number.isFinite(z) || b >= o.reverseLimit) continue; // 제외 구역은 정지하지 않음
        const [x, y] = frame.xyToUv(...terrain.center(i));
        pts.push({ x, y, z });
      }
      const pl = fitPlane(pts);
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
      return pitchFor(o, Math.min(worst, o.reverseLimit))[1];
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

  if (mode === "plane" && zones.some(z => (z.planeNs ?? 0) >= o.reverseLimit)) {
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
