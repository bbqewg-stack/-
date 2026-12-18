import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { SESSION_COOKIE, verifySession } from "@/lib/auth/session";
import { initSavedReviews } from "@/lib/siteReview/savedReviews";

export async function GET() {
  await initSavedReviews();
  const r = await query("SELECT * FROM site_reviews ORDER BY updated_at DESC LIMIT 300");
  return NextResponse.json(r.rows);
}

export async function POST(req: NextRequest) {
  await initSavedReviews();
  const s = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  const { name, input_text, options, summary } = await req.json();
  if (!String(name ?? "").trim() || !String(input_text ?? "").trim()) {
    return NextResponse.json({ error: "이름과 지번 입력이 필요합니다" }, { status: 400 });
  }
  const r = await query(
    `INSERT INTO site_reviews (name, input_text, options, summary, created_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [String(name).trim().slice(0, 100), input_text, JSON.stringify(options ?? {}), summary ? JSON.stringify(summary) : null, s?.name || s?.email || ""],
  );
  return NextResponse.json(r.rows[0], { status: 201 });
}
