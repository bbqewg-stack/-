import { NextRequest, NextResponse } from "next/server";

// VWorld는 해외 IP 차단 → 서울 엣지에서 실행
export const runtime = "edge";
export const preferredRegion = ["icn1"];

const REFERER = "https://nu-three-96.vercel.app";

async function vw(url: string) {
  const res = await fetch(url, { headers: { Referer: REFERER } });
  if (!res.ok) throw new Error(`VWorld HTTP ${res.status}`);
  return res.json();
}

/**
 * GET /api/site-review/parcel?address=대구 동구 도학동 323
 * 지번 1건 → 좌표/PNU, 필지 경계, 토지특성(최신년도), 토지이용계획(지역·지구)
 */
export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address")?.trim();
  if (!address) return NextResponse.json({ ok: false, error: "주소 없음" }, { status: 400 });

  const key = process.env.NEXT_PUBLIC_VWORLD_KEY;
  if (!key) return NextResponse.json({ ok: false, error: "VWorld 키 미설정" }, { status: 500 });

  try {
    // 1) 지번 → PNU, 좌표
    const geo = await vw(
      `https://api.vworld.kr/req/address?service=address&request=getcoord&type=PARCEL&format=json&crs=EPSG:4326&key=${key}&address=${encodeURIComponent(address)}`
    );
    const gr = geo?.response;
    if (gr?.status !== "OK") {
      const msg = gr?.status === "NOT_FOUND" ? "지번을 찾을 수 없음" : gr?.error?.text ?? "주소 변환 실패";
      return NextResponse.json({ ok: false, error: msg });
    }
    const pnu: string = gr.refined?.structure?.level4LC;
    const refined: string = gr.refined?.text ?? address;
    const point = { lng: Number(gr.result.point.x), lat: Number(gr.result.point.y) };

    // 2~4) 병렬 조회
    const [cad, chRes, luRes] = await Promise.all([
      vw(
        `https://api.vworld.kr/req/data?service=data&request=GetFeature&data=LP_PA_CBND_BUBUN&format=json&crs=EPSG:4326&geometry=true&attribute=true&size=1&key=${key}&attrFilter=pnu:=:${pnu}`
      ).catch(() => null),
      vw(`https://api.vworld.kr/ned/data/getLandCharacteristics?key=${key}&pnu=${pnu}&format=json&numOfRows=100`).catch(() => null),
      vw(`https://api.vworld.kr/ned/data/getLandUseAttr?key=${key}&pnu=${pnu}&format=json&numOfRows=100`).catch(() => null),
    ]);

    const feature = cad?.response?.result?.featureCollection?.features?.[0] ?? null;

    // 토지특성: 연도별 이력이 함께 오므로 최신 기준년도 1건 선택
    const chRows: Record<string, string>[] = chRes?.landCharacteristicss?.field ?? [];
    const latest = chRows.reduce<Record<string, string> | null>((best, r) => {
      if (!best) return r;
      return `${r.stdrYear}${r.stdrMt ?? ""}` > `${best.stdrYear}${best.stdrMt ?? ""}` ? r : best;
    }, null);
    const landChar = latest
      ? {
          year: latest.stdrYear,
          jimok: latest.lndcgrCodeNm ?? "",
          area: Number(latest.lndpclAr) || 0,
          zone1: latest.prposArea1Nm ?? "",
          zone2: latest.prposArea2Nm ?? "",
          price: Number(latest.pblntfPclnd) || 0,
          terrainHeight: latest.tpgrphHgCodeNm ?? "",
          terrainShape: latest.tpgrphFrmCodeNm ?? "",
          road: latest.roadSideCodeNm ?? "",
          landUse: latest.ladUseSittnNm ?? "",
        }
      : null;

    // 토지이용계획: 같은 지역·지구가 근거법령별로 중복될 수 있어 이름 기준 정리
    const luRows: Record<string, string>[] = luRes?.landUses?.field ?? [];
    const luMap = new Map<string, { name: string; code: string; relation: string }>();
    for (const r of luRows) {
      const name = r.prposAreaDstrcCodeNm;
      if (!name) continue;
      const prev = luMap.get(name);
      // 포함 > 저촉 > 접합 순으로 강한 관계 유지
      const rank = (x: string) => (x === "포함" ? 3 : x === "저촉" ? 2 : 1);
      if (!prev || rank(r.cnflcAtNm) > rank(prev.relation)) {
        luMap.set(name, { name, code: r.prposAreaDstrcCode, relation: r.cnflcAtNm ?? "" });
      }
    }

    return NextResponse.json({
      ok: true,
      pnu,
      refined,
      point,
      geometry: feature?.geometry ?? null,
      jibunLabel: feature?.properties?.jibun ?? null,
      landChar,
      landUses: [...luMap.values()],
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "조회 실패" });
  }
}
