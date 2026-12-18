import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/auth/session";
import { findUser } from "@/lib/auth/users";
import { getSetting, setSetting } from "@/lib/settings";
import { FACTORY_PROPOSAL_DEFAULTS, normalizeProposalDefaults } from "@/lib/proposalData";

const KEY = "proposal_defaults";

/** 사업제안서 회사 기본값 — 로그인한 직원 누구나 조회 (proxy에서 로그인 확인) */
export async function GET() {
  try {
    const row = await getSetting(KEY);
    return NextResponse.json({
      defaults: normalizeProposalDefaults(row?.value),
      updatedBy: row?.updated_by ?? null,
      updatedAt: row?.updated_at ?? null,
    });
  } catch {
    // DB 장애 시에도 제안서는 만들 수 있게 공장 기본값
    return NextResponse.json({ defaults: FACTORY_PROPOSAL_DEFAULTS, updatedBy: null, updatedAt: null, fallback: true });
  }
}

/** 변경은 관리자만 (DB의 현재 권한 확인) */
export async function PUT(req: NextRequest) {
  const s = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  const me = s ? await findUser(s.email) : null;
  if (me?.role !== "admin") return NextResponse.json({ error: "관리자 권한이 필요합니다" }, { status: 403 });
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "입력값이 없습니다" }, { status: 400 });
  const defaults = normalizeProposalDefaults(body);
  const row = await setSetting(KEY, defaults, me.name || me.email);
  return NextResponse.json({ defaults, updatedBy: row.updated_by, updatedAt: row.updated_at });
}
