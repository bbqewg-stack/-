import type { NextRequest } from "next/server";

export const runtime = "edge";
export const preferredRegion = ["icn1"];

const AWS = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium";
const PRECISE_Z = 15;

/**
 * GET /api/terrain/{z}/{x}/{y}.png — 3D 지형용 Terrarium 타일
 * z15: 사내 NAS 정밀 표고(등고선 기반) 우선, 없으면 AWS 30m
 * 그 외 줌: AWS Terrain Tiles
 */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/terrain/[z]/[x]/[y]">) {
  const { z, x, y } = await ctx.params;
  const nums = [z, x, y.replace(/\.png$/, "")];
  if (!nums.every(s => /^\d{1,7}$/.test(s)) || Number(z) > PRECISE_Z) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const path = `${nums[0]}/${nums[1]}/${nums[2]}.png`;
  const origin = (process.env.DEM_URL || process.env.NEXT_PUBLIC_DEM_URL || "").replace(/\/+$/, "");

  const pass = (res: Response, source: string) =>
    new Response(res.body, {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=2592000, s-maxage=31536000",
        "X-Terrain-Source": source,
      },
    });

  if (origin && Number(z) === PRECISE_Z) {
    try {
      const res = await fetch(`${origin}/${path}`, { signal: AbortSignal.timeout(8000) });
      if (res.ok) return pass(res, "ngii");
    } catch {
      // NAS 접속 불가 → AWS
    }
  }
  try {
    const res = await fetch(`${AWS}/${path}`, { signal: AbortSignal.timeout(10000) });
    if (res.ok) {
      const r = pass(res, "aws");
      // 정밀 자료 대신 받은 z15 타일은 짧게 캐시 (NAS 일시 장애·자료 추가 시 갱신되도록)
      if (origin && Number(z) === PRECISE_Z) r.headers.set("Cache-Control", "public, max-age=3600, s-maxage=3600");
      return r;
    }
  } catch {
    // ignore
  }
  return new Response(null, { status: 502, headers: { "Cache-Control": "no-store" } });
}
