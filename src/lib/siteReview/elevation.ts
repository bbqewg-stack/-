// 지형 표고 조회 (Terrarium 인코딩 타일)
// 1순위: 정밀 표고 — 국토지리정보원 연속수치지형도 등고선(1:5,000) 기반 z15 타일
//        사내 NAS 원본을 /api/dem 이 중계·캐시 (원본 주소는 서버 환경변수 DEM_URL/NEXT_PUBLIC_DEM_URL)
// 2순위: AWS Open Data Terrain Tiles z14 (약 30m, SRTM 등) — 정밀 자료가 없거나 서버에 접속되지 않을 때

export const TILE = 256;
const PRECISE_URL = "/api/dem";
export const PRECISE_Z = 15;
export const COARSE_Z = 14;

type Grid = Float32Array; // NaN = 자료 없음
const cache = new Map<string, Promise<Grid | null>>();

async function decode(res: Response): Promise<Grid> {
  // 색 관리/알파 보정이 들어가면 표고 값이 왜곡되므로 원본 픽셀 그대로 디코딩
  const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const canvas = new OffscreenCanvas(TILE, TILE);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  const { data } = ctx.getImageData(0, 0, TILE, TILE);
  const out = new Float32Array(TILE * TILE);
  for (let i = 0; i < out.length; i++) {
    out[i] = data[i * 4 + 3] === 0 ? NaN : data[i * 4] * 256 + data[i * 4 + 1] + data[i * 4 + 2] / 256 - 32768;
  }
  return out;
}

/** 표고 타일 1장 (256×256, NaN = 자료 없음). 정밀 자료가 없으면 null */
export function tile(precise: boolean, x: number, y: number, zoom?: number): Promise<Grid | null> {
  const z = precise ? PRECISE_Z : zoom ?? COARSE_Z;
  const k = `${precise ? "p" : "c"}/${z}/${x}/${y}`;
  let p = cache.get(k);
  if (!p) {
    const url = precise
      ? `${PRECISE_URL}/${z}/${x}/${y}.png`
      : `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
    p = fetch(url, { signal: AbortSignal.timeout(precise ? 10000 : 15000) })
      .then(res => {
        if (res.ok) return decode(res);
        if (precise) return null; // 정밀 자료 없는 지역 (404) → 30m 사용
        throw new Error(`terrain ${res.status}`);
      })
      .catch(err => {
        if (precise) return null; // 서버 꺼짐/네트워크 오류 → 30m 사용
        cache.delete(k);
        throw err;
      });
    cache.set(k, p);
  }
  return p;
}

async function bilinear(precise: boolean, lat: number, lng: number, zoom?: number): Promise<number> {
  const n = 2 ** (precise ? PRECISE_Z : zoom ?? COARSE_Z);
  const fx = ((lng + 180) / 360) * n * TILE;
  const r = (lat * Math.PI) / 180;
  const fy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n * TILE;
  const x0 = Math.floor(fx - 0.5), y0 = Math.floor(fy - 0.5);
  const tx = fx - 0.5 - x0, ty = fy - 0.5 - y0;
  const sample = async (px: number, py: number) => {
    const t = await tile(precise, Math.floor(px / TILE), Math.floor(py / TILE), zoom);
    return t ? t[(((py % TILE) + TILE) % TILE) * TILE + (((px % TILE) + TILE) % TILE)] : NaN;
  };
  const [a, b, c, d] = await Promise.all([sample(x0, y0), sample(x0 + 1, y0), sample(x0, y0 + 1), sample(x0 + 1, y0 + 1)]);
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

export interface Elevation {
  h: number;
  /** true = 등고선 기반 정밀 표고, false = 30m 위성 지형자료 */
  precise: boolean;
}

/** 표고(m), 쌍선형 보간. 정밀 자료 우선, 없으면 30m 자료. */
export async function getElevation(lat: number, lng: number): Promise<Elevation> {
  const ph = await bilinear(true, lat, lng);
  if (Number.isFinite(ph)) return { h: ph, precise: true };
  return { h: await bilinear(false, lat, lng), precise: false };
}

/** 원거리 지형용 저해상도 표고 (AWS z12, 약 120m) — 수 km 밖 능선 확인용 */
export async function getElevationFar(lat: number, lng: number): Promise<number> {
  return bilinear(false, lat, lng, 12);
}

export const ELEVATION_SOURCE = {
  precise: "국토지리정보원 1:5,000 등고선 기반 정밀 표고",
  coarse: "위성 지형자료(약 30m) 기반 참고값",
};
