// 부지 음영 지도 — 대상 필지 전체를 격자로 나눠 칸마다 지평선을 따로 구하고 연간 음영 손실·동지 일조시간을 계산
// - 근거리(400m): 정밀 표고 격자에서 방위별로 직접 탐색 → 부지 안 높낮이·바로 옆 산림 그림자까지 반영
// - 원거리(400m~10km): 부지 중심의 지평선 표본을 공유 (먼 능선은 칸마다 차이가 거의 없음)
// - 수목: 주변 임야 필지에만 수목 높이를 더함 (조회 범위 밖은 임야 가정, 부지 안은 벌채 가정)

import { geometriesBox, gridBounds, hexRgb, loadDemGrid, polygonMask, rgbaToDataUrl, type LngLatBox } from "./demGrid";
import {
  AZ_STEP, analyzeDay, OBSERVER_H, sampleSurroundings, sunTable, weatherScales,
  type HorizonSamples, type ModuleSetup, type MonthlyWeather,
} from "./solar";
import { treeAtPx, type ForestMask } from "./forest";
import type { ReviewParcel } from "./types";

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const NEAR = 400;
const MAX_CELLS = 900;
const EARTH_R = 6371000;
const REFRACTION_K = 0.13;

export type ShadeMetric = "loss" | "winter";

export interface ShadeLayer {
  bounds: LngLatBox;
  w: number;
  h: number;
  /** 픽셀별 연간 음영 손실(0~1), 부지 밖 NaN */
  loss: Float32Array;
  /** 픽셀별 동지 일조시간(h), 부지 밖 NaN */
  winter: Float32Array;
  /** 연간 손실 중 직사광 가림 몫 (0~1) */
  beamPart: Float32Array;
  /** 연간 손실 중 하늘(산란광) 가림 몫 (0~1) */
  skyPart: Float32Array;
  /** 하늘 조망 계수 (0~1) */
  svf: Float32Array;
}

export interface ShadeProbe {
  loss: number;
  winter: number;
  beamPart: number;
  skyPart: number;
  svf: number;
}

/** 지도 위치의 칸 값 (부지 밖이면 null) */
export function shadeAt(map: ShadeMap, lng: number, lat: number): ShadeProbe | null {
  const merc = (la: number) => Math.log(Math.tan(Math.PI / 4 + (la * Math.PI) / 360));
  for (const l of map.layers) {
    const [w, s, e, n] = l.bounds;
    if (lng < w || lng > e || lat < s || lat > n) continue;
    const x = Math.floor(((lng - w) / (e - w)) * l.w);
    const y = Math.floor(((merc(n) - merc(lat)) / (merc(n) - merc(s))) * l.h);
    const i = Math.min(l.h - 1, y) * l.w + Math.min(l.w - 1, x);
    if (Number.isNaN(l.loss[i])) continue;
    return { loss: l.loss[i], winter: l.winter[i], beamPart: l.beamPart[i], skyPart: l.skyPart[i], svf: l.svf[i] };
  }
  return null;
}

export interface ShadeStats {
  mean: number;
  min: number;
  max: number;
  /** 양호(<3%)·보통(3~8%)·주의(≥8%) 면적 비율 */
  grade: [number, number, number];
  winterMean: number;
  winterMin: number;
  winterMax: number;
  /** 평균 손실 중 직사광 가림 / 하늘 가림 몫 */
  beamMean: number;
  skyMean: number;
}

export interface ShadeMap {
  layers: ShadeLayer[];
  stats: ShadeStats;
  /** 계산 칸 크기(m) */
  cellM: number;
  cells: number;
  precise: boolean;
}

export interface ShadeClass {
  from: number;
  to: number | null;
  color: string;
  label: string;
}

export const LOSS_CLASSES: ShadeClass[] = [
  { from: 0, to: 0.01, color: "#15803d", label: "1% 미만" },
  { from: 0.01, to: 0.03, color: "#65a30d", label: "1~3%" },
  { from: 0.03, to: 0.05, color: "#eab308", label: "3~5%" },
  { from: 0.05, to: 0.08, color: "#f97316", label: "5~8%" },
  { from: 0.08, to: 0.12, color: "#dc2626", label: "8~12%" },
  { from: 0.12, to: null, color: "#7f1d1d", label: "12% 이상" },
];

/** 동지 일조시간 — 많을수록 좋음 (색은 손실과 같은 방향: 녹 = 좋음) */
export const WINTER_CLASSES: ShadeClass[] = [
  { from: 8, to: null, color: "#15803d", label: "8시간 이상" },
  { from: 7, to: 8, color: "#65a30d", label: "7~8시간" },
  { from: 6, to: 7, color: "#eab308", label: "6~7시간" },
  { from: 4, to: 6, color: "#f97316", label: "4~6시간" },
  { from: 2, to: 4, color: "#dc2626", label: "2~4시간" },
  { from: 0, to: 2, color: "#7f1d1d", label: "2시간 미만" },
];

