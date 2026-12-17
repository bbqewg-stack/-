// 지형 표고 조회 (AWS Open Data Terrain Tiles, Terrarium 인코딩)
// 원자료 해상도 약 30m (SRTM 등) — 현장 판단 참고용. 키 불필요, CORS 허용.

const Z = 14;
const TILE = 256;
const cache = new Map<string, Promise<Float32Array>>();

async function loadTile(x: number, y: number): Promise<Float32Array> {
  const res = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${x}/${y}.png`);
  if (!res.ok) throw new Error(`terrain ${res.status}`);
  // 색 관리/알파 보정이 들어가면 표고 값이 왜곡되므로 원본 픽셀 그대로 디코딩
  const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const canvas = new OffscreenCanvas(TILE, TILE);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  const { data } = ctx.getImageData(0, 0, TILE, TILE);
  const out = new Float32Array(TILE * TILE);
  for (let i = 0; i < out.length; i++) {
    out[i] = data[i * 4] * 256 + data[i * 4 + 1] + data[i * 4 + 2] / 256 - 32768;
  }
  return out;
}

function tile(x: number, y: number) {
  const k = `${x}/${y}`;
  let p = cache.get(k);
  if (!p) {
    p = loadTile(x, y);
    p.catch(() => cache.delete(k));
    cache.set(k, p);
  }
  return p;
}

/** 표고(m), 쌍선형 보간 */
export async function getElevation(lat: number, lng: number): Promise<number> {
  const n = 2 ** Z;
  const fx = ((lng + 180) / 360) * n * TILE;
  const r = (lat * Math.PI) / 180;
  const fy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n * TILE;

  const x0 = Math.floor(fx - 0.5), y0 = Math.floor(fy - 0.5);
  const tx = fx - 0.5 - x0, ty = fy - 0.5 - y0;
  const sample = async (px: number, py: number) => {
    const t = await tile(Math.floor(px / TILE), Math.floor(py / TILE));
    return t[(((py % TILE) + TILE) % TILE) * TILE + (((px % TILE) + TILE) % TILE)];
  };
  const [a, b, c, d] = await Promise.all([sample(x0, y0), sample(x0 + 1, y0), sample(x0, y0 + 1), sample(x0 + 1, y0 + 1)]);
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

export const ELEVATION_NOTE = "표고: 위성 지형자료(약 30m 해상도) 기반 참고값";
