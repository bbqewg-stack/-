"use client";

// 지적 위치 보정 창 — 필지 전체를 동서·남북으로 옮겨 위성사진(실제 땅)에 맞춤
import { useState } from "react";
import { describeShift, isZeroShift, type CadShift, type CadShiftSource, type ShiftEstimate } from "@/lib/siteReview/cadastralShift";

/** 이 이상 옮겼으면 지적 불부합 가능성이 높아 경계측량 권고 */
export const SURVEY_WARN_M = 10;

interface Props {
  shift: CadShift;
  source: CadShiftSource;
  status: "idle" | "checking" | "done" | "error";
  estimate?: ShiftEstimate;
  onChange: (s: CadShift) => void;
  onClose: () => void;
  onCompare: () => void;
}

export default function CadShiftPanel({ shift, source, status, estimate, onChange, onClose, onCompare }: Props) {
  // 자동 추정이 확실했던 값만 되돌리기 버튼으로 (애매한 값은 권하지 않음)
  const est = estimate?.shift;
  const estUsable = !!est && !isZeroShift(est) && (est.dx !== shift.dx || est.dy !== shift.dy);

  return (
    <div className="absolute top-14 left-4 z-[520] w-[330px] rounded-lg bg-white shadow-2xl ring-1 ring-black/10 text-[12px] text-slate-700">
      <div className="flex items-center justify-between px-3.5 pt-3">
        <div className="font-semibold text-[13px] text-slate-900">지적 위치 보정</div>
        <button onClick={onClose} className="w-6 h-6 rounded hover:bg-slate-100 text-slate-500" aria-label="닫기">
          ✕
        </button>
      </div>
      <p className="px-3.5 pt-1.5 leading-relaxed text-slate-500">
        국토부 연속지적도는 곳에 따라 위성사진·실제 땅과 수십 m 어긋납니다. 필지를 옮겨 실제 땅 위치에서 경사·음영·배치를 계산합니다.
      </p>

      <ShiftStatus shift={shift} source={source} status={status} estimate={estimate} className="mx-3.5 mt-2.5" />

      <div className="px-3.5 pt-2.5">
        <button
          onClick={onCompare}
          className="w-full h-8 rounded-md bg-[#0b1b33] text-white font-medium hover:bg-[#13294a] flex items-center justify-center gap-1.5"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="3" y="4" width="8" height="16" rx="1" />
            <rect x="13" y="4" width="8" height="16" rx="1" />
          </svg>
          카카오 지적편집도와 겹쳐 확인
        </button>
      </div>

      <ShiftControls shift={shift} onChange={onChange} className="px-3.5 pt-3" />

      <div className="flex gap-1.5 px-3.5 py-3">
        {estUsable && (
          <button onClick={() => onChange(est!)} className="h-7 flex-1 rounded-md bg-amber-500 text-white font-medium hover:bg-amber-600" title="도로 자료로 찾은 값">
            자동 보정값으로 ({describeShift(est!)})
          </button>
        )}
        <button
          onClick={() => onChange({ dx: 0, dy: 0 })}
          disabled={isZeroShift(shift)}
          className="h-7 flex-1 rounded-md bg-slate-100 text-slate-700 font-medium hover:bg-slate-200 disabled:opacity-40"
        >
          원래 위치로
        </button>
      </div>
      <p className="px-3.5 pb-3 -mt-1 text-[10.5px] leading-relaxed text-slate-400">
        옮기면 경사도·자동 배치·음영 지도·DXF가 옮긴 위치 기준으로 다시 계산됩니다. 면적·지목 등 공부 정보는 그대로입니다.
      </p>
    </div>
  );
}

