import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, verifySession } from "@/lib/auth/session";

export const metadata = { title: "로그인 · (주)티앤이 태양광 플랫폼" };

const ERRORS: Record<string, string> = {
  denied: "접근이 허용되지 않은 계정입니다. 관리자에게 등록을 요청하세요.",
  cancelled: "로그인이 취소되었습니다.",
  state: "로그인 요청이 만료되었습니다. 다시 시도해 주세요.",
  token: "Google 인증에 실패했습니다. 다시 시도해 주세요.",
  unverified: "이메일 인증이 완료되지 않은 Google 계정입니다.",
  config: "로그인 설정이 완료되지 않았습니다. 관리자에게 문의하세요.",
  db: "사용자 정보를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.",
};

function safeNext(n?: string) {
  return n && n.startsWith("/") && !n.startsWith("//") ? n : "/";
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; email?: string; next?: string; logout?: string; detail?: string }>;
}) {
  const sp = await searchParams;
  const jar = await cookies();
  if (await verifySession(jar.get(SESSION_COOKIE)?.value)) redirect(safeNext(sp.next));

  const next = safeNext(sp.next);
  const error = sp.error ? ERRORS[sp.error] ?? "로그인 중 오류가 발생했습니다." : null;

  return (
    <div className="sr-root min-h-full flex bg-slate-100">
      {/* eslint-disable-next-line @next/next/no-css-tags */}
      <link
        rel="stylesheet"
        href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        precedence="default"
      />

      {/* 좌측 브랜드 패널 */}
      <div className="hidden lg:flex w-[46%] bg-[#0b1b33] text-white flex-col justify-between p-12 relative overflow-hidden">
        <div
          className="absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              "linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)",
            backgroundSize: "44px 44px",
          }}
        />
        <div className="relative flex items-center gap-3">
          <img src="/company-logo.png" alt="TNE" className="h-8 w-auto bg-white rounded px-1.5 py-0.5" />
          <span className="text-[13px] text-slate-300 tracking-wide">(주)티앤이</span>
        </div>
        <div className="relative">
          <div className="text-[12px] font-semibold text-sky-400 tracking-[0.2em] uppercase">Solar Development Platform</div>
          <h1 className="mt-4 text-[34px] font-bold leading-tight tracking-tight">
            태양광 발전사업
            <br />
            통합 분석 플랫폼
          </h1>
          <p className="mt-4 text-[14px] text-slate-400 leading-relaxed max-w-sm">
            부지 검토부터 용량 분석, 모듈 배치, 사업제안서까지 하나의 플랫폼에서 관리합니다.
          </p>
          <div className="mt-10 grid grid-cols-2 gap-x-8 gap-y-4 max-w-sm text-[13px]">
            {["부지 검토", "용량 분석", "모듈 배치도", "사업제안서"].map((t, i) => (
              <div key={t} className="flex items-center gap-3 text-slate-300">
                <span className="text-[11px] font-bold text-sky-400 tabular-nums">0{i + 1}</span>
                {t}
              </div>
            ))}
          </div>
        </div>
        <div className="relative text-[11px] text-slate-500">© TNE Co., Ltd. 사내 전용 시스템</div>
      </div>

      {/* 로그인 카드 */}
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-[380px]">
          <div className="lg:hidden flex items-center gap-2 mb-8">
            <img src="/company-logo.png" alt="TNE" className="h-7 w-auto" />
          </div>
          <h2 className="text-[22px] font-bold tracking-tight text-slate-900">로그인</h2>
          <p className="mt-1.5 text-[13px] text-slate-500">등록된 Google 계정으로 로그인하세요.</p>

          {sp.logout && !error && (
            <div className="mt-6 rounded-md bg-slate-50 ring-1 ring-slate-200 px-4 py-3 text-[13px] text-slate-600">로그아웃되었습니다.</div>
          )}
          {error && (
            <div className="mt-6 rounded-md bg-rose-50 ring-1 ring-rose-200 px-4 py-3 text-[13px] text-rose-700 leading-relaxed">
              {error}
              {sp.email && <div className="mt-1 font-medium">{sp.email}</div>}
              {sp.detail && <div className="mt-2 text-[11px] font-mono text-rose-500 break-all">오류 코드: {sp.detail}</div>}
            </div>
          )}

          <a
            href={`/api/auth/google/start?next=${encodeURIComponent(next)}`}
            className="mt-8 h-12 w-full flex items-center justify-center gap-3 rounded-md bg-white ring-1 ring-slate-300 shadow-sm text-[14px] font-semibold text-slate-800 hover:bg-slate-50 hover:ring-slate-400 transition"
          >
            <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
              <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
              <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
              <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
              <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
            </svg>
            Google 계정으로 로그인
          </a>

          <div className="mt-10 pt-6 border-t border-slate-200 text-[12px] text-slate-500 leading-relaxed">
            본 시스템은 (주)티앤이 임직원 전용입니다. 계정 등록이 필요한 경우 시스템 관리자에게 요청하세요.
          </div>
        </div>
      </div>
    </div>
  );
}
