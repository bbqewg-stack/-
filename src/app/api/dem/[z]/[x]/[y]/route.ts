import type { NextRequest } from "next/server";

export const runtime = "edge";
export const preferredRegion = ["icn1"];

/**
 * GET /api/dem/{z}/{x}/{y}.png — 정밀 표고 타일 중계 (사내 NAS → Vercel CDN 캐시 → 브라우저)
 * 브라우저가 NAS 주소에 직접 접속하지 않으므로 CORS·사설망 접근 제한·DNS 차이와 무관하게 동작.
 * 원본: DEM_URL (없으면 NEXT_PUBLIC_DEM_URL), 예: https://tne-dem.xxxx.ts.net/dem
 */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/dem/[z]/[x]/[y]">) {
  const origin = (process.env.DEM_URL || process.env.NEXT_PUBLIC_DEM_URL || "").replace(/\/+$/, "");
  const { z, x, y } = await ctx.params;
  const nums = [z, x, y.replace(/\.png$/, "")];
  if (!origin || !nums.every(s => /^\d{1,7}$/.test(s))) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  try {
    const res = await fetch(`${origin}/${nums[0]}/${nums[1]}/${nums[2]}.png`, { signal: AbortSignal.timeout(8000) });
    if (res.status === 404) {
      // 자료 없는 지역: 짧게 캐시 (전국 자료 추가 후 갱신되도록)
      return new Response(null, { status: 404, headers: { "Cache-Control": "public, max-age=3600, s-maxage=86400" } });
    }
    if (!res.ok) throw new Error(String(res.status));
    return new Response(res.body, {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=2592000, s-maxage=31536000",
      },
    });
  } catch {
    // NAS 꺼짐·네트워크 오류 → 캐시하지 않음 (클라이언트는 30m 자료로 대체)
    return new Response(null, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
