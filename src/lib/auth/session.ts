// 서명된 세션 쿠키 (HMAC-SHA256, Web Crypto — Node/Edge 공용)
// 형식: base64url(JSON payload) + "." + base64url(signature)

export const SESSION_COOKIE = "tne_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30일
export const RECHECK_INTERVAL = 60 * 10; // 10분마다 DB에서 권한 재확인

export type Role = "admin" | "user";

export interface Session {
  email: string;
  name: string;
  role: Role;
  iat: number; // 발급 시각 (s)
  chk: number; // 마지막 DB 확인 시각 (s)
  exp: number; // 만료 (s)
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

let keyPromise: Promise<CryptoKey> | null = null;

function getKey(): Promise<CryptoKey> {
  if (!keyPromise) {
    // 별도 AUTH_SECRET이 없으면 Google client secret에서 파생 (설정할 환경변수 수를 줄이기 위함)
    const secret = process.env.AUTH_SECRET || (process.env.GOOGLE_CLIENT_SECRET ? `tne-session-v1:${process.env.GOOGLE_CLIENT_SECRET}` : "");
    if (!secret) return Promise.reject(new Error("AUTH_SECRET/GOOGLE_CLIENT_SECRET 미설정"));
    keyPromise = crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  }
  return keyPromise;
}

export const nowSec = () => Math.floor(Date.now() / 1000);

export async function signSession(s: Omit<Session, "iat" | "chk" | "exp"> & Partial<Pick<Session, "iat" | "exp">>): Promise<string> {
  const now = nowSec();
  const payload: Session = { ...s, iat: s.iat ?? now, chk: now, exp: s.exp ?? now + SESSION_MAX_AGE };
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await getKey(), enc.encode(body)));
  return `${body}.${b64url(sig)}`;
}

export async function verifySession(token: string | undefined): Promise<Session | null> {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await getKey(), fromB64url(sig), enc.encode(body));
    if (!ok) return null;
    const s = JSON.parse(dec.decode(fromB64url(body))) as Session;
    if (!s.email || s.exp < nowSec()) return null;
    return s;
  } catch {
    return null;
  }
}

export function cookieOptions(secure: boolean) {
  return { httpOnly: true, secure, sameSite: "lax" as const, path: "/", maxAge: SESSION_MAX_AGE };
}

export function adminEmail(): string {
  return (process.env.ADMIN_EMAIL ?? "").trim().toLowerCase();
}

/** 로그인 후 이동 경로 검증 — 같은 사이트 내부 경로만 허용 (//, /\ 형태의 외부 이동 차단) */
export function safeNext(n: string | null | undefined): string {
  if (!n || !/^\/(?![\/\\])/.test(n) || /[\\\s]/.test(n) || n.startsWith("/api/auth")) return "/";
  return n;
}
