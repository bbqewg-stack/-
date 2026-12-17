import { NextRequest, NextResponse } from "next/server";

export const runtime = "edge";
export const preferredRegion = ["icn1"];

const REFERER = "https://nu-three-96.vercel.app";
const PAGE_SIZE = 1000;
const MAX_PAGES = 3;
const MAX_PNU = 250; // 건축물대장 조회 필지 수 상한
const CONCURRENCY = 10;

interface BuildingUse {
  name: string;
  code: string;
}

/** 필지(PNU)의 건축물대장 주용도 목록 (VWorld NED 건물용도) */
async function buildingUses(pnu: string, key: string): Promise<BuildingUse[] | null> {
  try {
    const url = `https://api.vworld.kr/ned/data/getBuildingUse?pnu=${pnu}&format=json&numOfRows=50&pageNo=1&key=${key}`;
    const res = await fetch(url, { headers: { Referer: REFERER } });
    const data = await res.json();
    const field = data?.buildingUses?.field;
    if (!Array.isArray(field)) return [];
    const out = new Map<string, BuildingUse>();
    for (const f of field) {
      if (f.mainPrposCodeNm) out.set(f.mainPrposCode, { name: f.mainPrposCodeNm, code: f.mainPrposCode });
    }
    return [...out.values()];
  } catch {
    return null;
  }
}

/**
 * GET /api/site-review/buildings?bbox=minLng,minLat,maxLng,maxLat
 * 범위 내 건물 외곽(도로명주소 건물) + 해당 필지 건축물대장 주용도
 */
export async function GET(req: NextRequest) {
  const bbox = req.nextUrl.searchParams.get("bbox");
  const key = process.env.NEXT_PUBLIC_VWORLD_KEY;
  if (!bbox || !key) return NextResponse.json({ ok: false, buildings: [] }, { status: 400 });
  const parts = bbox.split(",").map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isFinite(n))) {
    return NextResponse.json({ ok: false, buildings: [] }, { status: 400 });
  }
  const [minx, miny, maxx, maxy] = parts;
  if (maxx - minx > 0.06 || maxy - miny > 0.05) {
    return NextResponse.json({ ok: false, error: "범위가 너무 넓습니다", buildings: [] });
  }

  const raw: { pnu: string; address: string; name: string; floors: number; geometry: unknown }[] = [];
  let truncated = false;
  try {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const url = `https://api.vworld.kr/req/data?service=data&request=GetFeature&data=LT_C_SPBD&format=json&crs=EPSG:4326&geometry=true&attribute=true&size=${PAGE_SIZE}&page=${page}&key=${key}&geomFilter=BOX(${minx},${miny},${maxx},${maxy})`;
      const data = await (await fetch(url, { headers: { Referer: REFERER } })).json();
      const r = data?.response;
      if (r?.status !== "OK") break;
      for (const f of r.result.featureCollection.features) {
        const p = f.properties;
        raw.push({
          // 건물관리번호 앞 19자리 = 필지 PNU
          pnu: String(p.bd_mgt_sn ?? "").slice(0, 19),
          address: [p.gu, p.rd_nm, p.buld_no].filter(Boolean).join(" "),
          name: p.buld_nm || p.buld_nm_dc || "",
          floors: Number(p.gro_flo_co) || 0,
          geometry: f.geometry,
        });
      }
      if (page >= Number(r.page?.total ?? 1)) break;
      if (page === MAX_PAGES) truncated = true;
    }
  } catch {
    return NextResponse.json({ ok: false, buildings: [] });
  }

  // 건축물대장 용도 (필지 단위, 병렬 조회)
  const pnus = [...new Set(raw.map(b => b.pnu).filter(p => p.length === 19))];
  if (pnus.length > MAX_PNU) truncated = true;
  const uses = new Map<string, BuildingUse[] | null>();
  const queue = pnus.slice(0, MAX_PNU);
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let p = queue.shift(); p; p = queue.shift()) uses.set(p, await buildingUses(p, key));
    }),
  );

  return NextResponse.json({
    ok: true,
    truncated,
    buildings: raw.map(b => ({ ...b, uses: uses.get(b.pnu) ?? null })),
  });
}
