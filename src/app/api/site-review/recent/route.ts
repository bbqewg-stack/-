import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/auth/session";
import { listRecent, recordRecent, removeRecent } from "@/lib/siteReview/recentSearches";

/** 본인 계정의 최근 검색만 다룬다 */
async function me(req: NextRequest) {
  const s = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  return s?.email ?? null;
}
const unauthorized = () => NextResponse.json({ error: "로그인이 필요합니다" }, { status: 401 });

export async function GET(req: NextRequest) {
  const email = await me(req);
  if (!email) return unauthorized();
  return NextResponse.json(await listRecent(email));
}

export async function POST(req: NextRequest) {
  const email = await me(req);
  if (!email) return unauthorized();
  const b = await req.json().catch(() => null);
  const text = typeof b?.input_text === "string" ? b.input_text.trim() : "";
  if (!text || text.length > 5000) return NextResponse.json({ error: "입력이 올바르지 않습니다" }, { status: 400 });
  const regions: Record<string, string> = {};
  if (b.regions && typeof b.regions === "object") {
    for (const [k, v] of Object.entries(b.regions)) if (typeof v === "string") regions[k.slice(0, 100)] = v.slice(0, 100);
  }
  await recordRecent(email, {
    input_text: text,
    regions,
    label: String(b.label ?? "").slice(0, 100),
    parcels: Math.max(0, Math.round(Number(b.parcels) || 0)),
    area: Math.max(0, Number(b.area) || 0),
  });
  return NextResponse.json(await listRecent(email));
}

/** ?id=숫자 → 한 건, 없으면 전체 삭제 */
export async function DELETE(req: NextRequest) {
  const email = await me(req);
  if (!email) return unauthorized();
  const raw = req.nextUrl.searchParams.get("id");
  const id = raw === null ? null : Number(raw);
  if (id !== null && !Number.isInteger(id)) return NextResponse.json({ error: "대상이 올바르지 않습니다" }, { status: 400 });
  await removeRecent(email, id);
  return NextResponse.json(await listRecent(email));
}
