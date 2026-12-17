import { NextResponse } from "next/server";
import { query } from "@/lib/db";

// Supabase 무료 플랜은 7일 미사용 시 DB를 일시정지함 → Vercel Cron이 매일 1회 호출해 깨워 둠
// 응답에 데이터 없이 SELECT 1만 수행하므로 공개 경로여도 무해
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await query("SELECT 1");
    return NextResponse.json({ ok: true, at: new Date().toISOString() });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
