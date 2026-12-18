"use client";

import Link from "next/link";
import UserMenu from "./UserMenu";

/** 업무 순서대로: 부지 검토(메인) → 모듈 배치도 → 용량 분석 → 분석 이력 */
const NAV = [
  { href: "/site-review", label: "부지 검토" },
  { href: "/panel-layout", label: "모듈 배치도" },
  { href: "/capacity", label: "용량 분석" },
  { href: "/history", label: "분석 이력" },
];

/** 전 화면 공용 상단 바 (부지 검토·모듈 배치도·용량 분석·분석 이력·관리자) */
export default function AppHeader({ title, subtitle, active, right }: { title: string; subtitle: string; active?: string; right?: React.ReactNode }) {
  return (
    <header className="h-14 shrink-0 bg-[#0b1b33] text-white flex items-center px-5 gap-6 border-b border-white/10">
      <div className="flex items-center gap-3.5 shrink-0">
        <Link href="/" title="메인 (부지 검토)" className="shrink-0">
          <img src="/company-logo-white.png" alt="TNE" className="h-[26px] w-auto" />
        </Link>
        <span className="w-px h-6 bg-white/20" />
        <div className="leading-tight min-w-[150px]">
          <div className="text-[15px] font-semibold tracking-tight">{title}</div>
          <div className="text-[11px] text-slate-400">{subtitle}</div>
        </div>
      </div>
      <nav className="flex items-center h-full ml-2 text-[13px] shrink-0">
        {NAV.map(n => (
          <Link
            key={n.href}
            href={n.href}
            className={`h-full flex items-center px-4 border-b-2 transition-colors ${
              n.href === active ? "border-sky-400 text-white font-semibold" : "border-transparent text-slate-400 hover:text-white"
            }`}
          >
            {n.label}
          </Link>
        ))}
      </nav>
      <div className="ml-auto flex items-center gap-5">
        {right}
        <UserMenu />
      </div>
    </header>
  );
}
