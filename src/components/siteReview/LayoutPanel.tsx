"use client";

import { useState } from "react";
import {
  blockGeometry,
  EXCLUDE_COLORS,
  LAYOUT_MODULES,
  parcelKey,
  pitchFor,
  runAutoLayout,
  TERRAIN_MODE_LABEL,
  WATER_JIMOK,
  type LayoutOptions,
  type LayoutResult,
  type TerrainMode,
} from "@/lib/siteReview/autoLayout";
import type { ReviewParcel } from "@/lib/siteReview/types";
import type { ShadeMap } from "@/lib/siteReview/shadeMap";
import { fetchRoads } from "@/lib/siteReview/roads";

export const LAYOUT_PANEL_W = 400;
const NAVY = "#0b1b33";

const fmt = (n: number, d = 0) => n.toLocaleString("ko-KR", { maximumFractionDigits: d, minimumFractionDigits: d });

const MODE_HELP: Record<TerrainMode, string> = {
  plane: "구역마다 깎는 흙과 메우는 흙이 같아지는 평면으로 정지한다고 가정합니다. 계획면의 남북 경사로 줄 간격을 구역마다 하나로 정합니다.",
  terrain: "토목 없이 원래 지형에 설치한다고 가정합니다. 줄마다 뒤쪽 지형의 역경사로 간격을 따로 계산합니다.",
  flat: "경사를 무시한 평지 기준입니다. 비교용으로 쓰세요.",
};

interface Props {
  parcels: ReviewParcel[];
  result: LayoutResult | null;
  onResult: (r: LayoutResult | null) => void;
  /** 배치 조건 — 화면(부지 저장)과 공유 */
  options: LayoutOptions;
  onOptions: (o: LayoutOptions) => void;
  /** 저장된 부지를 불러와 자동으로 배치 중 */
  autoRunning?: boolean;
  onClose: () => void;
  /** 산출물 — 결과가 현재 조건과 같을 때만 활성 */
  onExportSheet: () => void;
  onProposal: () => void;
  /** 일조 분석에서 계산한 부지 음영 지도 (음영 제외용, 없으면 null) */
  shade: ShadeMap | null;
}

