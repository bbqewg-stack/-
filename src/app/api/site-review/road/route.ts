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
 * GET /api/site-review/road?address=충청남도 아산시 탕정면 탕정로 212
 * 도로명 주소 → 건물 위치 → 그 위치의 필지 지번 주소
 * (건물이 여러 필지에 걸쳐 있어도 건물 위치가 있는 필지 1건만 돌려줌)
 */
export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address")?.trim();
  const key = process.env.NEXT_PUBLIC_VWORLD_KEY;
  if (!address) return NextResponse.json({ ok: false, error: "주소 없음" }, { status: 400 });
  if (!key) return NextResponse.json({ ok: false, error: "VWorld 키 미설정" }, { status: 500 });

  try {
    // 1) 도로명 주소 → 좌표
    const geo = await vw(
      `https://api.vworld.kr/req/address?service=address&request=getcoord&type=ROAD&format=json&crs=EPSG:4326&key=${key}&address=${encodeURIComponent(address)}`
    );
    const gr = geo?.response;
    if (gr?.status !== "OK") {
      return NextResponse.json({ ok: false, error: gr?.status === "NOT_FOUND" ? "도로명 주소를 찾을 수 없음" : gr?.error?.text ?? "주소 변환 실패" });
    }
    const x = Number(gr.result.point.x);
    const y = Number(gr.result.point.y);
    const road: string = gr.refined?.text ?? address;

    // 2) 그 좌표가 들어 있는 필지 (연속지적도)
    let jibunAddress = "";
    const cad = await vw(
      `https://api.vworld.kr/req/data?service=data&request=GetFeature&data=LP_PA_CBND_BUBUN&format=json&crs=EPSG:4326&geometry=false&attribute=true&size=1&key=${key}&geomFilter=POINT(${x}%20${y})`
    ).catch(() => null);
    const props = cad?.response?.result?.featureCollection?.features?.[0]?.properties;
    if (props?.addr) jibunAddress = String(props.addr);

    // 3) 못 찾으면 좌표 → 지번 주소 역변환으로 대신
    if (!jibunAddress) {
      const rev = await vw(
        `https://api.vworld.kr/req/address?service=address&request=getAddress&type=PARCEL&format=json&crs=EPSG:4326&key=${key}&point=${x},${y}`
      ).catch(() => null);
      const t: string | undefined = rev?.response?.result?.[0]?.text;
      if (t) jibunAddress = t;
    }
    if (!jibunAddress) return NextResponse.json({ ok: false, error: "건물 위치의 지번을 찾을 수 없음" });

    // "산 12-1" → "산12-1" (지번 입력 형식에 맞춤)
    jibunAddress = jibunAddress.replace(/산\s+(\d)/g, "산$1").trim();
    return NextResponse.json({ ok: true, road, jibunAddress, point: { lng: x, lat: y } });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "조회 실패" });
  }
}