/** 현재 보정값과 근거 + 큰 보정이면 경계측량 권고 */
export function ShiftStatus({
  shift,
  source,
  status,
  estimate,
  className = "",
}: Pick<Props, "shift" | "source" | "status" | "estimate"> & { className?: string }) {
  const big = Math.hypot(shift.dx, shift.dy) >= SURVEY_WARN_M;
  return (
    <div className={className}>
      <div className="rounded-md bg-slate-50 ring-1 ring-slate-200 px-3 py-2">
        <div className="flex items-baseline justify-between">
          <span className="text-slate-500">현재 보정</span>
          <span className={`font-semibold tabular-nums ${isZeroShift(shift) ? "text-slate-700" : "text-amber-700"}`}>{describeShift(shift)}</span>
        </div>
        <div className="mt-1 text-[11px] text-slate-500">
          {status === "checking"
            ? "도로 자료로 어긋남을 확인하는 중…"
            : source === "auto"
              ? `자동 보정 — 지목 '도로' 필지와 실제 도로선이 맞도록 (일치 ${Math.round((estimate?.before ?? 0) * 100)}% → ${Math.round((estimate?.after ?? 0) * 100)}%)`
              : source === "manual"
                ? "직접 맞춘 값 — 부지를 저장하면 함께 저장됩니다"
                : status === "error"
                  ? "도로 자료를 불러오지 못해 자동 확인을 못 했습니다"
                  : (estimate?.reason ?? "보정 없음")}
        </div>
      </div>
      {big && (
        <div className="mt-1.5 rounded-md bg-amber-50 ring-1 ring-amber-200 px-3 py-1.5 text-[11px] leading-relaxed text-amber-800">
          지적도와 실제 땅이 {SURVEY_WARN_M}m 이상 어긋난 곳(지적 불부합 의심)입니다. 실시설계·인허가 전에 <b>경계측량</b>으로 경계를 확정하세요.
        </div>
      )}
    </div>
  );
}

/** 화살표(1·5·10m씩) + 숫자 입력 */
export function ShiftControls({ shift, onChange, className = "" }: { shift: CadShift; onChange: (s: CadShift) => void; className?: string }) {
  const [step, setStep] = useState(1);
  const move = (ex: number, ny: number) => onChange({ dx: shift.dx + ex * step, dy: shift.dy + ny * step });
  const num = (v: string) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : 0);
  return (
    <div className={`flex items-center gap-3 ${className}`}>
      <div className="grid grid-cols-3 gap-1 w-[96px] shrink-0">
        <span />
        <PadButton onClick={() => move(0, 1)} label="북쪽으로">↑</PadButton>
        <span />
        <PadButton onClick={() => move(-1, 0)} label="서쪽으로">←</PadButton>
        <span className="flex items-center justify-center text-[10px] text-slate-400">{step}m</span>
        <PadButton onClick={() => move(1, 0)} label="동쪽으로">→</PadButton>
        <span />
        <PadButton onClick={() => move(0, -1)} label="남쪽으로">↓</PadButton>
        <span />
      </div>
      <div className="flex-1 space-y-1.5">
        <div className="flex gap-1">
          {[1, 5, 10].map(s => (
            <button
              key={s}
              onClick={() => setStep(s)}
              className={`h-6 flex-1 rounded font-medium tabular-nums ${step === s ? "bg-[#0b1b33] text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}
            >
              {s}m씩
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1.5">
          <span className="w-[54px] text-slate-500">동(+)서(−)</span>
          <input
            type="number"
            value={shift.dx}
            onChange={e => onChange({ dx: num(e.target.value), dy: shift.dy })}
            className="h-6 w-full rounded border border-slate-300 px-1.5 tabular-nums"
          />
          <span className="text-slate-400">m</span>
        </label>
        <label className="flex items-center gap-1.5">
          <span className="w-[54px] text-slate-500">북(+)남(−)</span>
          <input
            type="number"
            value={shift.dy}
            onChange={e => onChange({ dx: shift.dx, dy: num(e.target.value) })}
            className="h-6 w-full rounded border border-slate-300 px-1.5 tabular-nums"
          />
          <span className="text-slate-400">m</span>
        </label>
      </div>
    </div>
  );
}

function PadButton({ children, onClick, label }: { children: React.ReactNode; onClick: () => void; label: string }) {
  return (
    <button onClick={onClick} title={label} aria-label={label} className="h-7 rounded bg-slate-100 hover:bg-slate-200 font-semibold text-slate-700">
      {children}
    </button>
  );
}
