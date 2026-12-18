"use client";

import { useCallback, useEffect, useState } from "react";
import type { RecentSearch } from "@/lib/siteReview/recentSearches";

/** 최근 검색 (내 계정 최근 5건) — 목록 상태와 기록·삭제 */
export function useRecentSearches() {
  const [items, setItems] = useState<RecentSearch[] | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/site-review/recent", { cache: "no-store" })
      .then(r => (r.ok ? r.json() : []))
      .then(d => alive && setItems(Array.isArray(d) ? d : []))
      .catch(() => alive && setItems([]));
    return () => {
      alive = false;
    };
  }, []);

  const apply = (r: Response) => (r.ok ? r.json().then(d => Array.isArray(d) && setItems(d)) : undefined);

  const record = useCallback((v: Omit<RecentSearch, "id" | "searched_at">) => {
    fetch("/api/site-review/recent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(v) })
      .then(apply)
      .catch(() => {}); // 기록 실패는 조회에 영향 없음
  }, []);

  const remove = useCallback((id: number | null) => {
    setItems(prev => (prev ? (id === null ? [] : prev.filter(x => x.id !== id)) : prev));
    fetch(`/api/site-review/recent${id === null ? "" : `?id=${id}`}`, { method: "DELETE" })
      .then(apply)
      .catch(() => {});
  }, []);

  return { items, record, remove };
}

function ago(s: string) {
  const t = new Date(s);
  const m = Math.round((Date.now() - t.getTime()) / 60000);
  if (m < 1) return "방금";
  if (m < 60) return `${m}분 전`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}시간 전`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}일 전`;
  return `${t.getMonth() + 1}.${String(t.getDate()).padStart(2, "0")}`;
}

interface Props {
  items: RecentSearch[] | null;
  onPick: (item: RecentSearch) => void;
  onRemove: (id: number | null) => void;
  disabled?: boolean;
}

/** 입력란 아래 최근 검색 목록 */
export default function RecentSearches({ items, onPick, onRemove, disabled }: Props) {
  if (!items?.length) return null;
  return (
    <div className="mt-3 rounded-md border border-slate-200 overflow-hidden">
      <div className="flex items-center justify-between px-3 h-8 bg-slate-50 border-b border-slate-200">
        <span className="text-[11.5px] font-semibold text-slate-600">최근 검색</span>
        <button
          onClick={() => confirm("최근 검색 기록을 모두 지울까요?") && onRemove(null)}
          className="text-[11px] text-slate-400 hover:text-slate-700"
        >
          전체 삭제
        </button>
      </div>
      <ul className="divide-y divide-slate-100">
        {items.map(it => (
          <li key={it.id} className="group flex items-center hover:bg-sky-50/60">
            <button
              onClick={() => onPick(it)}
              disabled={disabled}
              title={`${it.input_text}\n클릭하면 바로 조회합니다`}
              className="flex-1 min-w-0 text-left px-3 py-2 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <div className="flex items-baseline gap-2">
                <span className="text-[12.5px] font-medium text-slate-800 truncate">{it.label || it.input_text.split("\n")[0]}</span>
                <span className="ml-auto shrink-0 text-[10.5px] text-slate-400 tabular-nums">{ago(it.searched_at)}</span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums truncate">
                {it.parcels}필지 · {Math.round(it.area).toLocaleString("ko-KR")}㎡ · {it.input_text.replace(/\s*\n\s*/g, " / ")}
              </div>
            </button>
            <button
              onClick={() => onRemove(it.id)}
              className="w-7 h-7 mr-1.5 shrink-0 grid place-items-center rounded text-slate-300 hover:text-slate-600 hover:bg-slate-200 opacity-0 group-hover:opacity-100 transition-opacity"
              aria-label="기록 삭제"
              title="이 기록 삭제"
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
