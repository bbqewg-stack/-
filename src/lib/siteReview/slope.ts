// 필지 경사도 분석 — 정밀 표고(약 4m 격자)에서 Horn 방식(3×3)으로 픽셀별 경사를 구해 필지별 평균·분포를 산출
// 산지전용 허가 기준(평균경사도)은 지자체 조례에 따라 15°~25°로 달라 기준값을 선택할 수 있게 한다.

import { geometriesBox, gridBounds, hexRgb, loadDemGrid, polygonMask, rgbaToDataUrl, type DemGrid, type LngLatBox } from "./demGrid";
import type { ReviewParcel } from "./types";

const DEG = 180 / Math.PI;

export const SLOPE_LIMITS = [15, 17, 20, 25];
export const DEFAULT_SLOPE_LIMIT = 15;

export interface SlopeStats {
  /** 분석 픽셀 수 */
  n: number;
  /** 평균 경사(°) */
  mean: number;
  /** 상위 5% 경사(°) — 국부적인 급경사 */
  p95: number;
  max: number;
  /** 오름차순 경사값 (기준 초과 비율 계산용) */
  sorted: Float32Array;
}

export interface SlopeLayer {
  bounds: LngLatBox;
  w: number;
  h: number;
  /** 픽셀별 경사(°), 대상 필지 밖은 NaN */
  slope: Float32Array;
}

export interface SlopeAnalysis {
  precise: boolean;
  /** 격자 크기(m) */
  res: number;
  layers: SlopeLayer[];
  parcels: Record<string, SlopeStats>;
  site: SlopeStats | null;
}

/** Horn(1981) 3×3 경사 — 자료 없는 이웃이 있으면 NaN */
function hornSlope(g: DemGrid): Float32Array {
  const { w, h, data, res } = g;
  const out = new Float32Array(w * h).fill(NaN);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const a = data[i - w - 1], b = data[i - w], c = data[i - w + 1];
      const d = data[i - 1], f = data[i + 1];
      const gg = data[i + w - 1], hh = data[i + w], ii = data[i + w + 1];
      const dzdx = (c + 2 * f + ii - (a + 2 * d + gg)) / (8 * res);
      const dzdy = (gg + 2 * hh + ii - (a + 2 * b + c)) / (8 * res);
      const s = Math.atan(Math.hypot(dzdx, dzdy)) * DEG;
      if (Number.isFinite(s)) out[i] = s;
    }
  }
  return out;
}

function statsOf(values: number[]): SlopeStats | null {
  if (values.length === 0) return null;
  const sorted = Float32Array.from(values).sort();
  let sum = 0;
  for (const v of sorted) sum += v;
  return {
    n: sorted.length,
    mean: sum / sorted.length,
    p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
    max: sorted[sorted.length - 1],
    sorted,
  };
}

/** 기준 경사를 넘는 면적 비율 (0~1) */
export function overShare(s: SlopeStats, limit: number) {
  let lo = 0, hi = s.sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (s.sorted[mid] <= limit) lo = mid + 1;
    else hi = mid;
  }
  return (s.sorted.length - lo) / s.sorted.length;
}

export async function analyzeSlope(parcels: ReviewParcel[]): Promise<SlopeAnalysis> {
  const done = parcels.filter(p => p.status === "done" && p.geometry);
  const groups = new Map<number, ReviewParcel[]>();
  for (const p of done) groups.set(p.group, [...(groups.get(p.group) ?? []), p]);

  const layers: SlopeLayer[] = [];
  const stats: Record<string, SlopeStats> = {};
  const siteValues: number[] = [];
  let precise = true, res = 0;
  for (const items of groups.values()) {
    const grid = await loadDemGrid(geometriesBox(items.map(p => p.geometry!)), 15);
    precise &&= grid.precise;
    res = Math.max(res, grid.res);
    const slope = hornSlope(grid);
    const site = new Uint8Array(grid.w * grid.h);
    for (const p of items) {
      const mask = polygonMask(grid, [p.geometry!]);
      const vals: number[] = [];
      for (let i = 0; i < mask.length; i++)
        if (mask[i]) {
          site[i] = 1;
          if (!Number.isNaN(slope[i])) vals.push(slope[i]);
        }
      const s = statsOf(vals);
      if (s) stats[p.id] = s;
    }
    const layer = new Float32Array(grid.w * grid.h).fill(NaN);
    for (let i = 0; i < site.length; i++)
      if (site[i] && !Number.isNaN(slope[i])) {
        layer[i] = slope[i];
        siteValues.push(slope[i]);
      }
    layers.push({ bounds: gridBounds(grid), w: grid.w, h: grid.h, slope: layer });
  }
  return { precise, res, layers, parcels: stats, site: statsOf(siteValues) };
}

// ── 색상 구간: 기준 경사 전후로 나눔 (기준 이하 = 녹~황, 초과 = 주황~적) ──

export interface SlopeClass {
  from: number;
  to: number | null;
  color: string;
  over: boolean;
}

export function slopeClasses(limit: number): SlopeClass[] {
  return [
    { from: 0, to: limit - 10, color: "#22c55e", over: false },
    { from: limit - 10, to: limit - 5, color: "#a3e635", over: false },
    { from: limit - 5, to: limit, color: "#facc15", over: false },
    { from: limit, to: limit + 10, color: "#f97316", over: true },
    { from: limit + 10, to: null, color: "#b91c1c", over: true },
  ];
}

export function slopeColor(classes: SlopeClass[], v: number) {
  for (const c of classes) if (c.to === null || v <= c.to) return c.color;
  return classes[classes.length - 1].color;
}

export function slopeImage(layer: SlopeLayer, limit: number): string {
  const classes = slopeClasses(limit).map(c => ({ ...c, rgb: hexRgb(c.color) }));
  const rgba = new Uint8ClampedArray(layer.w * layer.h * 4);
  for (let i = 0; i < layer.slope.length; i++) {
    const v = layer.slope[i];
    if (Number.isNaN(v)) continue;
    const c = classes.find(k => k.to === null || v <= k.to)!;
    rgba[i * 4] = c.rgb[0];
    rgba[i * 4 + 1] = c.rgb[1];
    rgba[i * 4 + 2] = c.rgb[2];
    rgba[i * 4 + 3] = 255;
  }
  return rgbaToDataUrl(layer.w, layer.h, rgba);
}