function classOf(classes: ShadeClass[], v: number) {
  return classes.find(c => v >= c.from && (c.to === null || v < c.to)) ?? classes[classes.length - 1];
}

export function shadeImage(layer: ShadeLayer, metric: ShadeMetric): string {
  const classes = (metric === "loss" ? LOSS_CLASSES : WINTER_CLASSES).map(c => ({ ...c, rgb: hexRgb(c.color) }));
  const src = metric === "loss" ? layer.loss : layer.winter;
  const rgba = new Uint8ClampedArray(layer.w * layer.h * 4);
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (Number.isNaN(v)) continue;
    const c = classOf(classes, v) as (typeof classes)[number];
    rgba.set([c.rgb[0], c.rgb[1], c.rgb[2], 255], i * 4);
  }
  return rgbaToDataUrl(layer.w, layer.h, rgba);
}

export interface ShadeOptions {
  parcels: ReviewParcel[];
  year: number;
  mod: ModuleSetup;
  treeH: number;
  weather: MonthlyWeather | null;
  /** 임야 위치 (없으면 대상 필지 밖 전체를 임야로 가정) */
  forest: ForestMask | null;
  onProgress?: (r: number) => void;
  signal?: AbortSignal;
}

const tick = () => new Promise(r => setTimeout(r, 0));

