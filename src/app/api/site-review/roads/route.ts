import { NextRequest, NextResponse } from "next/server";
import type { RoadLine } from "@/lib/siteReview/types";

export const runtime = "edge";
export const preferredRegion = ["icn1"];

const REFERER = "https://nu-three-96.vercel.app";
const PAGE_SIZE = 1000;
const MAX_PAGES = 3;

/**
 * GET /api/site-review/roads?bbox=minLng,minLat,maxLng,maxLat
 */
export async function GET(req: NextRequest) {
  const bbox = req.nextUrl.searchParams.get("bbox");
  const key = process.env.NEXT_PUBLIC_VWORLD_KEY;
  if (!bbox || !key) return NextResponse.json({ ok: false, roads: [] }, { status: 400 });
  const parts = bbox.split(",").map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isFinite(n))) return NextResponse.json({ ok: false, roads: [] }, { status: 400 });
  const [minx, miny, maxx, maxy] = parts;
  if (maxx - minx > 0.06 || maxy - miny > 0.05) return NextResponse.json({ ok: false, error: "범위가 너무 넓습니다", roads: [] });

  const roads: RoadLine[] = [];
  let truncated = false;
  try {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const url = `https://api.vworld.kr/req/data?service=data&request=GetFeature&data=LT_L_N3A0020000&format=json&crs=EPSG:4326&geometry=true&attribute=true&size=${PAGE_SIZE}&page=${page}&key=${key}&geomFilter=BOX(${minx},${miny},${maxx},${maxy})`;
      const data = await (await fetch(url, { headers: { Referer: REFERER } })).json();
      const r = data?.response;
      if (r?.status === "NOT_FOUND") break;
      if (r?.status !== "OK") {
        if (page === 1) return NextResponse.json({ ok: false, error: "도로 자료 조회 실패", roads: [] });
        break;
      }
      for (const f of r.result.featureCollection.features) {
        const g = f.geometry;
        const lines: [number, number][][] =
          g?.type === "LineString" ? [g.coordinates] : g?.type === "MultiLineString" ? g.coordinates : [];
        if (!lines.length) continue;
        const p = f.properties ?? {};
        const width = Number(p.rvwd);
        roads.push({
          lines,
          width: Number.isFinite(width) && width > 0 ? width : 0,
          name: String(p.name || p.rdnm || ""),
          kind: String(p.rddv ?? ""),
          pave: String(p.pvqt ?? ""),
        });
      }
      const total = Number(r.record?.total ?? 0);
      if (page * PAGE_SIZE >= total) break;
      if (page === MAX_PAGES) truncated = true;
    }
  } catch {
    return NextResponse.json({ ok: false, error: "도로 자료 조회 실패", roads: [] });
  }
  return NextResponse.json({ ok: true, roads, truncated });
}
