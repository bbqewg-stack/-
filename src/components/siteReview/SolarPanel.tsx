"use client";

// 일조·음영 분석 패널 — 지형(정밀 표고) + 수목 가정으로 지점의 일조시간·음영 손실·모듈 입사각을 검토
import { useEffect, useMemo, useRef, useState } from "react";
import {
  analyzeDay,
  analyzeYear,
  buildHorizon,
  fmtClock,
  fmtDuration,
  horizonAt,
  incidenceAngle,
  kstMidnightUtc,
  sampleSurroundings,
  sunPosition,
  type Horizon,
  type HorizonSamples,
} from "@/lib/siteReview/solar";
import type { SunRaysData } from "./sunRaysLayer";

export interface SolarPoint {
  lat: number;
  lng: number;
  label: string;
}

interface Props {
  point: SolarPoint | null;
  picking: boolean;
  onTogglePick: () => void;
  onClose: () => void;
  onRays: (d: SunRaysData | null) => void;
}

type DateKey = "winter" | "spring" | "summer" | "autumn" | "custom";
const PRESETS: { key: Exclude<DateKey, "custom">; label: string; md: [number, number] }[] = [
  { key: "winter", label: "동지", md: [12, 21] },
  { key: "spring", label: "춘분", md: [3, 20] },
  { key: "summer", label: "하지", md: [6, 21] },
  { key: "autumn", label: "추분", md: [9, 23] },
];
const TREE_HEIGHTS = [10, 15, 20, 25];
const NAVY = "#0b1b33";
const AMBER = "#f59e0b";
const SHADE = "#64748b";

const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;

