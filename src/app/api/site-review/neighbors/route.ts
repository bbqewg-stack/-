import { NextRequest, NextResponse } from "next/server";

export const runtime = "edge";
export const preferredRegion = ["icn1"];

const REFERER = "https://nu-three-96.vercel.app";
const PAGE_SIZE = 1000;
const MAX_PAGES = 6;

/**
 * GET /api/site-review/neighbors?bbox=minLng,minLat,maxLng,maxLat
 * 범위 내 연속지적 필지 경계 (주변 필지 표시·DXF용)
 */
export async function GET(req: NextRequest) {
  const bbox = req.nextUrl.searchParams.get("bbox");
  const key = process.env.NEXT_PUBLIC_VWORLD_KEY;
  if (!bbox || !key) return NextResponse.json({ ok: false, features: [] }, { status: 400 });

  const parts = bbox.split(",").map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isFinite(n))) {
    return NextResponse.json({ ok: false, features: [] }, { status: 400 });
  }
  const [minx, miny, maxx, maxy] = parts;
  // 과도한 범위 요청 방지 (약 5km)
  if (maxx - minx > 0.06 || maxy - miny > 0.05) {
    return NextResponse.json({ ok: false, error: "범위가 너무 넓습니다", features: [] });
  }

  const features: { pnu: string; jibun: string; geometry: unknown }[] = [];
  let truncated = false;
  try {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const url = `https://api.vworld.kr/req/data?service=data&request=GetFeature&data=LP_PA_CBND_BUBUN&format=json&crs=EPSG:4326&geometry=true&attribute=true&size=${PAGE_SIZE}&page=${page}&key=${key}&geomFilter=BOX(${minx},${miny},${maxx},${maxy})`;
      const res = await fetch(url, { headers: { Referer: REFERER } });
      const data = await res.json();
      const r = data?.response;
      if (r?.status !== "OK") break;
      for (const f of r.result.featureCollection.features) {
        features.push({ pnu: f.properties.pnu, jibun: f.properties.jibun, geometry: f.geometry });
      }
      const totalPages = Number(r.page?.total ?? 1);
      if (page >= totalPages) break;
      if (page === MAX_PAGES) truncated = true;
    }
    return NextResponse.json({ ok: true, features, truncated });
  } catch {
    return NextResponse.json({ ok: false, features, truncated: true });
  }
}
