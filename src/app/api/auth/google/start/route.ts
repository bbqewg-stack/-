import { NextRequest, NextResponse } from "next/server";

const STATE_COOKIE = "tne_oauth_state";

function safeNext(n: string | null): string {
  // 오픈 리다이렉트 방지: 같은 사이트 내부 경로만 허용
  if (!n || !n.startsWith("/") || n.startsWith("//") || n.startsWith("/api/auth")) return "/";
  return n;
}

export async function GET(req: NextRequest) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) return NextResponse.redirect(new URL("/login?error=config", req.url));

  const state = crypto.randomUUID();
  const next = safeNext(req.nextUrl.searchParams.get("next"));
  const redirectUri = `${req.nextUrl.origin}/api/auth/google/callback`;

  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", state);
  url.searchParams.set("prompt", "select_account");

  const res = NextResponse.redirect(url);
  res.cookies.set(STATE_COOKIE, JSON.stringify({ state, next }), {
    httpOnly: true,
    secure: req.nextUrl.protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge: 600,
  });
  return res;
}
