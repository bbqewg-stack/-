"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { SavedReview, SavedReviewOptions, SavedReviewSummary } from "@/lib/siteReview/savedReviews";

export interface SavePayload {
  input_text: string;
  options: SavedReviewOptions;
  summary: SavedReviewSummary | null;
}

interface Props {
  /** 현재 화면 상태 (조회 결과가 없으면 null → 저장 버튼 비활성) */
  payload: SavePayload | null;
  defaultName: string;
  onLoad: (item: SavedReview) => void;
}

const fmtDate = (s: string) => {
  const d = new Date(s);
  return `${d.getFullYear() % 100}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
};

/** 저장된 부지 검토 목록 — 지번을 다시 적지 않고 불러와 재조회 (직원 공용) */
export default function SavedReviews({ payload, defaultName, onLoad }: Props) {
  const [list, setList] = useState<SavedReview[]>([]);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [loadedId, setLoadedId] = useState<number | null>(null);
  const [naming, setNaming] = useState<string | null>(null); // 저장 이름 입력 중
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const fetchList = useCallback(
    () =>
      fetch("/api/site-review/saved")
        .then(r => (r.ok ? r.json() : Promise.reject()))
        .then((rows: SavedReview[]) => {
          setList(rows);
          setState("ok");
        })
        .catch(() => setState("error")),
    [],
  );
  useEffect(() => {
    fetchList();
  }, [fetchList]);
  const refresh = () => {
    setState("loading");
    fetchList();
  };

  const flash = (m: string) => {
    setMsg(m);
    setTimeout(() => setMsg(""), 2500);
  };

  const loaded = list.find(x => x.id === loadedId) ?? null;
  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    if (!k) return list;
    return list.filter(x => x.name.toLowerCase().includes(k) || x.input_text.toLowerCase().includes(k));
  }, [list, q]);

  const saveNew = async () => {
    if (!payload || !naming?.trim()) return;
    setBusy(true);
    try {
      const r = await fetch("/api/site-review/saved", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: naming.trim(), ...payload }),
      });
      if (!r.ok) throw new Error();
      const item: SavedReview = await r.json();
      setList(prev => [item, ...prev]);
      setLoadedId(item.id);
      setNaming(null);
      flash("저장했습니다");
    } catch {
      flash("저장 실패 — 잠시 후 다시 시도하세요");
    } finally {
      setBusy(false);
    }
  };

  const overwrite = async () => {
    if (!payload || !loaded) return;
    if (!confirm(`'${loaded.name}'을(를) 현재 입력으로 덮어쓸까요?`)) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/site-review/saved/${loaded.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!r.ok) throw new Error();
      const item: SavedReview = await r.json();
      setList(prev => [item, ...prev.filter(x => x.id !== item.id)]);
      flash("덮어썼습니다");
    } catch {
      flash("저장 실패 — 잠시 후 다시 시도하세요");
    } finally {
      setBusy(false);
    }
  };

  const rename = async (item: SavedReview) => {
    const name = prompt("새 이름", item.name)?.trim();
    if (!name || name === item.name) return;
    const r = await fetch(`/api/site-review/saved/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    if (r.ok) {
      const next: SavedReview = await r.json();
      setList(prev => prev.map(x => (x.id === next.id ? next : x)));
    }
  };

  const remove = async (item: SavedReview) => {
    if (!confirm(`'${item.name}'을(를) 삭제할까요? 모든 직원의 목록에서 사라집니다.`)) return;
    const r = await fetch(`/api/site-review/saved/${item.id}`, { method: "DELETE" });
    if (r.ok) {
      setList(prev => prev.filter(x => x.id !== item.id));
      if (loadedId === item.id) setLoadedId(null);
    }
  };

  const load = (item: SavedReview) => {
    setLoadedId(item.id);
    setOpen(false);
    onLoad(item);
  };

  return (
    <div className="mb-4">
      {/* 저장 / 불러오기 버튼 줄 */}
      <div className="flex items-center gap-1.5">
        <button
          onClick={() => setOpen(v => !v)}
          className={`flex-1 h-8 rounded-md border text-[12px] font-medium flex items-center justify-center gap-1.5 transition-colors ${
            open ? "border-sky-500 bg-sky-50 text-sky-800" : "border-slate-300 text-slate-700 hover:bg-slate-50"
          }`}
        >
          저장된 부지 {state === "ok" && <span className="text-slate-400 tabular-nums">{list.length}</span>}
          <span className="text-[10px] text-slate-400">{open ? "▲" : "▼"}</span>
        </button>
        <button
          onClick={() => setNaming(naming === null ? (loaded?.name ?? defaultName) : null)}
          disabled={!payload || busy}
          title={payload ? "현재 지번 입력과 설정을 저장" : "필지 조회를 먼저 실행하세요"}
          className="h-8 px-3 rounded-md border border-slate-300 text-[12px] font-medium text-slate-700 hover:bg-slate-50 disabled:text-slate-300 disabled:cursor-not-allowed"
        >
          새로 저장
        </button>
        {loaded && (
          <button
            onClick={overwrite}
            disabled={!payload || busy}
            title={`'${loaded.name}'에 덮어쓰기`}
            className="h-8 px-3 rounded-md border border-slate-300 text-[12px] font-medium text-slate-700 hover:bg-slate-50 disabled:text-slate-300 disabled:cursor-not-allowed"
          >
            덮어쓰기
          </button>
        )}
      </div>

      {loaded && (
        <div className="mt-1.5 text-[11px] text-slate-500 truncate">
          불러온 항목 · <b className="text-slate-700">{loaded.name}</b>
        </div>
      )}
      {msg && <div className="mt-1.5 text-[11px] text-sky-700">{msg}</div>}

      {/* 이름 입력 */}
      {naming !== null && (
        <div className="mt-2 flex gap-1.5">
          <input
            autoFocus
            value={naming}
            onChange={e => setNaming(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter") saveNew();
              if (e.key === "Escape") setNaming(null);
            }}
            placeholder="예) 도학동 김OO 부지"
            className="flex-1 min-w-0 h-8 rounded-md border border-slate-300 px-2.5 text-[12px] focus:outline-none focus:ring-2 focus:ring-sky-500/40 focus:border-sky-500"
          />
          <button
            onClick={saveNew}
            disabled={!naming.trim() || busy}
            className="h-8 px-3 rounded-md bg-[#0b1b33] text-white text-[12px] font-semibold disabled:bg-slate-300"
          >
            저장
          </button>
        </div>
      )}

      {/* 목록 */}
      {open && (
        <div className="mt-2 rounded-md border border-slate-200 overflow-hidden">
          {list.length > 5 && (
            <div className="p-2 border-b border-slate-100 bg-slate-50">
              <input
                value={q}
                onChange={e => setQ(e.target.value)}
                placeholder="이름·지번 검색"
                className="w-full h-7 rounded border border-slate-300 bg-white px-2 text-[12px] focus:outline-none focus:border-sky-500"
              />
            </div>
          )}
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
            {state === "loading" && <div className="px-3 py-3 text-[12px] text-slate-400">불러오는 중…</div>}
            {state === "error" && (
              <div className="px-3 py-3 text-[12px] text-rose-600">
                목록을 불러오지 못했습니다.{" "}
                <button onClick={refresh} className="underline">
                  다시 시도
                </button>
              </div>
            )}
            {state === "ok" && shown.length === 0 && (
              <div className="px-3 py-3 text-[12px] text-slate-400">{list.length ? "검색 결과가 없습니다" : "저장된 부지가 없습니다"}</div>
            )}
            {shown.map(item => (
              <div key={item.id} className={`group px-3 py-2 hover:bg-sky-50/60 ${item.id === loadedId ? "bg-sky-50" : ""}`}>
                <div className="flex items-center gap-2">
                  <button onClick={() => load(item)} className="flex-1 min-w-0 text-left">
                    <div className="text-[12.5px] font-semibold text-slate-800 truncate">{item.name}</div>
                  </button>
                  <div className="flex gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button onClick={() => rename(item)} className="px-1.5 h-6 rounded text-[11px] text-slate-500 hover:bg-slate-200" title="이름 변경">
                      이름
                    </button>
                    <button onClick={() => remove(item)} className="px-1.5 h-6 rounded text-[11px] text-rose-500 hover:bg-rose-100" title="삭제">
                      삭제
                    </button>
                  </div>
                </div>
                <button onClick={() => load(item)} className="block w-full text-left">
                  <div className="text-[11px] text-slate-500 truncate">{item.input_text.replace(/\s*\n\s*/g, " / ")}</div>
                  <div className="text-[10.5px] text-slate-400 tabular-nums mt-0.5">
                    {item.summary && (
                      <>
                        {item.summary.parcels}필지 · {Math.round(item.summary.area).toLocaleString("ko-KR")}㎡ · 가능 {item.summary.ok}/검토 {item.summary.review}/불가 {item.summary.block}
                        {" · "}
                        {item.options?.layout && item.summary.layoutKw !== undefined && (
                          <b className="text-sky-700 font-semibold">
                            배치 {item.summary.layoutKw.toLocaleString("ko-KR", { maximumFractionDigits: 0 })}kW ({item.options.layout.module.label}) ·{" "}
                          </b>
                        )}
                      </>
                    )}
                    {fmtDate(item.updated_at)}
                    {item.created_by && ` · ${item.created_by}`}
                  </div>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
