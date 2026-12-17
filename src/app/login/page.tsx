import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { SESSION_COOKIE, safeNext, verifySession } from "@/lib/auth/session";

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

const MODULES: { no: string; title: string; desc: string; icon: ReactNode }[] = [
  {
    no: "01",
    title: "부지 검토",
    desc: "지번 일괄 조회 · 규제 판정 · CAD 도면",
    icon: (
      <path d="M3 7l6-3 6 3 6-3v13l-6 3-6-3-6 3V7zM9 4v13M15 7v13" />
    ),
  },
  {
    no: "02",
    title: "용량 분석",
    desc: "면적·배치율 기반 설치 용량 산정",
    icon: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  },
  {
    no: "03",
    title: "모듈 배치도",
    desc: "구역별 모듈 격자 배치 · 배치도 출력",
    icon: <path d="M3 5h8v6H3zM13 5h8v6h-8zM3 13h8v6H3zM13 13h8v6h-8z" />,
  },
  {
    no: "04",
    title: "사업제안서",
    desc: "발전량 · 수익성 분석 제안서 PDF",
    icon: <path d="M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6" />,
  },
];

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
  const year = new Date().getFullYear();

  return (
    <div className="sr-root min-h-screen flex bg-[#f3f6fa]">
      {/* eslint-disable-next-line @next/next/no-css-tags */}
      <link
        rel="stylesheet"
        href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        precedence="default"
      />

      {/* ── 좌측 브랜드 패널 ── */}
      <section className="hidden lg:flex w-[54%] min-h-screen relative overflow-hidden bg-[#08162b] text-white">
        {/* 배경: 격자 + 빛 번짐 + 등고선 */}
        <div
          className="absolute inset-0 opacity-[0.05]"
          style={{
            backgroundImage: "linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)",
            backgroundSize: "48px 48px",
          }}
        />
        <div className="absolute -top-40 -right-40 w-[620px] h-[620px] rounded-full bg-sky-500/20 blur-[120px]" />
        <div className="absolute -bottom-48 -left-24 w-[520px] h-[520px] rounded-full bg-indigo-600/20 blur-[120px]" />
        <Contours />

        <div className="relative z-10 flex flex-col w-full px-14 py-10 2xl:py-12 2xl:px-20">
          {/* 상단 로고 */}
          <header className="flex items-center gap-3">
            <img src="/company-logo-white.png" alt="TNE" className="h-14 2xl:h-16 w-auto" />
            <span className="mx-3 h-10 w-px bg-white/20" />
            <div className="leading-tight">
              <div className="text-[18px] 2xl:text-[19px] font-semibold tracking-tight">(주)티앤이</div>
              <div className="mt-0.5 text-[13px] text-slate-400 tracking-wide">TNE Co., Ltd.</div>
            </div>
            <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 text-[12.5px] text-slate-300">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              임직원 전용 시스템
            </span>
          </header>

          {/* 본문 */}
          <div className="my-auto py-8 2xl:py-12 max-w-[660px] 2xl:max-w-[820px]">
            <div className="flex items-center gap-3 text-[13.5px] font-semibold text-sky-400 tracking-[0.22em] uppercase">
              <span className="h-px w-8 bg-sky-400/60" />
              Solar Development Platform
            </div>
            <h1 className="mt-6 text-[46px] 2xl:text-[62px] font-bold leading-[1.15] tracking-[-0.02em]">
              <span className="shine-text shine-white">태양광 발전사업</span>
              <br />
              <span className="shine-text shine-sky">통합 분석 플랫폼</span>
            </h1>
            <p className="mt-5 2xl:mt-6 text-[16.5px] 2xl:text-[20px] text-slate-400 leading-relaxed max-w-[640px]">
              부지 검토부터 용량 분석, 모듈 배치, 사업제안서까지
              <br />
              사업 개발 전 과정을 하나의 플랫폼에서 관리합니다.
            </p>

            <div className="mt-10 2xl:mt-12 grid grid-cols-2 gap-3 2xl:gap-5">
              {MODULES.map(m => (
                <div
                  key={m.no}
                  className="group rounded-xl border border-white/10 bg-white/[0.04] backdrop-blur-sm px-5 py-4 2xl:px-7 2xl:py-6 hover:bg-white/[0.07] hover:border-sky-400/30 transition"
                >
                  <div className="flex items-center gap-4 2xl:gap-5">
                    <span className="shrink-0 w-11 h-11 2xl:w-14 2xl:h-14 rounded-lg 2xl:rounded-xl bg-sky-400/10 ring-1 ring-sky-400/25 flex items-center justify-center text-sky-300">
                      <svg viewBox="0 0 24 24" className="w-[21px] h-[21px] 2xl:w-[26px] 2xl:h-[26px]" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                        {m.icon}
                      </svg>
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-2">
                        <span className="text-[11px] 2xl:text-[12.5px] font-bold text-sky-400/80 tabular-nums">{m.no}</span>
                        <span className="text-[17px] 2xl:text-[20px] font-semibold">{m.title}</span>
                      </div>
                      <div className="mt-1 2xl:mt-1.5 text-[13.5px] 2xl:text-[15.5px] text-slate-400 leading-snug">{m.desc}</div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 하단 */}
          <footer className="flex items-end justify-between gap-6 text-[12.5px] text-slate-500">
            <div>
              <div className="text-slate-400">공간정보 출처</div>
              <div className="mt-1">국토교통부 VWorld · 국토지리정보원 · AWS Terrain Tiles</div>
            </div>
            <div className="text-right">© {year} TNE Co., Ltd. All rights reserved.</div>
          </footer>
        </div>
      </section>

      {/* ── 우측 로그인 ── */}
      <section
        className="flex-1 min-h-screen flex flex-col relative"
        style={{ backgroundImage: "radial-gradient(#cbd5e1 1px, transparent 1px)", backgroundSize: "22px 22px" }}
      >
        <div className="absolute inset-0 bg-gradient-to-b from-[#f3f6fa]/70 via-[#f3f6fa]/90 to-[#f3f6fa]" />

        <div className="relative flex-1 flex items-center justify-center px-6 py-8 2xl:py-12">
          <div className="w-full max-w-[480px]">
            <div className="lg:hidden flex items-center gap-2 mb-8">
              <img src="/company-logo.png" alt="TNE" className="h-8 w-auto" />
              <span className="text-[13px] font-semibold text-slate-700">(주)티앤이</span>
            </div>

            <div className="rounded-2xl bg-white shadow-[0_20px_60px_-20px_rgba(15,23,42,0.25)] ring-1 ring-slate-200/80 overflow-hidden">
              <div className="h-1 bg-gradient-to-r from-sky-500 via-cyan-400 to-indigo-500" />
              <div className="px-10 pt-10 pb-9">
                <div className="w-12 h-12 rounded-xl bg-[#08162b] flex items-center justify-center">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#7dd3fc" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="7" r="3" />
                    <path d="M12 1.5v1.2M17.5 7h1.2M5.3 7h1.2M15.9 3.1l.8-.8M7.3 2.3l.8.8" />
                    <path d="M3 21l2.5-8h13L21 21H3zM8.3 13l-1 8M15.7 13l1 8M4.2 17h15.6" />
                  </svg>
                </div>
                <h2 className="mt-6 text-[28px] font-bold tracking-tight text-slate-900">로그인</h2>
                <p className="mt-2 text-[15px] text-slate-500">등록된 회사 구성원의 Google 계정으로 로그인하세요.</p>

                {sp.logout && !error && (
                  <div className="mt-6 flex items-center gap-2 rounded-lg bg-emerald-50 ring-1 ring-emerald-200 px-4 py-3 text-[14px] text-emerald-700">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M5 12l5 5L20 7" /></svg>
                    안전하게 로그아웃되었습니다.
                  </div>
                )}
                {error && (
                  <div className="mt-6 rounded-lg bg-rose-50 ring-1 ring-rose-200 px-4 py-3 text-[14px] text-rose-700 leading-relaxed">
                    {error}
                    {sp.email && <div className="mt-1 font-medium">{sp.email}</div>}
                    {sp.detail && <div className="mt-2 text-[11px] font-mono text-rose-500 break-all">오류 코드: {sp.detail}</div>}
                  </div>
                )}

                <a
                  href={`/api/auth/google/start?next=${encodeURIComponent(next)}`}
                  className="mt-8 h-[56px] w-full flex items-center justify-center gap-3 rounded-xl bg-white ring-1 ring-slate-300 shadow-sm text-[16px] font-semibold text-slate-800 hover:bg-slate-50 hover:ring-slate-400 hover:shadow transition"
                >
                  <svg width="21" height="21" viewBox="0 0 48 48" aria-hidden>
                    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
                    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
                    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
                    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
                  </svg>
                  Google 계정으로 로그인
                </a>

                <ul className="mt-8 space-y-3.5 text-[14px] text-slate-600">
                  <Notice icon={<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z" />}>
                    관리자가 <b className="font-semibold text-slate-800">승인한 계정</b>만 접속할 수 있습니다.
                  </Notice>
                  <Notice icon={<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>}>
                    로그인 상태는 <b className="font-semibold text-slate-800">30일간</b> 유지됩니다.
                  </Notice>
                  <Notice icon={<><rect x="3" y="4" width="18" height="12" rx="1.5" /><path d="M8 20h8M12 16v4" /></>}>
                    공용 PC에서는 사용 후 반드시 로그아웃하세요.
                  </Notice>
                </ul>
              </div>
              <div className="px-10 py-4 bg-slate-50 border-t border-slate-200 text-[13.5px] text-slate-500 leading-relaxed">
                계정 등록·권한 문의는 <span className="font-medium text-slate-700">시스템 관리자</span>에게 요청하세요.
              </div>
            </div>
          </div>
        </div>

        <div className="relative pb-5 text-center text-[12.5px] text-slate-400">
          (주)티앤이 내부 업무용 시스템 · 무단 접근 및 자료 반출을 금합니다
        </div>
      </section>
    </div>
  );
}

function Notice({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2.5">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#0ea5e9" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="mt-[1px] shrink-0">
        {icon}
      </svg>
      <span>{children}</span>
    </li>
  );
}

/** 배경 장식: 지형 등고선 */
function Contours() {
  const rings = Array.from({ length: 11 }, (_, i) => i);
  return (
    <svg className="absolute -right-24 bottom-[-120px] w-[760px] h-[760px] text-sky-300/[0.13]" viewBox="0 0 760 760" fill="none" aria-hidden>
      {rings.map(i => {
        const s = 1 - i * 0.085;
        return (
          <path
            key={i}
            transform={`translate(${380 - 380 * s + i * 6} ${380 - 380 * s - i * 4}) scale(${s})`}
            d="M380 40c120 10 250 60 300 170s20 230-60 320-190 170-320 150S80 580 50 450 40 210 120 130 260 30 380 40z"
            stroke="currentColor"
            strokeWidth={i % 5 === 0 ? 1.8 / s : 1 / s}
          />
        );
      })}
    </svg>
  );
}
