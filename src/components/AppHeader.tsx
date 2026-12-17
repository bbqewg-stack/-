"use client";

import Link from "next/link";
import UserMenu from "./UserMenu";

const NAV = [
  { href: "/", label: "용량 분석" },
  { href: "/panel-layout", label: "모듈 배치도" },
  { href: "/site-review", label: "부지 검토" },
  { href: "/history", label: "분석 이력" },
];

/** 부지 검토·관리자 화면 공용 상단 바 */
export default function AppHeader({ title, subtitle, active, right }: { title: string; subtitle: string; active?: string; right?: React.ReactNode }) {
  return (
    <header className="h-14 shrink-0 bg-[#0b1b33] text-white flex items-center px-5 gap-6 border-b border-white/10">
      <div className="flex items-center gap-3">
        <img src="/company-logo.png" alt="TNE" className="h-7 w-auto bg-white rounded px-1.5 py-0.5" />
        <div className="leading-tight">
          <div className="text-[15px] font-semibold tracking-tight">{title}</div>
          <div className="text-[11px] text-slate-400">{subtitle}</div>
        </div>
      </div>
      <nav className="flex items-center h-full ml-4 text-[13px]">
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
