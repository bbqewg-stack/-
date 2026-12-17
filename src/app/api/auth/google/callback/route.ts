import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, cookieOptions, safeNext, signSession } from "@/lib/auth/session";
import { findUser, touchLogin } from "@/lib/auth/users";

const STATE_COOKIE = "tne_oauth_state";

function fail(req: NextRequest, error: string, extra: Record<string, string> = {}) {
  const u = new URL("/login", req.url);
  u.searchParams.set("error", error);
  for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, v);
  const res = NextResponse.redirect(u);
  res.cookies.delete(STATE_COOKIE);
  return res;
}

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  if (req.nextUrl.searchParams.get("error")) return fail(req, "cancelled");

  let saved: { state: string; next: string } | null = null;
  try {
    saved = JSON.parse(req.cookies.get(STATE_COOKIE)?.value ?? "null");
  } catch {}
  if (!code || !state || !saved || saved.state !== state) return fail(req, "state");

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return fail(req, "config");

  // 인가 코드 → 토큰 (서버 간 TLS 직접 통신이므로 id_token 내용을 신뢰 가능)
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: `${req.nextUrl.origin}/api/auth/google/callback`,
      grant_type: "authorization_code",
    }),
  });
  const token = await tokenRes.json().catch(() => null);
  if (!tokenRes.ok || !token?.id_token) return fail(req, "token");

  let claims: { email?: string; email_verified?: boolean; name?: string; aud?: string; iss?: string };
  try {
    const part = token.id_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    claims = JSON.parse(Buffer.from(part, "base64").toString("utf8"));
  } catch {
    return fail(req, "token");
  }
  if (claims.aud !== clientId || !/accounts\.google\.com$/.test(claims.iss ?? "")) return fail(req, "token");
  if (!claims.email || !claims.email_verified) return fail(req, "unverified");

  let user;
  try {
    user = await findUser(claims.email);
  } catch (e) {
    // 진단용: 오류 종류만 노출 (접속 정보 제외)
    const err = e as { code?: string; message?: string };
    const detail = `${err.code ?? ""} ${(err.message ?? "").replace(/postgres(ql)?:\/\/\S+/g, "[url]")}`.trim().slice(0, 160);
    console.error("[auth] findUser failed:", e);
    return fail(req, "db", { detail });
  }
  if (!user) return fail(req, "denied", { email: claims.email });

  const name = user.name || claims.name || "";
  await touchLogin(user.email, claims.name ?? "").catch(() => {});

  const session = await signSession({ email: user.email, name, role: user.role });
  const res = NextResponse.redirect(new URL(safeNext(saved.next), req.url));
  res.cookies.set(SESSION_COOKIE, session, cookieOptions(req.nextUrl.protocol === "https:"));
  res.cookies.delete(STATE_COOKIE);
  return res;
}