export async function computeShadeMap(o: ShadeOptions): Promise<ShadeMap> {
  const done = o.parcels.filter(p => p.status === "done" && p.geometry);
  const groups = new Map<number, ReviewParcel[]>();
  for (const p of done) groups.set(p.group, [...(groups.get(p.group) ?? []), p]);
  if (groups.size === 0) throw new Error("대상 필지 없음");

  const nAz = 360 / AZ_STEP;
  const dirs = Array.from({ length: nAz }, (_, i) => [Math.sin(i * AZ_STEP * RAD), Math.cos(i * AZ_STEP * RAD)]);
  const layers: ShadeLayer[] = [];
  const all: { loss: number; winter: number; beam: number; sky: number; w: number }[] = [];
  let precise = true, cellM = 0, cells = 0;
  const groupList = [...groups.values()];

  for (let gi = 0; gi < groupList.length; gi++) {
    const geoms = groupList[gi].map(p => p.geometry!);
    const box = geometriesBox(geoms);
    const grid = await loadDemGrid(box, NEAR);
    precise &&= grid.precise;
    const site = polygonMask(grid, geoms);
    const { w, h, data, res } = grid;
    // 칸별 수목 여부 (표고 격자와 같은 z15 픽셀 격자)
    const tree = new Uint8Array(w * h);
    if (o.treeH > 0)
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (site[i]) continue;
          tree[i] = !o.forest || o.forest.z !== grid.z ? 1 : treeAtPx(o.forest, grid.x0 + x, grid.y0 + y) ? 1 : 0;
        }

    // 원거리 지평선 표본 (부지 중심, 이미 받은 타일은 캐시 사용)
    const cLat = (box[1] + box[3]) / 2, cLng = (box[0] + box[2]) / 2;
    const far: HorizonSamples = await sampleSurroundings(cLat, cLng);
    const farStart = far.dists.findIndex(d => d > NEAR);
    const farTop = far.heights.map(row => {
      const out: { d: number; top: number }[] = [];
      for (let j = Math.max(0, farStart); j < far.dists.length; j++) {
        const d = far.dists[j], hh = row[j];
        if (!Number.isFinite(hh)) continue;
        out.push({ d, top: hh + (o.treeH > 0 ? o.treeH : 0) - ((d * d) / (2 * EARTH_R)) * (1 - REFRACTION_K) });
      }
      return out;
    });

    // 칸 크기: 부지 픽셀 수에 맞춰 최대 MAX_CELLS 칸
    let sitePx = 0;
    for (const v of site) sitePx += v;
    const k = Math.max(1, Math.ceil(Math.sqrt(sitePx / MAX_CELLS)));
    cellM = Math.max(cellM, k * res);

    // 근거리 탐색 거리 (픽셀 단위 → m)
    const steps: number[] = [];
    for (let r = res * 1.5; r <= NEAR; r += Math.max(res, r * 0.04)) steps.push(r);

    const table = sunTable(cLat, cLng, o.year, o.mod);
    const { kb, kd, kg } = weatherScales(table, o.weather);
    let skyFree = 0, gnd = 0, beamFree = 0;
    for (let m = 0; m < 12; m++) {
      skyFree += table.sky[m] * kd[m];
      gnd += table.gnd[m] * kg[m];
    }
    const beamW = new Float32Array(table.n);
    for (let i = 0; i < table.n; i++) {
      beamW[i] = table.beam[i] * kb[table.month[i]];
      beamFree += beamW[i];
    }
    const total = beamFree + skyFree + gnd;
    // 동지 태양 위치 (5분 간격)
    const winterDay = analyzeDay(cLat, cLng, [o.year, 12, 21], { angles: new Float32Array(nAz), svf: 1 }, 5);

    const lossPx = new Float32Array(w * h).fill(NaN);
    const winterPx = new Float32Array(w * h).fill(NaN);
    const beamPx = new Float32Array(w * h).fill(NaN);
    const skyPx = new Float32Array(w * h).fill(NaN);
    const svfPx = new Float32Array(w * h).fill(NaN);
    const angles = new Float32Array(nAz);
    const cw = Math.ceil(w / k), ch = Math.ceil(h / k);
    const todo: [number, number][] = [];
    for (let cy = 0; cy < ch; cy++)
      for (let cx = 0; cx < cw; cx++) {
        let any = false;
        for (let y = cy * k; y < Math.min(h, cy * k + k) && !any; y++)
          for (let x = cx * k; x < Math.min(w, cx * k + k); x++) if (site[y * w + x]) { any = true; break; }
        if (any) todo.push([cx, cy]);
      }

    for (let t = 0; t < todo.length; t++) {
      if (o.signal?.aborted) throw new DOMException("aborted", "AbortError");
      const [cx, cy] = todo[t];
      const px = Math.min(w - 1, cx * k + (k >> 1)), py = Math.min(h - 1, cy * k + (k >> 1));
      const z0 = data[py * w + px];
      if (!Number.isFinite(z0)) continue;
      const eye = z0 + OBSERVER_H;
      // 방위별 지평선
      let svf = 0;
      for (let a = 0; a < nAz; a++) {
        const [sx, sy] = dirs[a];
        let max = 0;
        for (const r of steps) {
          const x = Math.round(px + (sx * r) / res), y = Math.round(py - (sy * r) / res);
          if (x < 0 || y < 0 || x >= w || y >= h) break;
          const i = y * w + x;
          const zz = data[i];
          if (!Number.isFinite(zz)) continue;
          const top = zz + (tree[i] ? o.treeH : 0);
          const ang = Math.atan2(top - eye, r) * DEG;
          if (ang > max) max = ang;
        }
        for (const f of farTop[a]) {
          const ang = Math.atan2(f.top - eye, f.d) * DEG;
          if (ang > max) max = ang;
        }
        angles[a] = max;
        svf += Math.cos(max * RAD) ** 2;
      }
      svf /= nAz;
      const at = (az: number) => {
        const f = (((az % 360) + 360) % 360) / AZ_STEP;
        const i = Math.floor(f) % nAz;
        const u = f - Math.floor(f);
        return angles[i] * (1 - u) + angles[(i + 1) % nAz] * u;
      };
      let beamLit = 0;
      for (let i = 0; i < table.n; i++) if (table.alt[i] > at(table.az[i])) beamLit += beamW[i];
      const loss = total > 0 ? 1 - (beamLit + skyFree * svf + gnd) / total : 0;
      const beamPart = total > 0 ? (beamFree - beamLit) / total : 0;
      const skyPart = total > 0 ? (skyFree * (1 - svf)) / total : 0;
      let winter = 0;
      for (const s of winterDay.steps) if (s.alt > at(s.az)) winter += 5;
      winter /= 60;

      let weight = 0;
      for (let y = cy * k; y < Math.min(h, cy * k + k); y++)
        for (let x = cx * k; x < Math.min(w, cx * k + k); x++) {
          const i = y * w + x;
          if (!site[i]) continue;
          lossPx[i] = loss;
          winterPx[i] = winter;
          beamPx[i] = beamPart;
          skyPx[i] = skyPart;
          svfPx[i] = svf;
          weight++;
        }
      all.push({ loss, winter, beam: beamPart, sky: skyPart, w: weight });
      cells++;
      if (t % 12 === 0) {
        o.onProgress?.((gi + t / todo.length) / groupList.length);
        await tick();
      }
    }
    layers.push({ bounds: gridBounds(grid), w, h, loss: lossPx, winter: winterPx, beamPart: beamPx, skyPart: skyPx, svf: svfPx });
  }

  if (all.length === 0) throw new Error("계산 가능한 칸이 없습니다");
  const W = all.reduce((s, c) => s + c.w, 0);
  const grade: [number, number, number] = [0, 0, 0];
  for (const c of all) grade[c.loss < 0.03 ? 0 : c.loss < 0.08 ? 1 : 2] += c.w / W;
  const stats: ShadeStats = {
    mean: all.reduce((s, c) => s + c.loss * c.w, 0) / W,
    min: Math.min(...all.map(c => c.loss)),
    max: Math.max(...all.map(c => c.loss)),
    grade,
    winterMean: all.reduce((s, c) => s + c.winter * c.w, 0) / W,
    winterMin: Math.min(...all.map(c => c.winter)),
    winterMax: Math.max(...all.map(c => c.winter)),
    beamMean: all.reduce((s, c) => s + c.beam * c.w, 0) / W,
    skyMean: all.reduce((s, c) => s + c.sky * c.w, 0) / W,
  };
  o.onProgress?.(1);
  return { layers, stats, cellM, cells, precise };
}
