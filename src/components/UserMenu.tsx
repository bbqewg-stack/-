"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

interface Me {
  email: string;
  name: string;
  role: "admin" | "user";
}

/** 상단 바 우측 사용자 메뉴 (이름 · 관리자 설정 · 로그아웃) */
export default function UserMenu() {
  const [me, setMe] = useState<Me | null>(null);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/api/auth/me")
      .then(r => (r.ok ? r.json() : null))
      .then(d => setMe(d?.user ?? null))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  if (!me) return null;
  const label = me.name || me.email.split("@")[0];
  const initial = label.trim().charAt(0).toUpperCase();

  return (
    <div ref={boxRef} className="relative">
      <button
        onClick={() => setOpen(v => !v)}
        className="flex items-center gap-2 h-8 pl-1 pr-2.5 rounded-full hover:bg-white/10 transition-colors"
      >
        <span className="w-6 h-6 rounded-full bg-sky-500 text-white text-[11px] font-bold flex items-center justify-center">{initial}</span>
        <span className="text-[12px] text-white/90 max-w-[120px] truncate">{label}</span>
        {me.role === "admin" && <span className="text-[10px] px-1.5 rounded bg-white/15 text-white/80">관리자</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-10 z-[1000] w-60 rounded-lg bg-white shadow-2xl ring-1 ring-black/10 py-1.5 text-slate-700">
          <div className="px-4 py-2.5 border-b border-slate-100">
            <div className="text-[13px] font-semibold text-slate-900 truncate">{label}</div>
            <div className="text-[11px] text-slate-500 truncate">{me.email}</div>
          </div>
          {me.role === "admin" && (
            <Link href="/admin" className="block px-4 py-2 text-[13px] hover:bg-slate-50" onClick={() => setOpen(false)}>
              관리자 설정 (사용자·제안서 기본값)
            </Link>
          )}
          <form action="/api/auth/logout" method="post">
            <button type="submit" className="w-full text-left px-4 py-2 text-[13px] hover:bg-slate-50">
              로그아웃
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
