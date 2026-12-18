// 부지 범위 표고 격자 — 경사도·부지 음영 지도 공용
// 표고 타일(웹 메르카토르 픽셀 격자)을 그대로 이어 붙여 쓰므로, 결과 이미지를 지도에 겹칠 때 왜곡이 없다.

import { COARSE_Z, PRECISE_Z, TILE, tile } from "./elevation";
import type { GeoGeometry } from "./types";

const RAD = Math.PI / 180;
const EARTH_CIRC = 40075016.686;

export interface DemGrid {
  z: number;
  precise: boolean;
  /** 격자 왼쪽 위 픽셀의 전역 픽셀 좌표 */
  x0: number;
  y0: number;
  w: number;
  h: number;
  /** 표고(m), NaN = 자료 없음 */
  data: Float32Array;
  /** 픽셀 한 칸의 지상 크기(m) — 격자 중심 위도 기준 */
  res: number;
}

export type LngLatBox = [number, number, number, number]; // [서, 남, 동, 북]

export function lngLatToPx(z: number, lng: number, lat: number): [number, number] {
  const n = 2 ** z * TILE;
  const r = lat * RAD;
  return [((lng + 180) / 360) * n, ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n];
}

export function pxToLngLat(z: number, x: number, y: number): [number, number] {
  const n = 2 ** z * TILE;
  const lng = (x / n) * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) / RAD;
  return [lng, lat];
}

/** 격자 전체의 지리 범위 (이미지 오버레이 모서리) */
export function gridBounds(g: DemGrid): LngLatBox {
  const [w, n] = pxToLngLat(g.z, g.x0, g.y0);
  const [e, s] = pxToLngLat(g.z, g.x0 + g.w, g.y0 + g.h);
  return [w, s, e, n];
}

export function geometriesBox(geoms: GeoGeometry[]): LngLatBox {
  const b: LngLatBox = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (a: unknown) => {
    if (Array.isArray(a) && typeof a[0] === "number") {
      const [x, y] = a as number[];
      b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y);
      b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y);
    } else if (Array.isArray(a)) a.forEach(walk);
  };
  geoms.forEach(g => walk(g.coordinates));
  return b;
}

async function assemble(precise: boolean, z: number, box: LngLatBox, marginM: number): Promise<DemGrid | null> {
  const lat = (box[1] + box[3]) / 2;
  const res = (EARTH_CIRC * Math.cos(lat * RAD)) / (2 ** z * TILE);
  const m = Math.ceil(marginM / res) + 2;
  const [ax, ay] = lngLatToPx(z, box[0], box[3]);
  const [bx, by] = lngLatToPx(z, box[2], box[1]);
  const x0 = Math.floor(ax) - m, y0 = Math.floor(ay) - m;
  const w = Math.ceil(bx) + m - x0, h = Math.ceil(by) + m - y0;
  if (w * h > 4_000_000) throw new Error("범위가 너무 넓습니다");
  const data = new Float32Array(w * h).fill(NaN);
  const tx0 = Math.floor(x0 / TILE), ty0 = Math.floor(y0 / TILE);
  const tx1 = Math.floor((x0 + w - 1) / TILE), ty1 = Math.floor((y0 + h - 1) / TILE);
  const jobs: Promise<void>[] = [];
  let missing = 0;
  for (let ty = ty0; ty <= ty1; ty++)
    for (let tx = tx0; tx <= tx1; tx++)
      jobs.push(
        tile(precise, tx, ty, z).then(t => {
          if (!t) return void missing++;
          for (let py = 0; py < TILE; py++) {
            const gy = ty * TILE + py - y0;
            if (gy < 0 || gy >= h) continue;
            for (let px = 0; px < TILE; px++) {
              const gx = tx * TILE + px - x0;
              if (gx < 0 || gx >= w) continue;
              data[gy * w + gx] = t[py * TILE + px];
            }
          }
        }),
      );
  await Promise.all(jobs);
  if (precise && missing > 0) return null;
  return { z, precise, x0, y0, w, h, data, res };
}

/**
 * 범위(+여유 거리) 표고 격자. 정밀 자료(약 4m)가 전부 있으면 정밀, 일부라도 없으면 30m 자료로 대체.
 */
export async function loadDemGrid(box: LngLatBox, marginM: number): Promise<DemGrid> {
  const p = await assemble(true, PRECISE_Z, box, marginM);
  if (p) {
    // 경계 밖 일부 픽셀만 빈 경우는 허용 — 범위 내 자료 비율이 낮으면 30m로 대체
    let nan = 0;
    for (const v of p.data) if (Number.isNaN(v)) nan++;
    if (nan / p.data.length < 0.05) return p;
  }
  const c = await assemble(false, COARSE_Z, box, marginM);
  return c!;
}

/** 다각형 내부 픽셀 마스크 (픽셀 중심 기준, 구멍 포함 MultiPolygon 지원) */
export type GridFrame = Pick<DemGrid, "z" | "x0" | "y0" | "w" | "h">;

export function polygonMask(g: GridFrame, geoms: GeoGeometry[], into?: Uint8Array, value = 1): Uint8Array {
  const mask = into ?? new Uint8Array(g.w * g.h);
  for (const geom of geoms) {
    const polys = (geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates) as number[][][][];
    for (const rings of polys) {
      // 링을 격자 픽셀 좌표로
      const pr = rings.map(r => r.map(([lng, lat]) => {
        const [x, y] = lngLatToPx(g.z, lng, lat);
        return [x - g.x0, y - g.y0];
      }));
      let minY = Infinity, maxY = -Infinity;
      for (const [, y] of pr[0]) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
      const yA = Math.max(0, Math.floor(minY)), yB = Math.min(g.h - 1, Math.ceil(maxY));
      for (let py = yA; py <= yB; py++) {
        const cy = py + 0.5;
        const xs: number[] = [];
        for (const ring of pr)
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i], [xj, yj] = ring[j];
            if ((yi > cy) !== (yj > cy)) xs.push(xi + ((cy - yi) / (yj - yi)) * (xj - xi));
          }
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const xa = Math.max(0, Math.ceil(xs[k] - 0.5)), xb = Math.min(g.w - 1, Math.floor(xs[k + 1] - 0.5));
          for (let px = xa; px <= xb; px++) mask[py * g.w + px] = value;
        }
      }
    }
  }
  return mask;
}

/** RGBA 픽셀 배열 → PNG data URL */
export function rgbaToDataUrl(w: number, h: number, rgba: Uint8ClampedArray): string {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d")!.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  return c.toDataURL("image/png");
}

export function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
