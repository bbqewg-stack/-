"use client";

import { useEffect, useMemo, useState } from "react";
import { buildSheet } from "@/lib/siteReview/sheet";
import { buildSheetDxf, saveSheetPdf, sheetPreview } from "@/lib/siteReview/sheetOutput";
import type { LayoutResult } from "@/lib/siteReview/autoLayout";
import type { NeighborParcel, ReviewParcel } from "@/lib/siteReview/types";

interface Props {
  parcels: ReviewParcel[];
  neighbors: NeighborParcel[];
  layout: LayoutResult;
  defaultStation: string;
  location: string;
  onClose: () => void;
}

const stamp = () => {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
};

/** 회사 도각 모듈 배치도 — 미리보기 후 PDF(A3) / DXF 저장 */
export default function SheetExport({ parcels, neighbors, layout, defaultStation, location, onClose }: Props) {
  const [station, setStation] = useState(defaultStation);
  const [applied, setApplied] = useState(defaultStation);
  const [preview, setPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState<"" | "pdf" | "dxf">("");
  const [fillModules, setFillModules] = useState(false);

  const sheet = useMemo(
    () => buildSheet({ parcels, neighbors, layout, stationName: applied.trim() || defaultStation, location }),
    [parcels, neighbors, layout, applied, defaultStation, location],
  );

  // 미리보기는 글꼴을 불러온 뒤 그림 (첫 그림에서 글꼴이 빠지지 않게)
  useEffect(() => {
    let alive = true;
    document.fonts.ready.then(() => {
      if (alive) setPreview(sheetPreview(sheet, 1800));
    });
    return () => {
      alive = false;
    };
  }, [sheet]);

  // 이름 입력은 잠시 멈췄을 때 반영
  useEffect(() => {
    const t = setTimeout(() => setApplied(station), 400);
    return () => clearTimeout(t);
  }, [station]);

  const fileBase = `${sheet.stationName.replace(/[\\/:*?"<>|]/g, "")}_모듈배치도_${stamp()}`;

  const savePdf = async () => {
    setSaving("pdf");
    try {
      await saveSheetPdf(sheet, `${fileBase}.pdf`);
    } finally {
      setSaving("");
    }
  };

  const saveDxf = () => {
    setSaving("dxf");
    try {
      const url = URL.createObjectURL(new Blob([buildSheetDxf(sheet, { fillModules })], { type: "application/dxf" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `${fileBase}.dxf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
      setSaving("");
    }
  };

  return (
    <div className="fixed inset-0 z-[3000] bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-6" onClick={onClose}>
      <div className="w-full max-w-[1500px] h-full max-h-[1000px] bg-white rounded-xl shadow-2xl flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="shrink-0 flex items-center gap-3 px-5 py-3 border-b border-slate-200 bg-[#0b1b33] text-white">
          <div className="mr-2">
            <div className="text-[10.5px] font-semibold tracking-[0.16em] text-sky-300/90">DRAWING OUTPUT</div>
            <div className="text-[16px] font-bold tracking-tight">모듈 배치도 출력</div>
          </div>
          <label className="flex items-center gap-2 text-[12.5px] text-slate-300">
            발전소 이름
            <input
              value={station}
              onChange={e => setStation(e.target.value)}
              className="w-64 h-8 rounded-md bg-white/10 ring-1 ring-white/20 px-2.5 text-[13px] text-white focus:outline-none focus:ring-sky-400"
            />
          </label>
          <span className="text-[12px] text-slate-400 tabular-nums">
            축척 A1 1/{sheet.scale.toLocaleString()} · A3 1/{(sheet.scale * 2).toLocaleString()}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={savePdf}
              disabled={!!saving}
              className="h-9 px-4 rounded-md bg-sky-500 hover:bg-sky-400 disabled:bg-white/10 text-white text-[13px] font-semibold"
              title="A3 가로 PDF (인쇄용, 300dpi)"
            >
              {saving === "pdf" ? "PDF 만드는 중…" : "PDF 저장 (A3)"}
            </button>
            <label
              className="h-9 flex items-center gap-1.5 px-2 text-[12px] text-slate-300 cursor-pointer select-none"
              title="CAD 도면의 모듈 안쪽 색 채움 — 켜도 모듈 1장은 블록 1개로 셉니다"
            >
              <input type="checkbox" checked={fillModules} onChange={e => setFillModules(e.target.checked)} className="accent-sky-500" />
              CAD 모듈 색 채움
            </label>
            <button
              onClick={saveDxf}
              disabled={!!saving}
              className="h-9 px-4 rounded-md bg-white/10 hover:bg-white/20 ring-1 ring-white/20 text-white text-[13px] font-semibold"
              title="회사 도각 포함 DXF — 배치도는 실제 TM 좌표(m), 도각은 축척 배율"
            >
              CAD 도면 (DXF)
            </button>
            <button onClick={onClose} className="w-9 h-9 rounded-md hover:bg-white/10 grid place-items-center text-slate-300" aria-label="닫기">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
        </div>
        <div className="flex-1 min-h-0 bg-slate-200 p-5 flex items-center justify-center">
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="모듈 배치도 미리보기" className="max-w-full max-h-full shadow-xl ring-1 ring-black/10 bg-white" />
          ) : (
            <div className="text-[13px] text-slate-500">도면 그리는 중…</div>
          )}
        </div>
        <div className="shrink-0 px-5 py-2 text-[11.5px] text-slate-500 border-t border-slate-200">
          A3로 인쇄해도 도각 비율이 유지됩니다. DXF는 배치도가 실제 TM 좌표에 놓이고(회사 도각은 축척 배율), 모듈 1장이 블록 1개(이름 PV_{layout.options.module.watt}W)라 블록 개수로 수량을 셀 수 있습니다.
        </div>
      </div>
    </div>
  );
}