export default function SolarPanel({ point, picking, onTogglePick, onClose, onRays }: Props) {
  const [year] = useState(() => new Date().getFullYear());
  const [dateKey, setDateKey] = useState<DateKey>("winter");
  const [custom, setCustom] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const [tilt, setTilt] = useState(10);
  const [azimuth, setAzimuth] = useState(180);
  const [treeOn, setTreeOn] = useState(false);
  const [treeH, setTreeH] = useState(15);
  const [view, setView] = useState<"chart" | "table">("chart");

  // ── 주변 지형 표본 (지점이 바뀔 때만) ──
  const pointKey = point ? `${point.lat.toFixed(6)},${point.lng.toFixed(6)}` : "";
  const [sampled, setSampled] = useState<{ key: string; s: HorizonSamples | null; error?: boolean }>({ key: "", s: null });
  const [progress, setProgress] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    if (!point) return;
    const id = ++seq.current;
    const key = pointKey;
    sampleSurroundings(point.lat, point.lng, r => id === seq.current && setProgress(r))
      .then(s => id === seq.current && setSampled({ key, s }))
      .catch(() => id === seq.current && setSampled({ key, s: null, error: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pointKey]);
  const samples = sampled.key === pointKey ? sampled.s : null;
  const loading = !!point && sampled.key !== pointKey;
  const failed = !!point && sampled.key === pointKey && sampled.error;

  const ymd: [number, number, number] = useMemo(() => {
    if (dateKey === "custom") {
      const [y, m, d] = custom.split("-").map(Number);
      return [y || year, m || 1, d || 1];
    }
    const p = PRESETS.find(q => q.key === dateKey)!;
    return [year, p.md[0], p.md[1]];
  }, [dateKey, custom, year]);

  const mod = useMemo(() => ({ tilt, azimuth }), [tilt, azimuth]);
  const horizonTerrain = useMemo(() => (samples ? buildHorizon(samples, 0) : null), [samples]);
  const horizon = useMemo(() => (samples ? (treeOn ? buildHorizon(samples, treeH) : horizonTerrain) : null), [samples, treeOn, treeH, horizonTerrain]);

  const day = useMemo(() => (point && horizon ? analyzeDay(point.lat, point.lng, ymd, horizon) : null), [point, horizon, ymd]);
  const annual = useMemo(() => (point && horizon ? analyzeYear(point.lat, point.lng, year, horizon, mod) : null), [point, horizon, year, mod]);
  const annualTerrain = useMemo(
    () => (treeOn && point && horizonTerrain ? analyzeYear(point.lat, point.lng, year, horizonTerrain, mod) : null),
    [treeOn, point, horizonTerrain, year, mod],
  );

  // ── 3D 광선 (30분 간격, 정시 라벨) ──
  useEffect(() => {
    if (!point || !day) return onRays(null);
    const rays = day.steps
      .filter(s => s.min % 30 === 0 && s.alt > 0.5)
      .map(s => ({ alt: s.alt, az: s.az, lit: s.lit, label: s.min % 60 === 0 ? `${s.min / 60}시` : undefined }));
    onRays({ lat: point.lat, lng: point.lng, rays });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [point, day]);

  const dayLabel = dateKey === "custom" ? `${ymd[1]}월 ${ymd[2]}일` : `${PRESETS.find(p => p.key === dateKey)!.label} (${ymd[1]}/${ymd[2]})`;
  const astroMin = day && day.rise !== null && day.set !== null ? day.set - day.rise : 0;

  return (
    <div className="absolute top-3 bottom-3 right-[54px] z-[600] w-[396px] flex flex-col rounded-lg bg-white shadow-2xl ring-1 ring-black/10 overflow-hidden text-slate-700">
      {/* 헤더 */}
      <div className="shrink-0 px-4 pt-3.5 pb-3 text-white" style={{ background: NAVY }}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[10.5px] font-semibold tracking-[0.14em] text-sky-300/90">SOLAR ACCESS ANALYSIS</div>
            <div className="text-[16px] font-bold mt-0.5">일조 · 음영 분석</div>
          </div>
          <button onClick={onClose} className="w-7 h-7 -mr-1 rounded hover:bg-white/10 grid place-items-center text-slate-300" aria-label="닫기">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div className="mt-2.5 flex items-center gap-2">
          <div className="flex-1 min-w-0 rounded-md bg-white/8 ring-1 ring-white/10 px-2.5 py-1.5">
            <div className="text-[10.5px] text-slate-400">분석 지점</div>
            <div className="text-[13px] font-semibold truncate">{point ? point.label : "지점을 선택하세요"}</div>
          </div>
          <button
            onClick={onTogglePick}
            className={`shrink-0 h-[42px] px-3 rounded-md text-[12px] font-semibold ring-1 transition ${
              picking ? "bg-amber-400 text-slate-900 ring-amber-300" : "bg-white/10 text-white ring-white/15 hover:bg-white/15"
            }`}
          >
            {picking ? "선택 취소" : "지점 변경"}
          </button>
        </div>
        {samples && (
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-300 tabular-nums">
            <span>지반고 EL. {samples.h0.toFixed(1)}m</span>
            <span>하늘 조망 {pct(horizon!.svf, 0)}</span>
            <span className={samples.precise ? "text-emerald-300" : "text-amber-300"}>
              {samples.precise ? "● 정밀 표고(1:5,000)" : "● 30m 지형 (참고)"}
            </span>
          </div>
        )}
      </div>

      {/* 조건 설정 */}
      <div className="shrink-0 px-4 py-3 border-b border-slate-200 space-y-2.5 bg-slate-50/70">
        <Row label="검토일">
          <div className="flex rounded-md ring-1 ring-slate-200 bg-white p-0.5">
            {PRESETS.map(p => (
              <Seg key={p.key} active={dateKey === p.key} onClick={() => setDateKey(p.key)}>
                {p.label}
              </Seg>
            ))}
            <Seg active={dateKey === "custom"} onClick={() => setDateKey("custom")}>
              지정
            </Seg>
          </div>
          {dateKey === "custom" && (
            <input
              type="date"
              value={custom}
              onChange={e => setCustom(e.target.value)}
              className="ml-1.5 h-7 rounded-md ring-1 ring-slate-200 bg-white px-1.5 text-[12px] tabular-nums"
            />
          )}
        </Row>
        <Row label="모듈">
          <NumBox label="경사" unit="°" value={tilt} min={0} max={60} onChange={setTilt} />
          <NumBox label="방위" unit="°" value={azimuth} min={90} max={270} onChange={setAzimuth} />
          <span className="text-[11px] text-slate-400 ml-0.5">{azimuthName(azimuth)}</span>
        </Row>
        <Row label="수목">
          <button
            onClick={() => setTreeOn(v => !v)}
            className={`h-7 pl-1 pr-2.5 rounded-full text-[12px] font-medium flex items-center gap-1.5 ring-1 transition ${
              treeOn ? "bg-emerald-600 text-white ring-emerald-600" : "bg-white text-slate-600 ring-slate-200 hover:ring-slate-300"
            }`}
            title="주변 산림의 나무 높이를 지형 위에 더해 음영을 계산합니다 (분석 지점 반경 40m 이내는 제외)"
          >
            <span className={`w-5 h-5 rounded-full grid place-items-center ${treeOn ? "bg-white/20" : "bg-slate-100"}`}>
              <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l6 9h-3.5l4.5 7H13v4h-2v-4H5l4.5-7H6z" /></svg>
            </span>
            수목 높이 반영
          </button>
          {treeOn && (
            <div className="flex rounded-md ring-1 ring-slate-200 bg-white p-0.5 ml-1.5">
              {TREE_HEIGHTS.map(h => (
                <Seg key={h} active={treeH === h} onClick={() => setTreeH(h)}>
                  {h}m
                </Seg>
              ))}
            </div>
          )}
        </Row>
      </div>

      {/* 결과 */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        {!point && (
          <Empty>
            {picking ? (
              <><b className="text-slate-700">분석할 지점을 지도에서 클릭</b>하세요.</>
            ) : (
              <><b className="text-slate-700">지점 변경</b>을 누른 뒤 지도를 클릭하세요.</>
            )}
            <br />
            검토 필지를 조회하면 해당 필지가 기본 지점으로 지정됩니다.
          </Empty>
        )}
        {loading && (
          <Empty>
            <div className="text-[12.5px] font-semibold text-slate-700">주변 지형 분석 중… {Math.round(progress * 100)}%</div>
            <div className="mt-2 h-1.5 w-48 mx-auto rounded-full bg-slate-100 overflow-hidden">
              <div className="h-full bg-sky-500 transition-[width]" style={{ width: `${progress * 100}%` }} />
            </div>
            <div className="mt-2 text-[11px]">반경 10km · 180개 방위의 능선 고도를 계산합니다</div>
          </Empty>
        )}
        {failed && <Empty>지형 자료를 불러오지 못했습니다. 잠시 후 다시 시도하세요.</Empty>}

        {day && annual && horizon && horizonTerrain && point && (
          <div className="px-4 py-3.5 space-y-4">
            {/* KPI */}
            <div className="grid grid-cols-2 gap-2">
              <Kpi
                label="연간 음영 손실"
                sub="모듈면 일사량 기준"
                value={pct(annual.totalLoss)}
                badge={lossGrade(annual.totalLoss)}
                note={annualTerrain ? `지형만 ${pct(annualTerrain.totalLoss)}` : undefined}
              />
              <Kpi label="직달 일사 손실" sub="직사광 차단 비율" value={pct(annual.beamLoss)} note={annualTerrain ? `지형만 ${pct(annualTerrain.beamLoss)}` : undefined} />
              <Kpi
                label={`${dayLabel} 일조`}
                sub={`가조시간 ${fmtDuration(astroMin)}`}
                value={fmtDuration(day.litMinutes)}
                note={`연속 최장 ${fmtDuration(day.longestRun)}`}
              />
              <Kpi
                label="경사면 일사 이득"
                sub={`수평면 대비 · ${tilt}° ${azimuthName(azimuth)}`}
                value={`${annual.tiltGain >= 1 ? "+" : ""}${pct(annual.tiltGain - 1)}`}
                note={`연 ${Math.round(annual.poaShaded).toLocaleString()} kWh/㎡ (맑은 날)`}
              />
            </div>

            {/* 일출·일몰 */}
            <div className="grid grid-cols-4 rounded-md ring-1 ring-slate-200 divide-x divide-slate-200 text-center">
              <Clock label="일출" value={fmtClock(day.rise)} />
              <Clock label="첫 일조" value={fmtClock(day.firstLit)} strong />
              <Clock label="마지막 일조" value={fmtClock(day.lastLit)} strong />
              <Clock label="일몰" value={fmtClock(day.set)} />
            </div>

            {/* 태양 궤적도 */}
            <Section title="태양 궤적 · 주변 지평선" right={<Legend tree={treeOn} />}>
              <SunPathDiagram lat={point.lat} lng={point.lng} year={year} terrain={horizonTerrain} canopy={treeOn ? horizon : null} day={day} />
            </Section>

            {/* 월별 */}
            <Section
              title="월별 음영 손실률"
              right={
                <div className="flex rounded ring-1 ring-slate-200 p-0.5">
                  <Seg small active={view === "chart"} onClick={() => setView("chart")}>그래프</Seg>
                  <Seg small active={view === "table"} onClick={() => setView("table")}>표</Seg>
                </div>
              }
            >
              {view === "chart" ? <MonthlyBars months={annual.months} /> : <MonthlyTable months={annual.months} />}
            </Section>

            {/* 시간대별 */}
            <Section title={`시간대별 태양 위치 · 입사각 (${dayLabel})`}>
              <HourlyTable lat={point.lat} lng={point.lng} ymd={ymd} terrain={horizonTerrain} canopy={treeOn ? horizon : null} mod={mod} />
            </Section>

            {/* 산정 기준 */}
            <div className="rounded-md bg-slate-50 ring-1 ring-slate-200 px-3 py-2.5 text-[11px] leading-[1.65] text-slate-500">
              <div className="font-semibold text-slate-600 mb-0.5">산정 기준</div>
              · 태양 위치: NOAA 천문 알고리즘 (대기 굴절 보정)
              <br />· 지평선: 반경 3km 정밀 표고 + 10km 광역 지형, 지구 곡률 반영
              <br />· 일사량: 맑은 날 모델(직달·산란·지면반사), 10분 간격 연간 계산
              {treeOn && <><br />· 수목: 분석 지점 40m 밖 지표에 {treeH}m 일괄 가산 (보수적 가정)</>}
              <br />· <b className="text-slate-600">건물·구조물은 반영되지 않습니다.</b> 실제 발전량은 기상 조건에 따라 달라집니다.
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ───────────────────────── 하위 요소 ─────────────────────────

function azimuthName(az: number) {
  const names = ["정북", "북동", "정동", "남동", "정남", "남서", "정서", "북서"];
  if (az === 180) return "정남";
  const i = Math.round((((az % 360) + 360) % 360) / 45) % 8;
  const d = az - 180;
  return `${names[i]} (남${d > 0 ? "서" : "동"} ${Math.abs(d)}°)`;
}

function lossGrade(v: number) {
  if (v < 0.03) return { text: "양호", cls: "bg-emerald-50 text-emerald-700 ring-emerald-200", icon: "✓" };
  if (v < 0.08) return { text: "보통", cls: "bg-amber-50 text-amber-700 ring-amber-200", icon: "!" };
  return { text: "주의", cls: "bg-rose-50 text-rose-700 ring-rose-200", icon: "▲" };
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center">
      <div className="w-11 shrink-0 text-[11.5px] font-semibold text-slate-500">{label}</div>
      <div className="flex items-center flex-wrap gap-y-1">{children}</div>
    </div>
  );
}

function Seg({ active, onClick, children, small }: { active: boolean; onClick: () => void; children: React.ReactNode; small?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={`${small ? "h-5 px-1.5 text-[11px]" : "h-6 px-2 text-[12px]"} rounded font-medium tabular-nums transition ${
        active ? "text-white" : "text-slate-600 hover:bg-slate-100"
      }`}
      style={active ? { background: NAVY } : undefined}
    >
      {children}
    </button>
  );
}

function NumBox({ label, unit, value, min, max, onChange }: { label: string; unit: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <label className="h-7 mr-1.5 flex items-center rounded-md ring-1 ring-slate-200 bg-white pl-2 pr-1.5 text-[12px] focus-within:ring-sky-400">
      <span className="text-slate-400 mr-1">{label}</span>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        onChange={e => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, Math.round(v))));
        }}
        className="w-9 text-right font-semibold text-slate-800 tabular-nums outline-none bg-transparent"
      />
      <span className="text-slate-400">{unit}</span>
    </label>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="px-6 py-14 text-center text-[12px] leading-relaxed text-slate-400">{children}</div>;
}

function Kpi({ label, sub, value, note, badge }: { label: string; sub: string; value: string; note?: string; badge?: { text: string; cls: string; icon: string } }) {
  return (
    <div className="rounded-md ring-1 ring-slate-200 px-3 py-2.5">
      <div className="flex items-center justify-between gap-1">
        <div className="text-[11.5px] font-semibold text-slate-600 truncate">{label}</div>
        {badge && (
          <span className={`shrink-0 rounded px-1.5 py-px text-[10.5px] font-semibold ring-1 ${badge.cls}`}>
            {badge.icon} {badge.text}
          </span>
        )}
      </div>
      <div className="text-[21px] font-bold text-slate-900 tabular-nums leading-tight mt-1">{value}</div>
      <div className="text-[10.5px] text-slate-400 mt-0.5 truncate">{sub}</div>
      {note && <div className="text-[10.5px] text-slate-500 tabular-nums truncate">{note}</div>}
    </div>
  );
}

function Clock({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="py-2">
      <div className="text-[10.5px] text-slate-400">{label}</div>
      <div className={`text-[13.5px] tabular-nums ${strong ? "font-bold text-slate-900" : "font-medium text-slate-600"}`}>{value}</div>
    </div>
  );
}

function Section({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section>
      <div className="flex items-center justify-between mb-1.5">
        <h3 className="text-[12.5px] font-bold text-slate-800">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

function Legend({ tree }: { tree: boolean }) {
  const item = (sw: React.ReactNode, t: string) => (
    <span className="flex items-center gap-1">
      {sw}
      {t}
    </span>
  );
  return (
    <div className="flex items-center gap-2 text-[10.5px] text-slate-500">
      {item(<span className="w-3 h-[3px] rounded" style={{ background: AMBER }} />, "일조")}
      {item(<span className="w-3 h-[3px] rounded" style={{ background: SHADE }} />, "가림")}
      {item(<span className="w-2.5 h-2.5 rounded-sm bg-slate-600" />, "지형")}
      {tree && item(<span className="w-2.5 h-2.5 rounded-sm bg-emerald-500/60" />, "수목")}
    </div>
  );
}

// 태양 궤적도: 가로 = 방위(동→남→서), 세로 = 고도
const SP = { w: 364, h: 190, l: 26, r: 6, t: 8, b: 20, az0: 45, az1: 315, alt1: 80 };
const sx = (az: number) => SP.l + ((az - SP.az0) / (SP.az1 - SP.az0)) * (SP.w - SP.l - SP.r);
const sy = (alt: number) => SP.t + (1 - Math.max(0, alt) / SP.alt1) * (SP.h - SP.t - SP.b);

function SunPathDiagram({
  lat, lng, year, terrain, canopy, day,
}: {
  lat: number; lng: number; year: number; terrain: Horizon; canopy: Horizon | null; day: ReturnType<typeof analyzeDay>;
}) {
  const refs = useMemo(
    () =>
      ([[12, 21, "동지"], [3, 20, "춘추분"], [6, 21, "하지"]] as const).map(([m, d, name]) => {
        const t0 = kstMidnightUtc(year, m, d);
        const pts: string[] = [];
        let labelAt: { x: number; y: number } | null = null;
        for (let min = 0; min <= 1440; min += 10) {
          const s = sunPosition(t0 + min * 60000, lat, lng);
          if (s.alt <= 0 || s.az < SP.az0 || s.az > SP.az1) continue;
          pts.push(`${sx(s.az).toFixed(1)},${sy(s.alt).toFixed(1)}`);
          if (min === 720) labelAt = { x: sx(s.az), y: sy(s.alt) };
        }
        return { name, d: pts.join(" "), labelAt };
      }),
    [lat, lng, year],
  );

  const silhouette = (h: Horizon) => {
    const pts = [`${sx(SP.az0)},${sy(0)}`];
    for (let az = SP.az0; az <= SP.az1; az += 2) pts.push(`${sx(az).toFixed(1)},${sy(Math.min(SP.alt1, horizonAt(h, az))).toFixed(1)}`);
    pts.push(`${sx(SP.az1)},${sy(0)}`);
    return pts.join(" ");
  };

  // 선택일 궤적을 일조/가림 구간으로 분할
  const runs: { lit: boolean; pts: string }[] = [];
  let cur: { lit: boolean; pts: string[] } | null = null;
  for (const s of day.steps) {
    if (s.az < SP.az0 || s.az > SP.az1) continue;
    const p = `${sx(s.az).toFixed(1)},${sy(s.alt).toFixed(1)}`;
    if (!cur || cur.lit !== s.lit) {
      if (cur) runs.push({ lit: cur.lit, pts: [...cur.pts, p].join(" ") });
      cur = { lit: s.lit, pts: [p] };
    } else cur.pts.push(p);
  }
  if (cur) runs.push({ lit: cur.lit, pts: cur.pts.join(" ") });
  const hours = day.steps.filter(s => s.min % 60 === 0 && s.az >= SP.az0 && s.az <= SP.az1 && s.alt > 0);

  return (
    <svg viewBox={`0 0 ${SP.w} ${SP.h}`} className="w-full block rounded-md bg-gradient-to-b from-sky-50 to-white ring-1 ring-slate-200">
      {[20, 40, 60, 80].map(a => (
        <g key={a}>
          <line x1={SP.l} x2={SP.w - SP.r} y1={sy(a)} y2={sy(a)} stroke="#e2e8f0" strokeWidth={1} />
          <text x={SP.l - 4} y={sy(a) + 3} textAnchor="end" fontSize={9} fill="#94a3b8">{a}°</text>
        </g>
      ))}
      {[90, 135, 180, 225, 270].map(az => (
        <g key={az}>
          <line x1={sx(az)} x2={sx(az)} y1={SP.t} y2={sy(0)} stroke={az === 180 ? "#cbd5e1" : "#eef2f6"} strokeWidth={1} />
          <text x={sx(az)} y={SP.h - 6} textAnchor="middle" fontSize={9.5} fill="#64748b" fontWeight={az === 180 ? 700 : 400}>
            {{ 90: "동", 135: "남동", 180: "남", 225: "남서", 270: "서" }[az]}
          </text>
        </g>
      ))}
      {refs.map(r => (
        <g key={r.name}>
          <polyline points={r.d} fill="none" stroke="#cbd5e1" strokeWidth={1} strokeDasharray="3 3" />
          {r.labelAt && (
            <text x={r.labelAt.x} y={r.labelAt.y - 4} textAnchor="middle" fontSize={8.5} fill="#94a3b8">{r.name}</text>
          )}
        </g>
      ))}
      {canopy && <polygon points={silhouette(canopy)} fill="#10b981" fillOpacity={0.45} />}
      <polygon points={silhouette(terrain)} fill="#475569" fillOpacity={0.92} />
      <line x1={SP.l} x2={SP.w - SP.r} y1={sy(0)} y2={sy(0)} stroke="#334155" strokeWidth={1} />
      {runs.map((r, i) => (
        <polyline key={i} points={r.pts} fill="none" stroke={r.lit ? AMBER : SHADE} strokeWidth={2.5} strokeLinecap="round" strokeDasharray={r.lit ? undefined : "4 3"} />
      ))}
      {hours.map(s => (
        <g key={s.min}>
          <circle cx={sx(s.az)} cy={sy(s.alt)} r={3.2} fill="#fff" stroke={s.lit ? AMBER : SHADE} strokeWidth={1.6}>
            <title>{`${s.min / 60}시 · 고도 ${s.alt.toFixed(1)}° · 방위 ${s.az.toFixed(0)}° · ${s.lit ? "일조" : "가림"}`}</title>
          </circle>
          <text x={sx(s.az)} y={sy(s.alt) - 6} textAnchor="middle" fontSize={8.5} fontWeight={600} fill="#334155">{s.min / 60}</text>
        </g>
      ))}
    </svg>
  );
}

function MonthlyBars({ months }: { months: ReturnType<typeof analyzeYear>["months"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 364, H = 150, l = 30, r = 4, t = 10, b = 20;
  const max = Math.max(0.05, Math.ceil((Math.max(...months.map(m => m.totalLoss)) * 100) / 5) * 0.05);
  const bw = (W - l - r) / 12;
  const y = (v: number) => t + (1 - v / max) * (H - t - b);
  const ticks = [0, max / 2, max];
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full block" onMouseLeave={() => setHover(null)}>
        {ticks.map(v => (
          <g key={v}>
            <line x1={l} x2={W - r} y1={y(v)} y2={y(v)} stroke={v === 0 ? "#94a3b8" : "#e2e8f0"} strokeWidth={1} />
            <text x={l - 4} y={y(v) + 3} textAnchor="end" fontSize={9} fill="#94a3b8">{(v * 100).toFixed(0)}%</text>
          </g>
        ))}
        {months.map((m, i) => {
          const x = l + i * bw + 3, w = bw - 6, top = y(m.totalLoss), h = Math.max(0, y(0) - top);
          const rr = Math.min(4, h, w / 2);
          return (
            <g key={i} onMouseEnter={() => setHover(i)}>
              <rect x={l + i * bw} y={t} width={bw} height={H - t - b} fill="transparent" />
              {h > 0 && (
                <path
                  d={`M${x},${y(0)} V${top + rr} Q${x},${top} ${x + rr},${top} H${x + w - rr} Q${x + w},${top} ${x + w},${top + rr} V${y(0)} Z`}
                  fill={hover === i ? "#0369a1" : "#0ea5e9"}
                />
              )}
              <text x={x + w / 2} y={H - 6} textAnchor="middle" fontSize={9} fill="#64748b">{i + 1}월</text>
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div
          className="absolute pointer-events-none rounded-md bg-slate-900 text-white text-[11px] px-2.5 py-1.5 shadow-lg tabular-nums whitespace-nowrap"
          style={{ left: `${((l + (hover + 0.5) * bw) / W) * 100}%`, top: 0, transform: `translateX(${hover > 8 ? "-100%" : hover < 3 ? "0" : "-50%"})` }}
        >
          <div className="font-semibold">{hover + 1}월</div>
          <div>전체 손실 {pct(months[hover].totalLoss)} · 직달 {pct(months[hover].beamLoss)}</div>
          <div className="text-slate-300">일조 {months[hover].litHours.toFixed(1)}h / 가조 {months[hover].astroHours.toFixed(1)}h (일 평균)</div>
        </div>
      )}
    </div>
  );
}

function MonthlyTable({ months }: { months: ReturnType<typeof analyzeYear>["months"] }) {
  return (
    <table className="w-full text-[11.5px] tabular-nums">
      <thead>
        <tr className="text-slate-500 border-b border-slate-200">
          <th className="py-1 text-left font-medium">월</th>
          <th className="py-1 text-right font-medium">일조/가조(h)</th>
          <th className="py-1 text-right font-medium">직달 손실</th>
          <th className="py-1 text-right font-medium">전체 손실</th>
        </tr>
      </thead>
      <tbody>
        {months.map((m, i) => (
          <tr key={i} className="border-b border-slate-100">
            <td className="py-[3px]">{i + 1}월</td>
            <td className="py-[3px] text-right">{m.litHours.toFixed(1)} / {m.astroHours.toFixed(1)}</td>
            <td className="py-[3px] text-right">{pct(m.beamLoss)}</td>
            <td className="py-[3px] text-right font-semibold text-slate-800">{pct(m.totalLoss)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function HourlyTable({
  lat, lng, ymd, terrain, canopy, mod,
}: {
  lat: number; lng: number; ymd: [number, number, number]; terrain: Horizon; canopy: Horizon | null; mod: { tilt: number; azimuth: number };
}) {
  const t0 = kstMidnightUtc(...ymd);
  const rows = [];
  for (let h = 5; h <= 20; h++) {
    const s = sunPosition(t0 + h * 3600000, lat, lng);
    if (s.alt <= 0) continue;
    const ht = horizonAt(terrain, s.az), hc = canopy ? horizonAt(canopy, s.az) : ht;
    const state = s.alt > Math.max(ht, hc) ? "lit" : s.alt > ht ? "tree" : "terrain";
    const inc = incidenceAngle(s, mod);
    rows.push({ h, s, hz: Math.max(ht, hc), state, inc });
  }
  return (
    <table className="w-full text-[11.5px] tabular-nums">
      <thead>
        <tr className="text-slate-500 border-b border-slate-200">
          <th className="py-1 text-left font-medium">시각</th>
          <th className="py-1 text-right font-medium">고도</th>
          <th className="py-1 text-right font-medium">방위</th>
          <th className="py-1 text-right font-medium" title="해당 방위의 주변 능선(수목 포함 시 수목) 고도각">지평선</th>
          <th className="py-1 text-right font-medium" title="모듈 면의 법선과 태양 광선이 이루는 각 — 0°에 가까울수록 발전에 유리">입사각</th>
          <th className="py-1 text-right font-medium">일조</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(r => (
          <tr key={r.h} className="border-b border-slate-100">
            <td className="py-[3px]">{String(r.h).padStart(2, "0")}:00</td>
            <td className="py-[3px] text-right">{r.s.alt.toFixed(1)}°</td>
            <td className="py-[3px] text-right">{r.s.az.toFixed(0)}°</td>
            <td className="py-[3px] text-right text-slate-500">{r.hz.toFixed(1)}°</td>
            <td className={`py-[3px] text-right ${r.inc >= 90 ? "text-slate-400" : ""}`}>{r.inc >= 90 ? "후면" : `${r.inc.toFixed(0)}°`}</td>
            <td className="py-[3px] text-right">
              {r.state === "lit" ? (
                <span className="text-amber-600 font-semibold">● 일조</span>
              ) : r.state === "tree" ? (
                <span className="text-emerald-700">▲ 수목</span>
              ) : (
                <span className="text-slate-500">▲ 지형</span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
