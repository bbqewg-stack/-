import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, adminEmail, verifySession, type Role } from "@/lib/auth/session";
import { addUser, countAdmins, findUser, listUsers, normEmail, removeUser, updateUser } from "@/lib/auth/users";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// 쿠키 서명뿐 아니라 DB의 현재 권한까지 확인 (권한 회수 즉시 반영)
async function requireAdmin(req: NextRequest) {
  const s = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  if (!s) return null;
  const u = await findUser(s.email);
  return u?.role === "admin" ? u : null;
}

const forbidden = () => NextResponse.json({ error: "관리자 권한이 필요합니다" }, { status: 403 });
const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

export async function GET(req: NextRequest) {
  if (!(await requireAdmin(req))) return forbidden();
  return NextResponse.json({ users: await listUsers(), owner: adminEmail() });
}

export async function POST(req: NextRequest) {
  const me = await requireAdmin(req);
  if (!me) return forbidden();
  const body = await req.json().catch(() => ({}));
  const email = normEmail(String(body.email ?? ""));
  const role: Role = body.role === "admin" ? "admin" : "user";
  if (!EMAIL_RE.test(email)) return bad("이메일 형식이 올바르지 않습니다");
  await addUser(email, String(body.name ?? "").slice(0, 40), role, me.email);
  return NextResponse.json({ ok: true });
}

export async function PATCH(req: NextRequest) {
  const me = await requireAdmin(req);
  if (!me) return forbidden();
  const body = await req.json().catch(() => ({}));
  const email = normEmail(String(body.email ?? ""));
  const role: Role | undefined = body.role === "admin" || body.role === "user" ? body.role : undefined;
  if (!email) return bad("대상이 없습니다");
  if (role === "user") {
    if (email === adminEmail()) return bad("최초 관리자 계정의 권한은 변경할 수 없습니다");
    const target = await findUser(email);
    if (target?.role === "admin" && (await countAdmins()) <= 1) return bad("최소 1명의 관리자가 필요합니다");
  }
  await updateUser(email, { role, name: typeof body.name === "string" ? body.name.slice(0, 40) : undefined });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const me = await requireAdmin(req);
  if (!me) return forbidden();
  const email = normEmail(req.nextUrl.searchParams.get("email") ?? "");
  if (!email) return bad("대상이 없습니다");
  if (email === me.email) return bad("본인 계정은 삭제할 수 없습니다");
  if (email === adminEmail()) return bad("최초 관리자 계정은 삭제할 수 없습니다");
  await removeUser(email);
  return NextResponse.json({ ok: true });
}