export default function LayoutPanel({ parcels, result, onResult, options: o, onOptions, autoRunning, onClose, onExportSheet, onProposal, shade }: Props) {
  const [parcelsOpen, setParcelsOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const busy = running || !!autoRunning;
  const [error, setError] = useState("");
  const set = (p: Partial<LayoutOptions>) => onOptions({ ...o, ...p });
  const isOut = (p: ReviewParcel) => o.excluded.includes(parcelKey(p)) || (o.waterOn && WATER_JIMOK.test(p.landChar?.jimok ?? ""));

  const g = blockGeometry(o);
  const [flatRaw, flatPitch] = pitchFor(o, 0);
  const ready = parcels.some(p => p.status === "done" && p.geometry);
  const stale = result && JSON.stringify(result.options) !== JSON.stringify(o);
  const outputReady = !!result?.blocks.length && !stale && !busy;
  const outputHint = !result?.blocks.length ? "자동 배치를 먼저 실행하세요" : stale ? "조건이 바뀌었습니다 — 다시 배치한 뒤 출력하세요" : "";

  const run = async () => {
    setRunning(true);
    setError("");
    try {
      const roads = o.roadOn ? await fetchRoads(parcels) : [];
      onResult(await runAutoLayout(parcels, o, { shade, roads }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "배치 계산 실패");
    } finally {
      setRunning(false);
    }
  };

  return (
    <div
      className="absolute top-3 bottom-3 right-[54px] z-[600] flex flex-col rounded-lg bg-white shadow-2xl ring-1 ring-black/10 overflow-hidden text-slate-700"
      style={{ width: LAYOUT_PANEL_W }}
    >
      <div className="shrink-0 px-5 pt-4 pb-3.5 text-white" style={{ background: NAVY }}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold tracking-[0.16em] text-sky-300/90">AUTO ARRAY LAYOUT</div>
            <div className="text-[19px] font-bold mt-0.5 tracking-tight">규칙 자동 배치</div>
          </div>
          <div className="flex items-center gap-1.5">
            <button onClick={onClose} className="w-8 h-8 -mr-1.5 rounded hover:bg-white/10 grid place-items-center text-slate-300" aria-label="닫기">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-1.5">
          <button
            onClick={onExportSheet}
            disabled={!outputReady}
            className="h-8 rounded-md bg-sky-500 hover:bg-sky-400 disabled:bg-white/10 disabled:text-slate-400 text-white text-[12.5px] font-semibold"
            title={outputHint || "회사 도각에 맞춘 모듈 배치도 (PDF A3 · CAD DXF)"}
          >
            모듈 배치도 출력
          </button>
          <button
            onClick={onProposal}
            disabled={!outputReady}
            className="h-8 rounded-md bg-white/10 hover:bg-white/20 ring-1 ring-white/20 disabled:ring-0 disabled:text-slate-400 text-white text-[12.5px] font-semibold"
            title={outputHint || "이 배치 결과로 사업제안서 작성 (새 탭)"}
          >
            사업제안서 작성
          </button>
        </div>
        {result && (
          <div className={`mt-3 grid grid-cols-3 gap-px rounded-md overflow-hidden bg-white/10 ring-1 ring-white/10 ${stale ? "opacity-45" : ""}`}>
            <Stat label="설비 용량" value={fmt(result.kw, 2)} unit="kW" />
            <Stat label="모듈" value={fmt(result.modules)} unit="장" />
            <Stat label="블록(스트링)" value={fmt(result.blocks.length)} unit="개" />
          </div>
        )}
        {result && stale && !busy && (
          <div className="mt-1.5 text-[11.5px] text-amber-300">
            예전 결과 ({TERRAIN_MODE_LABEL[result.options.terrain]}
            {result.options.terrain === "plane" && result.options.planeSlope !== null && result.options.planeSlope !== undefined ? ` ${slopeText(result.options.planeSlope)}` : ""}) — 조건이 바뀌었습니다. 아래에서 다시 배치하세요
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        {/* 지형 처리 */}
        <section className="px-5 py-4 border-b border-slate-200">
          <Label>지형 처리</Label>
          <div className="mt-2 grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-1">
            {(["plane", "terrain", "flat"] as TerrainMode[]).map(m => (
              <button
                key={m}
                onClick={() => set({ terrain: m })}
                className={`h-8 rounded text-[12.5px] font-semibold ${o.terrain === m ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}
              >
                {TERRAIN_MODE_LABEL[m]}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[11.5px] leading-relaxed text-slate-500">{MODE_HELP[o.terrain]}</p>
          {o.terrain === "plane" && <PlaneSlopeBox o={o} set={set} result={result} />}
        </section>

        {/* 규칙 */}
        <section className="px-5 py-4 border-b border-slate-200 space-y-2.5">
          <Label>배치 규칙</Label>
          <Row label="모듈">
            <select
              value={o.module.label}
              onChange={e => set({ module: LAYOUT_MODULES.find(m => m.label === e.target.value) ?? o.module })}
              className="h-7 rounded border border-slate-300 px-1.5 text-[12.5px] bg-white"
            >
              {/* 저장 당시 모듈이 지금 목록에 없어도 그대로 보이게 */}
              {!LAYOUT_MODULES.some(m => m.label === o.module.label) && (
                <option value={o.module.label}>
                  {o.module.label} ({o.module.length}×{o.module.width})
                </option>
              )}
              {LAYOUT_MODULES.map(m => (
                <option key={m.label} value={m.label}>
                  {m.label} ({m.length}×{m.width})
                </option>
              ))}
            </select>
          </Row>
          <Row label="블록 구성" hint={`${fmt(g.W * 1000)} × ${fmt(g.L * 1000)}mm`}>
            <span className="text-[12.5px] tabular-nums">
              경사 <Num v={o.rows} onChange={v => set({ rows: v })} min={1} max={6} /> × 좌우 <Num v={o.cols} onChange={v => set({ cols: v })} min={1} max={30} /> ={" "}
              <b>{o.rows * o.cols}장</b>
            </span>
          </Row>
          <Row label="모듈 경사">
            <Num v={o.tilt} onChange={v => set({ tilt: v })} min={0} max={40} unit="°" />
          </Row>
          <Row label="설계 태양 고도" hint="그림자 기준">
            <Num v={o.sunAlt} onChange={v => set({ sunAlt: v })} min={10} max={60} unit="°" />
          </Row>
          <Row label="경계 안쪽 이격">
            <Num v={o.inset} onChange={v => set({ inset: v })} min={0} max={50} step={0.5} unit="m" />
          </Row>
          <Row label="블록 좌우 간격">
            <Num v={o.blockGap} onChange={v => set({ blockGap: v })} min={0} max={3000} step={50} unit="mm" />
          </Row>
          <Row label="간격 올림 단위">
            <Num v={o.pitchStep} onChange={v => set({ pitchStep: v })} min={10} max={1000} step={10} unit="mm" />
          </Row>
          <div className="rounded bg-slate-50 ring-1 ring-slate-200 px-3 py-2 text-[11.5px] text-slate-600 leading-relaxed tabular-nums">
            평지 기준 앞뒤 간격(남측 끝 기준): 투영 깊이 {fmt(g.d * 1000)} + 그림자 {fmt((flatRaw - g.d) * 1000)} = {fmt(flatRaw * 1000)}mm →{" "}
            <b className="text-slate-900">{fmt(flatPitch * 1000)}mm</b>
          </div>
        </section>

        {/* 배치 제외 조건 */}
        <section className="px-5 py-4 border-b border-slate-200 space-y-2">
          <div className="flex items-baseline justify-between">
            <Label>배치 제외 조건</Label>
            <span className="text-[11px] text-slate-400">켠 조건의 구역에는 블록을 놓지 않습니다</span>
          </div>
          <Toggle
            on={o.reverseOn && o.terrain !== "flat"}
            disabled={o.terrain === "flat"}
            onChange={v => set({ reverseOn: v })}
            color={EXCLUDE_COLORS.reverse}
            label="역경사"
            hint={o.terrain === "flat" ? "평지 가정에서는 적용 안 함" : "북쪽으로 내려가는 경사 (약 10m 범위 평균)"}
          >
            <Num v={o.reverseLimit} onChange={v => set({ reverseLimit: v })} min={1} max={45} unit="° 이상" disabled={!o.reverseOn || o.terrain === "flat"} />
          </Toggle>
          <Toggle on={o.steepOn} onChange={v => set({ steepOn: v })} color={EXCLUDE_COLORS.steep} label="급경사" hint="방향 무관 경사 크기 — 개발행위·산지 경사 기준">
            <Num v={o.steepLimit} onChange={v => set({ steepLimit: v })} min={3} max={45} unit="° 이상" disabled={!o.steepOn} />
          </Toggle>
          <Toggle
            on={o.shadeOn}
            onChange={v => set({ shadeOn: v })}
            color={EXCLUDE_COLORS.shade}
            label="음영 손실"
            hint={shade ? "일조 분석 부지 음영 지도(연간 손실) 기준" : "일조 분석에서 부지 음영 지도를 먼저 계산하세요"}
            warn={o.shadeOn && !shade}
          >
            <Num v={o.shadeLimit} onChange={v => set({ shadeLimit: v })} min={1} max={50} unit="% 이상" disabled={!o.shadeOn} />
          </Toggle>
          <Toggle
            on={o.roadOn}
            onChange={v => set({ roadOn: v })}
            color={EXCLUDE_COLORS.road}
            label="실제 도로"
            hint="지목과 무관한 농로·소로·임도 (수치지형도 도로선 폭 + 양옆 여유)"
          >
            <Num v={o.roadMargin} onChange={v => set({ roadMargin: v })} min={0} max={10} step={0.5} unit="m 여유" disabled={!o.roadOn} />
          </Toggle>
          {o.roadOn && (
            <label className="flex items-center gap-2 pl-[42px] -mt-1 text-[11.5px] text-slate-500 cursor-pointer select-none">
              <input type="checkbox" checked={o.roadIgnoreUnpaved} onChange={e => set({ roadIgnoreUnpaved: e.target.checked })} className="accent-[#0b1b33]" />
              <span className="leading-snug">비포장 길(논두렁 길·흙 농로·산길)은 공사 때 없어지는 길로 보고 무시</span>
            </label>
          )}
          <Toggle on={o.waterOn} onChange={v => set({ waterOn: v })} label="공공 지목 필지" hint="도로·구거·하천·제방·유지·철도 지목은 배치에서 뺌" />

          {/* 필지별 포함/제외 */}
          <div className="pt-1">
            <button
              onClick={() => setParcelsOpen(v => !v)}
              className="w-full h-8 px-2.5 rounded-md ring-1 ring-slate-200 hover:bg-slate-50 flex items-center justify-between text-[12.5px] text-slate-700"
            >
              <span>
                필지별 포함 · 제외
                <span className="ml-1.5 text-slate-400 tabular-nums">
                  {parcels.length - parcels.filter(p => isOut(p)).length}/{parcels.length}필지 배치
                </span>
              </span>
              <span className="text-[10px] text-slate-400">{parcelsOpen ? "▲" : "▼"}</span>
            </button>
            {parcelsOpen && (
              <div className="mt-1.5 max-h-56 overflow-y-auto rounded-md ring-1 ring-slate-200 divide-y divide-slate-100">
                {parcels.map(p => {
                  const key = parcelKey(p);
                  const byJimok = o.waterOn && WATER_JIMOK.test(p.landChar?.jimok ?? "");
                  const included = !byJimok && !o.excluded.includes(key);
                  return (
                    <label key={p.id} className={`flex items-center gap-2.5 px-2.5 py-1.5 text-[12px] ${byJimok ? "opacity-50" : "cursor-pointer hover:bg-slate-50"}`}>
                      <input
                        type="checkbox"
                        checked={included}
                        disabled={byJimok}
                        onChange={e =>
                          set({ excluded: e.target.checked ? o.excluded.filter(k => k !== key) : [...o.excluded.filter(k => k !== key), key] })
                        }
                        className="accent-[#0b1b33]"
                      />
                      <span className="flex-1 min-w-0 truncate text-slate-800">
                        {p.region.split(" ").slice(-1)[0]} {p.jibun}
                      </span>
                      <span className="shrink-0 text-slate-500">{p.landChar?.jimok ?? "-"}</span>
                      <span className="shrink-0 w-20 text-right tabular-nums text-slate-500">{fmt(p.landChar?.area ?? 0)}㎡</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <div className="px-5 py-4 border-b border-slate-200">
          <button
            onClick={run}
            disabled={!ready || busy}
            className="w-full h-10 rounded-md bg-[#0b1b33] text-white text-[13px] font-semibold hover:bg-[#13294b] disabled:bg-slate-300"
          >
            {busy ? "배치 계산 중…" : result ? (stale ? "바뀐 조건으로 다시 배치" : "다시 배치") : "자동 배치 실행"}
          </button>
          {!ready && <p className="mt-2 text-[12px] text-slate-500">필지 조회를 먼저 실행하세요.</p>}
          {error && <p className="mt-2 text-[12px] text-rose-600">{error}</p>}
        </div>

        {/* 결과 */}
        {result && (
          <section className="px-5 py-4 space-y-3">
            <Label>결과 · {TERRAIN_MODE_LABEL[result.options.terrain]}</Label>
            {result.warnings.map(w => (
              <div key={w} className="rounded bg-amber-50 ring-1 ring-amber-200 px-3 py-2 text-[12px] text-amber-800">
                {w}
              </div>
            ))}
            {result.zones.map(z => (
              <div key={z.index} className="rounded-md ring-1 ring-slate-200 overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 flex items-baseline justify-between">
                  <b className="text-[13px] text-slate-800">구역 {String.fromCharCode(65 + z.index)}</b>
                  <span className="text-[12px] tabular-nums text-slate-600">
                    {fmt(z.blocks)}블록 · {fmt(z.blocks * result.options.rows * result.options.cols)}장 · {z.rows}줄
                  </span>
                </div>
                <dl className="px-3 py-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[12px] tabular-nums">
                  <dt className="text-slate-500">배치 가능 면적</dt>
                  <dd className="text-right">{fmt(z.area)}㎡</dd>
                  <dt className="text-slate-500">앞뒤 간격</dt>
                  <dd className="text-right font-semibold text-slate-900">
                    {z.pitchMin === z.pitchMax ? `${fmt(z.pitchMin)}mm` : `${fmt(z.pitchMin)}~${fmt(z.pitchMax)}mm`}
                  </dd>
                  {z.planeNs !== undefined && (
                    <>
                      <dt className="text-slate-500">계획면 경사{result.options.planeSlope !== null && result.options.planeSlope !== undefined ? " (지정)" : ""}</dt>
                      <dd className="text-right">
                        {slopeText(-z.planeNs)} · 동서 {Math.abs(z.planeEw ?? 0).toFixed(1)}°
                      </dd>
                      {result.options.planeSlope !== null && result.options.planeSlope !== undefined && z.planeNsAuto !== undefined && (
                        <>
                          <dt className="text-slate-500">자동 계산 경사</dt>
                          <dd className="text-right text-slate-500">{slopeText(-z.planeNsAuto)}</dd>
                        </>
                      )}
                      <dt className="text-slate-500">절토 / 성토</dt>
                      <dd className="text-right">
                        {fmt(z.cut ?? 0)} / {fmt(z.fill ?? 0)}㎥
                      </dd>
                      <dt className="text-slate-500">최대 절토 / 성토 높이</dt>
                      <dd className="text-right">
                        {(z.maxCut ?? 0).toFixed(1)} / {(z.maxFill ?? 0).toFixed(1)}m
                      </dd>
                    </>
                  )}
                </dl>
              </div>
            ))}
            <div className="text-[11.5px] text-slate-500 leading-relaxed space-y-1">
              {result.excluded.reverse > 0 && (
                <ExcludeLine color={EXCLUDE_COLORS.reverse}>
                  역경사 {result.options.reverseLimit}° 이상 제외 {fmt(result.excluded.reverse)}㎡ (약 10m 범위 평균)
                </ExcludeLine>
              )}
              {result.excluded.steep > 0 && (
                <ExcludeLine color={EXCLUDE_COLORS.steep}>
                  경사 {result.options.steepLimit}° 이상 제외 {fmt(result.excluded.steep)}㎡ (약 10m 범위 평균)
                </ExcludeLine>
              )}
              {result.excluded.shade > 0 && (
                <ExcludeLine color={EXCLUDE_COLORS.shade}>
                  음영 손실 {result.options.shadeLimit}% 이상 제외 {fmt(result.excluded.shade)}㎡
                </ExcludeLine>
              )}
              {(result.excluded.road ?? 0) > 0 && (
                <ExcludeLine color={EXCLUDE_COLORS.road}>
                  실제 도로({result.options.roadIgnoreUnpaved ? "포장도로만, " : ""}폭 + 양옆 {result.options.roadMargin}m) 제외 {fmt(result.excluded.road)}㎡ — 수치지형도 기준, 최근 개설 도로는 빠질 수 있음
                </ExcludeLine>
              )}
              {result.excluded.parcels.length > 0 && (
                <p>
                  배치에서 뺀 필지 {result.excluded.parcels.length}곳: {result.excluded.parcels.map(k => k.split(" ").slice(-2).join(" ")).join(", ")}
                </p>
              )}
              <p>
                표고: {result.precise ? "정밀 표고(1:5,000 등고선)" : "30m 지형자료"}
                {result.demRes ? ` · 격자 약 ${result.demRes.toFixed(1)}m` : ""}. 절성토량은 계획면 가정에 따른 개략값입니다.
              </p>
              <p>모듈 각도는 기둥 길이로 수평 기준 {result.options.tilt}°를 유지하고, 블록 앞쪽 높이는 지면 기준으로 같다고 가정했습니다.</p>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function ExcludeLine({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <p>
      <span className="inline-block w-3 h-2.5 rounded-sm align-middle mr-1" style={{ background: color, opacity: 0.75 }} />
      {children}
    </p>
  );
}

/** 제외 조건 한 줄: 켜기/끄기 + 기준값 */
function Toggle({
  on,
  onChange,
  label,
  hint,
  color,
  disabled,
  warn,
  children,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: string;
  color?: string;
  disabled?: boolean;
  warn?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className={`flex items-center gap-2.5 min-h-9 ${disabled ? "opacity-50" : ""}`}>
      <button
        role="switch"
        aria-checked={on}
        onClick={() => !disabled && onChange(!on)}
        disabled={disabled}
        className={`relative w-8 h-[18px] shrink-0 rounded-full transition-colors ${on ? "bg-[#0b1b33]" : "bg-slate-300"} disabled:cursor-not-allowed`}
      >
        <span className={`absolute top-[2px] w-[14px] h-[14px] rounded-full bg-white shadow transition-all ${on ? "left-[16px]" : "left-[2px]"}`} />
      </button>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 text-[12.5px] text-slate-700">
          {color && <span className="w-2.5 h-2.5 rounded-sm" style={{ background: color, opacity: 0.75 }} />}
          {label}
        </div>
        {hint && <div className={`text-[11px] leading-snug ${warn ? "text-amber-700" : "text-slate-400"}`}>{hint}</div>}
      </div>
      {children}
    </div>
  );
}

function Stat({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="bg-[#0b1b33] px-3 py-2">
      <div className="text-[10.5px] text-slate-400">{label}</div>
      <div className="text-[17px] font-bold tabular-nums leading-tight">
        {value}
        <span className="text-[11px] font-medium text-slate-400 ml-0.5">{unit}</span>
      </div>
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <div className="text-[12px] font-bold text-slate-800 tracking-tight">{children}</div>;
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 min-h-7">
      <div className="text-[12.5px] text-slate-600">
        {label}
        {hint && <span className="ml-1.5 text-[11px] text-slate-400">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function Num({ v, onChange, min, max, step = 1, unit, disabled }: { v: number; onChange: (v: number) => void; min: number; max: number; step?: number; unit?: string; disabled?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1">
      <input
        type="number"
        value={v}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onChange={e => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
        }}
        className="w-16 h-7 rounded border border-slate-300 px-1.5 text-right text-[12.5px] tabular-nums focus:outline-none focus:border-sky-500 disabled:bg-slate-50 disabled:text-slate-400"
      />
      {unit && <span className="text-[12px] text-slate-500">{unit}</span>}
    </span>
  );
}

/** 남북 경사 표기 — v: + 남향(북쪽이 높음), − 역경사 */
function slopeText(v: number) {
  if (Math.abs(v) < 0.05) return "평탄 0°";
  return v > 0 ? `남향 ${v.toFixed(1)}°` : `역경사 ${(-v).toFixed(1)}°`;
}

/** 토목 계획면: 계산된 경사 보기 + 남북 경사 직접 지정 */
function PlaneSlopeBox({ o, set, result }: { o: LayoutOptions; set: (p: Partial<LayoutOptions>) => void; result: LayoutResult | null }) {
  const manual = o.planeSlope !== null && o.planeSlope !== undefined;
  // 계산값은 계획면으로 배치한 결과가 있을 때만 (가장 넓은 구역 기준)
  const zones = result && result.options.terrain === "plane" ? result.zones.filter(z => z.planeNsAuto !== undefined || z.planeNs !== undefined) : [];
  const main = [...zones].sort((a, b) => b.area - a.area)[0];
  const autoVal = main ? -(main.planeNsAuto ?? main.planeNs ?? 0) : null;
  const autoRounded = autoVal === null ? 0 : Math.round(autoVal * 10) / 10;
  return (
    <div className="mt-3 rounded-md ring-1 ring-slate-200 bg-slate-50/70 px-3 py-2.5 space-y-2 text-[12px]">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-slate-500">계산된 계획면 경사</span>
        <span className="tabular-nums text-right">
          {autoVal === null ? (
            <span className="text-slate-400">계획면으로 배치하면 표시</span>
          ) : (
            <>
              <b className="text-slate-900">{slopeText(autoVal)}</b>
              {main?.planeEw !== undefined && !manual && <span className="text-slate-500"> · 동서 {Math.abs(main.planeEw).toFixed(1)}°</span>}
              {zones.length > 1 && <span className="text-slate-400"> (가장 넓은 구역)</span>}
            </>
          )}
        </span>
      </div>
      {main && !(result && JSON.stringify(result.options) !== JSON.stringify(o)) && (
        <div className="flex items-baseline justify-between gap-2 text-slate-500">
          <span>절토 / 성토{manual ? " (지정 경사)" : ""}</span>
          <span className="tabular-nums">
            {fmt(main.cut ?? 0)} / {fmt(main.fill ?? 0)}㎥ · 최대 {(main.maxCut ?? 0).toFixed(1)} / {(main.maxFill ?? 0).toFixed(1)}m
          </span>
        </div>
      )}
      <div className="flex items-center gap-1 rounded bg-white ring-1 ring-slate-200 p-0.5">
        <button
          onClick={() => set({ planeSlope: null })}
          className={`flex-1 h-7 rounded text-[12px] font-semibold ${!manual ? "bg-[#0b1b33] text-white" : "text-slate-500 hover:text-slate-800"}`}
        >
          자동 (절성토 균형)
        </button>
        <button
          onClick={() => set({ planeSlope: manual ? o.planeSlope : autoRounded })}
          className={`flex-1 h-7 rounded text-[12px] font-semibold ${manual ? "bg-[#0b1b33] text-white" : "text-slate-500 hover:text-slate-800"}`}
        >
          경사 직접 지정
        </button>
      </div>
      {manual && (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-600">남북 경사</span>
            <span className="flex items-center gap-1.5">
              <span className="text-[11.5px] text-slate-500 tabular-nums">{slopeText(o.planeSlope ?? 0)}</span>
              <Num v={o.planeSlope ?? 0} onChange={v => set({ planeSlope: v })} min={-30} max={30} step={0.5} unit="°" />
            </span>
          </div>
          <p className="text-[11px] leading-snug text-slate-400">
            + 는 북쪽이 높고 남쪽이 낮은 남향, − 는 역경사, 0 은 평탄. 동서 기울기와 높이는 절토·성토가 같아지게 자동으로 맞춥니다.
          </p>
        </div>
      )}
    </div>
  );
}
