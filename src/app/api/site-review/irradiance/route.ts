import { NextRequest, NextResponse } from "next/server";

// 월평균 일사량 기후값 — NASA POWER (위성 관측 기반, 인증키 불필요)
// 수평면 전일사(ALLSKY_SFC_SW_DWN)·산란일사(ALLSKY_SFC_SW_DIFF), kWh/m²·일
export const runtime = "edge";
export const preferredRegion = ["icn1"];

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

export async function GET(req: NextRequest) {
  const lat = Number(req.nextUrl.searchParams.get("lat"));
  const lng = Number(req.nextUrl.searchParams.get("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 32 || lat > 39.5 || lng < 124 || lng > 132) {
    return NextResponse.json({ ok: false, error: "좌표 범위 오류" }, { status: 400 });
  }
  // 자료 격자(약 1°)보다 충분히 촘촘하게 반올림 → 같은 지역은 캐시 공유
  const la = lat.toFixed(2), lo = lng.toFixed(2);
  const url =
    "https://power.larc.nasa.gov/api/temporal/climatology/point" +
    `?parameters=ALLSKY_SFC_SW_DWN,ALLSKY_SFC_SW_DIFF&community=RE&latitude=${la}&longitude=${lo}&format=JSON`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(20000), next: { revalidate: 60 * 60 * 24 * 30 } });
    if (!res.ok) throw new Error(`POWER ${res.status}`);
    const d = await res.json();
    const p = d?.properties?.parameter;
    const ghi = MONTHS.map(m => Number(p?.ALLSKY_SFC_SW_DWN?.[m]));
    const dhi = MONTHS.map(m => Number(p?.ALLSKY_SFC_SW_DIFF?.[m]));
    if (![...ghi, ...dhi].every(v => Number.isFinite(v) && v >= 0)) throw new Error("자료 없음");
    const range: string = d?.header?.range ?? "";
    const yrs = range.match(/(\d{4})\s*-\s*\w+\s*(\d{4})|(\d{4}).*?(\d{4})/);
    const period = yrs ? `${yrs[1] ?? yrs[3]}–${yrs[2] ?? yrs[4]}년 평균` : "장기 평균";
    return NextResponse.json(
      { ok: true, ghi, dhi, source: "NASA POWER 위성 관측", period },
      { headers: { "Cache-Control": "public, s-maxage=2592000, stale-while-revalidate=86400" } },
    );
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "조회 실패" }, { status: 502 });
  }
}
