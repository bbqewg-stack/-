import { NextRequest, NextResponse } from "next/server";

export const runtime = "edge";
export const preferredRegion = ["icn1"];

const REFERER = "https://nu-three-96.vercel.app";

// 약칭 → 정식 시·도명 (후보 필터링용)
const SIDO_FULL: Record<string, string> = {
  서울: "서울특별시", 부산: "부산광역시", 대구: "대구광역시", 인천: "인천광역시", 광주: "광주광역시",
  대전: "대전광역시", 울산: "울산광역시", 세종: "세종특별자치시", 경기: "경기도", 강원: "강원특별자치도",
  충북: "충청북도", 충남: "충청남도", 전북: "전북특별자치도", 전남: "전라남도", 경북: "경상북도",
  경남: "경상남도", 제주: "제주특별자치도",
};

/**
 * GET /api/site-review/resolve?region=동구 용수동
 * 생략·약칭이 섞인 행정구역 → 정식 법정동 후보 목록
 * (VWorld 행정구역 검색은 읍·면·동까지만 지원 → 리는 결과 뒤에 그대로 붙임)
 */
export async function GET(req: NextRequest) {
  const region = req.nextUrl.searchParams.get("region")?.trim();
  const key = process.env.NEXT_PUBLIC_VWORLD_KEY;
  if (!region || !key) return NextResponse.json({ candidates: [] }, { status: 400 });

  const tokens = region.split(/\s+/);
  const ri = tokens.find(t => /리$/.test(t) && t.length >= 2) ?? "";
  const emd = [...tokens].reverse().find(t => /(읍|면|동|가)$/.test(t) && t.length >= 2);
  if (!emd) return NextResponse.json({ candidates: [], reason: "no-emd" });

  const sigungu = tokens.filter(t => /(시|군|구)$/.test(t) && !SIDO_FULL[t] && t !== emd);
  const query = [...sigungu, emd].join(" ");

  try {
    const url = `https://api.vworld.kr/req/search?service=search&request=search&version=2.0&type=district&category=L4&size=30&format=json&key=${key}&query=${encodeURIComponent(query)}`;
    const res = await fetch(url, { headers: { Referer: REFERER } });
    const data = await res.json();
    const items: { title: string; id: string }[] = data?.response?.result?.items ?? [];

    const sido = tokens.map(t => SIDO_FULL[t] ?? (Object.values(SIDO_FULL).includes(t) ? t : null)).find(Boolean);
    const candidates = items
      .filter(it => it.title.split(" ").pop() === emd) // 읍면동 이름 정확히 일치
      .filter(it => !sido || it.title.startsWith(sido))
      .filter(it => sigungu.every(s => it.title.includes(s)))
      .map(it => ({ title: ri ? `${it.title} ${ri}` : it.title, code: it.id }));

    return NextResponse.json({ candidates });
  } catch {
    return NextResponse.json({ candidates: [], reason: "error" });
  }
}
