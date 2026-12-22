import { NextRequest, NextResponse } from "next/server";
import { RECHECK_INTERVAL, SESSION_COOKIE, cookieOptions, nowSec, signSession, verifySession } from "@/lib/auth/session";
import { findUser } from "@/lib/auth/users";

// 로그인 없이 접근 가능한 경로
const PUBLIC_PATHS = ["/login", "/api/auth/google/start", "/api/auth/google/callback", "/api/auth/logout", "/api/cron/keepalive"];

function deny(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (pathname.startsWith("/api/")) {
    const res = NextResponse.json({ error: "로그인이 필요합니다" }, { status: 401 });
    res.cookies.delete(SESSION_COOKIE);
    return res;
  }
  const url = new URL("/login", req.url);
  if (pathname !== "/") url.searchParams.set("next", pathname + search);
  const res = NextResponse.redirect(url);
  res.cookies.delete(SESSION_COOKIE);
  return res;
}

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC_PATHS.includes(pathname)) return NextResponse.next();

  // 내 컴퓨터 시험용(npm run dev)이고 구글 로그인 설정이 없을 때만 로그인 생략.
  // 실제 사이트(Vercel)는 NODE_ENV=production이라 절대 해당 안 됨.
  if (process.env.NODE_ENV === "development" && !process.env.GOOGLE_CLIENT_ID) {
    return NextResponse.next();
  }

  const s = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  if (!s) return deny(req);

  // 주기적으로 DB에서 허용 여부·권한 재확인 → 관리자가 삭제하면 최대 10분 내 차단
  let role = s.role;
  let name = s.name;
  let reissue = false;
  if (nowSec() - s.chk > RECHECK_INTERVAL) {
    try {
      const u = await findUser(s.email);
      if (!u) return deny(req);
      role = u.role;
      name = u.name || s.name;
      reissue = true;
    } catch {
      // DB 일시 장애 시에는 기존 세션으로 계속 허용 (업무 중단 방지)
    }
  }

  if ((pathname === "/admin" || pathname.startsWith("/admin/")) && role !== "admin") {
    return NextResponse.redirect(new URL("/", req.url));
  }

  const res = NextResponse.next();
  if (reissue) {
    const token = await signSession({ email: s.email, name, role, iat: s.iat, exp: s.exp });
    res.cookies.set(SESSION_COOKIE, token, { ...cookieOptions(req.nextUrl.protocol === "https:"), maxAge: Math.max(0, s.exp - nowSec()) });
  }
  return res;
}

export const config = {
  // 정적 파일·이미지는 검사 제외
  matcher: ["/((?!_next/static|_next/image|favicon.ico|robots.txt|.*\\.(?:png|jpg|jpeg|svg|ico|webp)$).*)"],
};
