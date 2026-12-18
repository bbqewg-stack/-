import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { initSavedReviews } from "@/lib/siteReview/savedReviews";

/** 이름 변경 또는 내용 덮어쓰기 (보낸 항목만 변경) */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  await initSavedReviews();
  const { id } = await params;
  const body = await req.json();
  const r = await query(
    `UPDATE site_reviews SET
       name = COALESCE($2, name),
       input_text = COALESCE($3, input_text),
       options = COALESCE($4::jsonb, options),
       summary = COALESCE($5::jsonb, summary),
       updated_at = now()
     WHERE id = $1 RETURNING *`,
    [
      id,
      typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 100) : null,
      typeof body.input_text === "string" && body.input_text.trim() ? body.input_text : null,
      body.options ? JSON.stringify(body.options) : null,
      body.summary ? JSON.stringify(body.summary) : null,
    ],
  );
  if (!r.rows[0]) return NextResponse.json({ error: "없는 항목입니다" }, { status: 404 });
  return NextResponse.json(r.rows[0]);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  await initSavedReviews();
  const { id } = await params;
  await query("DELETE FROM site_reviews WHERE id = $1", [id]);
  return NextResponse.json({ ok: true });
}
