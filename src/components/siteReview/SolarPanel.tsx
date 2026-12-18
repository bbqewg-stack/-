"use client";

// 일조·음영 분석 패널 — 지형(정밀 표고) + 수목 가정으로 지점의 일조시간·음영 손실·모듈 입사각을 검토
import { useEffect, useMemo, useRef, useState } from "react";
import {
  analyzeDay,
  analyzeYear,
  buildHorizon,
  buildRemarks,
  fmtClock,
  fmtDuration,
  horizonAt,
  hourlyRows,
  kstMidnightUtc,
  lossGradeOf,
  moduleAzimuthLabel,
  sampleSurroundings,
  sunPosition,
  PERFORMANCE_RATIO,
  type AnnualResult,
  type Horizon,
  type HorizonSamples,
  type HourlyRow,
  type MonthlyWeather,
} from "@/lib/siteReview/solar";
import { computeShadeMap, LOSS_CLASSES, shadeImage, WINTER_CLASSES, type ShadeMap, type ShadeMetric } from "@/lib/siteReview/shadeMap";
import type { ForestMask } from "@/lib/siteReview/forest";
import type { MapOverlay, ReviewParcel } from "@/lib/siteReview/types";
import type { SunRaysData } from "./sunRaysLayer";

export interface SolarPoint {
  lat: number;
  lng: number;
  label: string;
}

/** 패널 폭(px) — 지도 툴바·3D 캡처 영역 계산에 사용 */
export const SOLAR_PANEL_W = 480;

interface Props {
  point: SolarPoint | null;
  picking: boolean;
  onTogglePick: () => void;
  onClose: () => void;
  onRays: (d: SunRaysData | null) => void;
  capture3d: () => Promise<{ data: string; w: number; h: number } | null>;
  /** 부지 음영 지도 대상 (조회 완료 필지) */
  siteParcels: ReviewParcel[];
  /** 음영 지도 이미지 + 지도 툴팁·범례용 결과 */
  onOverlays: (o: MapOverlay[], shade: { map: ShadeMap; metric: ShadeMetric } | null) => void;
  /** 3D 지도를 부지 전체가 보이게 */
  onFitSite: () => void;
  /** 주변 임야 위치 (수목 적용 범위) */
  forest: ForestMask | null;
}

type DateKey = "winter" | "spring" | "summer" | "autumn" | "custom";
const PRESETS: { key: Exclude<DateKey, "custom">; label: string; md: [number, number] }[] = [
  { key: "winter", label: "동지", md: [12, 21] },
  { key: "spring", label: "춘분", md: [3, 20] },
  { key: "summer", label: "하지", md: [6, 21] },
  { key: "autumn", label: "추분", md: [9, 23] },
];
const TREE_HEIGHTS = [10, 15, 20, 25];
const AZ_PRESETS = [
  { v: 135, label: "남동" },
  { v: 180, label: "정남" },
  { v: 225, label: "남서" },
];
const NAVY = "#0b1b33";
const AMBER = "#f59e0b";
const SHADE = "#64748b";

const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;

export default function SolarPanel({ point, picking, onTogglePick, onClose, onRays, capture3d, siteParcels, onOverlays, onFitSite, forest }: Props) {
  const [year] = useState(() => new Date().getFullYear());
  const [dateKey, setDateKey] = useState<DateKey>("winter");
  const [custom, setCustom] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const [tilt, setTilt] = useState(10);
  const [azimuth, setAzimuth] = useState(180);
  const [treeOn, setTreeOn] = useState(false);
  const [treeH, setTreeH] = useState(20); // 국내 산림 성숙림 평균 수고 약 20m
  const [view, setView] = useState<"chart" | "table">("chart");
  const [exporting, setExporting] = useState(false);
  const sunPathRef = useRef<SVGSVGElement>(null);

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

  // ── 위성 기상자료 (월평균 일사량) — 실패 시 맑은 날 기준으로 계산 ──
  const wKey = point ? `${point.lat.toFixed(2)},${point.lng.toFixed(2)}` : "";
  const [wx, setWx] = useState<{ key: string; w: MonthlyWeather | null }>({ key: "", w: null });
  useEffect(() => {
    if (!wKey) return;
    let cancelled = false;
    const [la, lo] = wKey.split(",");
    fetch(`/api/site-review/irradiance?lat=${la}&lng=${lo}`)
      .then(r => r.json())
      .then(d => !cancelled && setWx({ key: wKey, w: d.ok ? { ghi: d.ghi, dhi: d.dhi, source: d.source, period: d.period } : null }))
      .catch(() => !cancelled && setWx({ key: wKey, w: null }));
    return () => {
      cancelled = true;
    };
  }, [wKey]);
  const weather = wx.key === wKey ? wx.w : null;
  const weatherLoading = !!wKey && wx.key !== wKey;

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
  const horizon = useMemo(
    () => (samples ? (treeOn ? buildHorizon(samples, treeH, forest) : horizonTerrain) : null),
    [samples, treeOn, treeH, horizonTerrain, forest],
  );

  const day = useMemo(() => (point && horizon ? analyzeDay(point.lat, point.lng, ymd, horizon) : null), [point, horizon, ymd]);
  const annual = useMemo(
    () => (point && horizon ? analyzeYear(point.lat, point.lng, year, horizon, mod, 10, weather) : null),
    [point, horizon, year, mod, weather],
  );
  const annualTerrain = useMemo(
    () => (treeOn && point && horizonTerrain ? analyzeYear(point.lat, point.lng, year, horizonTerrain, mod, 10, weather) : null),
    [treeOn, point, horizonTerrain, year, mod, weather],
  );

  // ── 부지 음영 지도 (요청 시 계산, 조건이 바뀌면 다시 계산) ──
  const [shadeOn, setShadeOn] = useState(false);
  const [metric, setMetric] = useState<ShadeMetric>("winter");
  const shadeKey =
    shadeOn && !weatherLoading && siteParcels.length
      ? `${siteParcels.map(p => p.id).join(",")}|${treeOn ? treeH : 0}|${tilt}|${azimuth}|${weather ? 1 : 0}|${forest ? `${forest.x0},${forest.y0},${forest.w},${forest.h},${forest.forestCount}` : "-"}`
      : "";
  const [shade, setShade] = useState<{ key: string; map: ShadeMap | null; error?: boolean }>({ key: "", map: null });
  const [prog, setProg] = useState({ key: "", r: 0 });
  useEffect(() => {
    if (!shadeKey) return;
    const ac = new AbortController();
    const key = shadeKey;
    computeShadeMap({ parcels: siteParcels, year, mod, treeH: treeOn ? treeH : 0, weather, forest, onProgress: r => setProg({ key, r }), signal: ac.signal })
      .then(map => setShade({ key: shadeKey, map }))
      .catch(e => {
        if ((e as Error).name !== "AbortError") setShade({ key: shadeKey, map: null, error: true });
      });
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shadeKey]);
  const shadeMap = shade.key === shadeKey ? shade.map : null;
  const shadeProgress = prog.key === shadeKey ? prog.r : 0;
  const shadeBusy = !!shadeKey && shade.key !== shadeKey;
  const shadeFailed = !!shadeKey && shade.key === shadeKey && !!shade.error;
  useEffect(() => {
    onOverlays(
      shadeMap ? shadeMap.layers.map((l, i) => ({ id: `shade-${i}`, url: shadeImage(l, metric), bounds: l.bounds, opacity: 0.86 })) : [],
      shadeMap ? { map: shadeMap, metric } : null,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shadeMap, metric]);
  const hourly = useMemo(
    () => (point && horizonTerrain ? hourlyRows(point.lat, point.lng, ymd, horizonTerrain, treeOn ? horizon : null, mod) : []),
    [point, ymd, horizonTerrain, horizon, treeOn, mod],
  );

  const dayLabel = dateKey === "custom" ? `${ymd[1]}월 ${ymd[2]}일` : `${PRESETS.find(p => p.key === dateKey)!.label}(${ymd[1]}/${ymd[2]})`;
  const remarks = useMemo(
    () => (annual && day ? buildRemarks({ annual, annualTerrain, day, dayLabel, treeOn, treeH, mod }) : []),
    [annual, annualTerrain, day, dayLabel, treeOn, treeH, mod],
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

  const astroMin = day && day.rise !== null && day.set !== null ? day.set - day.rise : 0;
  const ready = !!(day && annual && horizon && horizonTerrain && point && samples);

  const exportPpt = async () => {
    if (!ready || exporting) return;
    setExporting(true);
    try {
      const { exportSolarPptx, svgToPng } = await import("@/lib/siteReview/solarReport");
      const [mapImage, sunPathImage] = await Promise.all([
        capture3d().catch(() => null),
        sunPathRef.current ? svgToPng(sunPathRef.current).catch(() => null) : Promise.resolve(null),
      ]);
      await exportSolarPptx({
        pointLabel: point!.label,
        lat: point!.lat,
        lng: point!.lng,
        h0: samples!.h0,
        precise: samples!.precise,
        svf: horizon!.svf,
        dateLabel: dayLabel,
        tilt,
        azimuth,
        azimuthLabel: moduleAzimuthLabel(azimuth),
        treeOn,
        treeH,
        treeBasis: forest ? `주변 임야 필지 ${forest.forestCount}곳 (조회 범위 밖은 임야 가정)` : "분석 지점 40m 밖 전체",
        annual: annual!,
        annualTerrain,
        day: day!,
        hourly,
        remarks,
        mapImage,
        sunPathImage,
        weather,
        shade: shadeMap ? { stats: shadeMap.stats, cellM: shadeMap.cellM, cells: shadeMap.cells, metric } : null,
      });
    } catch (e) {
      console.error(e);
      alert("보고서를 만들지 못했습니다. 잠시 후 다시 시도하세요.");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      className="absolute top-3 bottom-3 right-[54px] z-[600] flex flex-col rounded-lg bg-white shadow-2xl ring-1 ring-black/10 overflow-hidden text-slate-700"
      style={{ width: SOLAR_PANEL_W }}
    >
      {/* 헤더 */}
      <div className="shrink-0 px-5 pt-4 pb-3.5 text-white" style={{ background: NAVY }}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold tracking-[0.16em] text-sky-300/90">SOLAR ACCESS ANALYSIS</div>
            <div className="text-[19px] font-bold mt-0.5 tracking-tight">일조 · 음영 분석</div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={exportPpt}
              disabled={!ready || exporting}
              className="h-8 px-3 rounded-md bg-sky-500 hover:bg-sky-400 disabled:bg-white/10 disabled:text-slate-400 text-white text-[12.5px] font-semibold flex items-center gap-1.5 transition"
              title="분석 결과를 발표·인쇄용 PowerPoint(3장)로 저장합니다"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="4" width="18" height="13" rx="1.5" />
                <path d="M8 21h8M12 17v4M7 13l3-3 2 2 4-4" />
              </svg>
              {exporting ? "생성 중…" : "보고서(PPT)"}
            </button>
            <button onClick={onClose} className="w-8 h-8 -mr-1.5 rounded hover:bg-white/10 grid place-items-center text-slate-300" aria-label="닫기">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <div className="flex-1 min-w-0 rounded-md bg-white/[0.07] ring-1 ring-white/10 px-3 py-1.5">
            <div className="text-[11px] text-slate-400">분석 지점</div>
            <div className="text-[14px] font-semibold truncate">{point ? point.label : "지점을 선택하세요"}</div>
          </div>
          <button
            onClick={onTogglePick}
            className={`shrink-0 h-[46px] px-3.5 rounded-md text-[13px] font-semibold ring-1 transition ${
              picking ? "bg-amber-400 text-slate-900 ring-amber-300" : "bg-white/10 text-white ring-white/15 hover:bg-white/15"
            }`}
          >
            {picking ? "선택 취소" : "지점 변경"}
          </button>
        </div>
        {samples && horizon && (
          <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-0.5 text-[12px] text-slate-300 tabular-nums">
            <span>지반고 EL. {samples.h0.toFixed(1)}m</span>
            <span title="하늘 중 주변 지형에 가리지 않고 보이는 비율">하늘 조망 {pct(horizon.svf, 0)}</span>
            <span className={samples.precise ? "text-emerald-300" : "text-amber-300"}>
              {samples.precise ? "● 정밀 표고 (1:5,000 등고선)" : "● 30m 지형 (참고용)"}
            </span>
            <span className={weather ? "text-emerald-300" : "text-slate-400"} title="월평균 일사량 자료">
              {weatherLoading ? "○ 기상자료 확인 중" : weather ? `● 위성 기상자료 (${weather.period})` : "○ 맑은 날 기준 (기상자료 없음)"}
            </span>
          </div>
        )}
      </div>

      {/* 조건 설정 */}
      <div className="shrink-0 px-5 py-3.5 border-b border-slate-200 space-y-3 bg-slate-50/70">
        <Row label="검토일">
          <div className="flex rounded-md ring-1 ring-slate-200 bg-white p-0.5">
            {PRESETS.map(p => (
              <Seg key={p.key} active={dateKey === p.key} onClick={() => setDateKey(p.key)}>
                {p.label}
              </Seg>
            ))}
            <Seg active={dateKey === "custom"} onClick={() => setDateKey("custom")}>
              날짜 지정
            </Seg>
          </div>
          {dateKey === "custom" && (
            <input
              type="date"
              value={custom}
              onChange={e => setCustom(e.target.value)}
              className="ml-2 h-8 rounded-md ring-1 ring-slate-200 bg-white px-2 text-[13px] tabular-nums"
            />
          )}
        </Row>
        <Row label="경사">
          <NumBox unit="°" value={tilt} min={0} max={60} onChange={setTilt} />
          <span className="text-[12px] text-slate-400 ml-2">수평 0° ~ 60°</span>
        </Row>
        <Row label="방위">
          <NumBox unit="°" value={azimuth} min={90} max={270} onChange={setAzimuth} />
          <div className="flex rounded-md ring-1 ring-slate-200 bg-white p-0.5 ml-2">
            {AZ_PRESETS.map(p => (
              <Seg key={p.v} active={azimuth === p.v} onClick={() => setAzimuth(p.v)}>
                {p.label} {p.v}°
              </Seg>
            ))}
          </div>
        </Row>
        <div className="pl-[52px] -mt-1.5 text-[11.5px] text-slate-500">
          <b className="text-slate-700">{moduleAzimuthLabel(azimuth)}</b> · 방위각 기준: 북 0° · 동 90° · <b className="text-slate-700">남 180°</b> · 서 270°
        </div>
        <Row label="수목">
          <button
            onClick={() => setTreeOn(v => !v)}
            className={`h-8 pl-1 pr-3 rounded-full text-[13px] font-medium flex items-center gap-1.5 ring-1 transition ${
              treeOn ? "bg-emerald-600 text-white ring-emerald-600" : "bg-white text-slate-600 ring-slate-200 hover:ring-slate-300"
            }`}
            title="주변 임야(지목 '임') 필지의 나무 높이를 지형 위에 더해 음영을 계산합니다. 주변 필지 조회 범위 밖은 임야로 가정합니다."
          >
            <span className={`w-6 h-6 rounded-full grid place-items-center ${treeOn ? "bg-white/20" : "bg-slate-100"}`}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l6 9h-3.5l4.5 7H13v4h-2v-4H5l4.5-7H6z" /></svg>
            </span>
            수목 높이 반영
          </button>
          {treeOn && (
            <div className="flex rounded-md ring-1 ring-slate-200 bg-white p-0.5 ml-2">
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
            <div className="text-[14px] font-semibold text-slate-700">주변 지형 분석 중… {Math.round(progress * 100)}%</div>
            <div className="mt-2.5 h-1.5 w-56 mx-auto rounded-full bg-slate-100 overflow-hidden">
              <div className="h-full bg-sky-500 transition-[width]" style={{ width: `${progress * 100}%` }} />
            </div>
            <div className="mt-2.5 text-[12px]">반경 10km · 180개 방위의 능선 고도를 계산합니다</div>
          </Empty>
        )}
        {failed && <Empty>지형 자료를 불러오지 못했습니다. 잠시 후 다시 시도하세요.</Empty>}

        {ready && (
          <div className="px-5 py-4 space-y-5">
            {/* KPI */}
            <div className="grid grid-cols-2 gap-2.5">
              <Kpi
                label="연간 음영 손실"
                sub={`직달 일사 ${pct(annual!.beamLoss)} 차단`}
                value={pct(annual!.totalLoss)}
                badge={lossGradeOf(annual!.totalLoss)}
                note={annualTerrain ? `지형만 반영 시 ${pct(annualTerrain.totalLoss)}` : undefined}
              />
              <Kpi
                label="예상 발전시간"
                sub={`1kW당 연 ${Math.round(annual!.specificYield).toLocaleString()}kWh · PR ${PERFORMANCE_RATIO * 100}%`}
                value={`${(annual!.specificYield / 365).toFixed(2)}h/일`}
                note={annual!.weather ? `모듈면 일사 ${Math.round(annual!.poaShaded).toLocaleString()}kWh/㎡·년` : "맑은 날 기준 — 실제보다 높게 나옴"}
              />
              <Kpi label={`${dayLabel} 일조시간`} sub={`가조시간 ${fmtDuration(astroMin)}`} value={fmtDuration(day!.litMinutes)} note={`연속 최장 ${fmtDuration(day!.longestRun)}`} />
              <Kpi
                label="경사면 일사 이득"
                sub={`수평면 대비 · 경사 ${tilt}°`}
                value={`${annual!.tiltGain >= 1 ? "+" : ""}${pct(annual!.tiltGain - 1)}`}
                note={`음영 반영 시 ${signedPct(annual!.tiltGain * (1 - annual!.totalLoss) - 1)}`}
              />
            </div>

            {/* 일출·일몰 */}
            <div className="grid grid-cols-4 rounded-md ring-1 ring-slate-200 divide-x divide-slate-200 text-center">
              <Clock label="일출" value={fmtClock(day!.rise)} />
              <Clock label="첫 일조" value={fmtClock(day!.firstLit)} strong />
              <Clock label="마지막 일조" value={fmtClock(day!.lastLit)} strong />
              <Clock label="일몰" value={fmtClock(day!.set)} />
            </div>

            {/* 종합 의견 */}
            <Section title="종합 의견">
              <ul className="rounded-md bg-sky-50/60 ring-1 ring-sky-100 px-3.5 py-3 space-y-1.5 text-[13px] leading-[1.6] text-slate-700">
                {remarks.map((r, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="mt-[9px] w-1 h-1 rounded-full bg-sky-500 shrink-0" />
                    <span className="break-keep">{r}</span>
                  </li>
                ))}
              </ul>
            </Section>

            {/* 부지 음영 지도 */}
            <Section
              title="부지 음영 분포"
              right={
                shadeMap && (
                  <div className="flex rounded-md ring-1 ring-slate-200 p-0.5">
                    <Seg small active={metric === "winter"} onClick={() => setMetric("winter")}>동지 일조</Seg>
                    <Seg small active={metric === "loss"} onClick={() => setMetric("loss")}>연간 손실</Seg>
                  </div>
                )
              }
            >
              <ShadeSection
                hasSite={siteParcels.length > 0}
                on={shadeOn}
                busy={shadeBusy}
                failed={shadeFailed}
                progress={shadeProgress}
                map={shadeMap}
                metric={metric}
                onStart={() => {
                  setShadeOn(true);
                  onFitSite();
                }}
                onStop={() => setShadeOn(false)}
                onFit={onFitSite}
              />
            </Section>

            {/* 태양 궤적도 */}
            <Section title="태양 궤적 · 주변 지평선" right={<Legend tree={treeOn} />}>
              <SunPathDiagram svgRef={sunPathRef} lat={point!.lat} lng={point!.lng} year={year} terrain={horizonTerrain!} canopy={treeOn ? horizon : null} day={day!} />
            </Section>

            {/* 월별 */}
            <Section
              title="월별 음영 손실률"
              right={
                <div className="flex rounded-md ring-1 ring-slate-200 p-0.5">
                  <Seg small active={view === "chart"} onClick={() => setView("chart")}>그래프</Seg>
                  <Seg small active={view === "table"} onClick={() => setView("table")}>표</Seg>
                </div>
              }
            >
              {view === "chart" ? <MonthlyBars months={annual!.months} /> : <MonthlyTable months={annual!.months} />}
            </Section>

            {/* 시간대별 */}
            <Section title={`시간대별 태양 위치 · 모듈 입사각 — ${dayLabel}`}>
              <HourlyTable rows={hourly} />
            </Section>

            {/* 산정 기준 */}
            <div className="rounded-md bg-slate-50 ring-1 ring-slate-200 px-4 py-3 text-[12px] leading-[1.7] text-slate-500">
              <div className="font-semibold text-slate-700 mb-1 text-[12.5px]">산정 기준</div>
              <ul className="space-y-0.5 break-keep">
                <li>· 태양 위치: NOAA 천문 알고리즘 (대기 굴절 보정)</li>
                <li>· 지평선: 반경 3km 정밀 표고 + 10km 광역 지형, 지구 곡률 반영</li>
                <li>
                  · 일사량: {weather ? `${weather.source} 월평균(${weather.period}) 직달·산란 분리 반영` : "맑은 날 모델"}, 10분 간격 연간 계산 · 발전량은 성능비 {PERFORMANCE_RATIO * 100}% 가정
                </li>
                {treeOn && (
                  <li>
                    · 수목:{" "}
                    {forest
                      ? `주변 임야 필지 ${forest.forestCount}곳에 ${treeH}m 가산 (조회 범위 밖은 임야 가정, 대상 필지는 벌채 가정)`
                      : `분석 지점 40m 밖 지표에 ${treeH}m 일괄 가산 (보수적 가정)`}
                  </li>
                )}
                <li>
                  · <b className="text-slate-600">건물·구조물은 반영되지 않습니다.</b> 실제 발전량은 기상 조건에 따라 달라집니다.
                </li>
              </ul>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ───────────────────────── 하위 요소 ─────────────────────────

const signedPct = (v: number) => `${v >= 0 ? "+" : ""}${pct(v)}`;

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center">
      <div className="w-[52px] shrink-0 text-[12.5px] font-semibold text-slate-500">{label}</div>
      <div className="flex items-center flex-wrap gap-y-1">{children}</div>
    </div>
  );
}

function Seg({ active, onClick, children, small }: { active: boolean; onClick: () => void; children: React.ReactNode; small?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={`${small ? "h-6 px-2 text-[12px]" : "h-7 px-2.5 text-[13px]"} rounded font-medium tabular-nums whitespace-nowrap transition ${
        active ? "text-white" : "text-slate-600 hover:bg-slate-100"
      }`}
      style={active ? { background: NAVY } : undefined}
    >
      {children}
    </button>
  );
}

/** 숫자 입력: 타이핑 중에는 그대로 두고, Enter·포커스 이동 시 범위 안으로 확정 (입력 도중 값이 튀지 않게) */
function NumBox({ unit, value, min, max, onChange }: { unit: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  // 입력 중 문자열 — 입력 시작 당시 값(base)과 현재 값이 다르면(프리셋 클릭 등) 버림
  const [edit, setEdit] = useState<{ text: string; base: number } | null>(null);
  const [focused, setFocused] = useState(false);
  const draft = focused && edit && edit.base === value ? edit.text : null;
  const setDraft = (text: string | null) => setEdit(text === null ? null : { text, base: value });
  const commit = (text: string) => {
    const v = Number(text);
    if (text.trim() !== "" && Number.isFinite(v)) onChange(Math.min(max, Math.max(min, Math.round(v))));
    setDraft(null);
  };
  const step = (d: number) => onChange(Math.min(max, Math.max(min, value + d)));
  return (
    <div className="h-8 flex items-center rounded-md ring-1 ring-slate-200 bg-white text-[13px] focus-within:ring-sky-400 overflow-hidden">
      <button onClick={() => step(-5)} className="h-full w-7 text-slate-400 hover:bg-slate-50 hover:text-slate-700" aria-label="5 감소">−</button>
      <input
        inputMode="numeric"
        value={draft ?? String(value)}
        onChange={e => setDraft(e.target.value.replace(/[^\d-]/g, ""))}
        onFocus={() => setFocused(true)}
        onBlur={e => {
          setFocused(false);
          commit(e.target.value);
        }}
        onKeyDown={e => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") setDraft(null);
          if (e.key === "ArrowUp") { e.preventDefault(); step(1); }
          if (e.key === "ArrowDown") { e.preventDefault(); step(-1); }
        }}
        className="w-10 text-center font-semibold text-slate-800 tabular-nums outline-none bg-transparent"
      />
      <span className="text-slate-400 -ml-1 mr-1">{unit}</span>
      <button onClick={() => step(5)} className="h-full w-7 text-slate-400 hover:bg-slate-50 hover:text-slate-700 border-l border-slate-100" aria-label="5 증가">+</button>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="px-6 py-16 text-center text-[13px] leading-relaxed text-slate-400">{children}</div>;
}

function Kpi({ label, sub, value, note, badge }: { label: string; sub: string; value: string; note?: string; badge?: "양호" | "보통" | "주의" }) {
  const b = badge && {
    양호: { cls: "bg-emerald-50 text-emerald-700 ring-emerald-200", icon: "✓" },
    보통: { cls: "bg-amber-50 text-amber-700 ring-amber-200", icon: "!" },
    주의: { cls: "bg-rose-50 text-rose-700 ring-rose-200", icon: "▲" },
  }[badge];
  return (
    <div className="rounded-md ring-1 ring-slate-200 px-3.5 py-3">
      <div className="flex items-center justify-between gap-1">
        <div className="text-[12.5px] font-semibold text-slate-600 truncate">{label}</div>
        {b && (
          <span className={`shrink-0 rounded px-1.5 py-px text-[11.5px] font-semibold ring-1 ${b.cls}`}>
            {b.icon} {badge}
          </span>
        )}
      </div>
      <div className="text-[25px] font-bold text-slate-900 tabular-nums leading-tight mt-1 tracking-tight">{value}</div>
      <div className="text-[11.5px] text-slate-400 mt-0.5 truncate">{sub}</div>
      {note && <div className="text-[11.5px] text-slate-500 tabular-nums truncate">{note}</div>}
    </div>
  );
}

function Clock({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="py-2.5">
      <div className="text-[11.5px] text-slate-400">{label}</div>
      <div className={`text-[15px] tabular-nums ${strong ? "font-bold text-slate-900" : "font-medium text-slate-600"}`}>{value}</div>
    </div>
  );
}

function Section({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section>
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="text-[14px] font-bold text-slate-800 flex items-center gap-2">
          <span className="w-1 h-3.5 rounded-full bg-sky-500" />
          {title}
        </h3>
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
    <div className="flex items-center gap-2.5 text-[11.5px] text-slate-500">
      {item(<span className="w-3.5 h-[3px] rounded" style={{ background: AMBER }} />, "일조")}
      {item(<span className="w-3.5 h-[3px] rounded" style={{ background: SHADE }} />, "가림")}
      {item(<span className="w-2.5 h-2.5 rounded-sm bg-slate-600" />, "지형")}
      {tree && item(<span className="w-2.5 h-2.5 rounded-sm bg-emerald-500/60" />, "수목")}
    </div>
  );
}

// 태양 궤적도: 가로 = 방위(동→남→서), 세로 = 고도
const SP = { w: 440, h: 230, l: 30, r: 8, t: 10, b: 24, az0: 45, az1: 315, alt1: 80 };
const sx = (az: number) => SP.l + ((az - SP.az0) / (SP.az1 - SP.az0)) * (SP.w - SP.l - SP.r);
const sy = (alt: number) => SP.t + (1 - Math.max(0, alt) / SP.alt1) * (SP.h - SP.t - SP.b);

function SunPathDiagram({
  svgRef, lat, lng, year, terrain, canopy, day,
}: {
  svgRef: React.Ref<SVGSVGElement>; lat: number; lng: number; year: number; terrain: Horizon; canopy: Horizon | null; day: ReturnType<typeof analyzeDay>;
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
    <svg ref={svgRef} viewBox={`0 0 ${SP.w} ${SP.h}`} className="w-full block rounded-md bg-gradient-to-b from-sky-50 to-white ring-1 ring-slate-200">
      {[20, 40, 60, 80].map(a => (
        <g key={a}>
          <line x1={SP.l} x2={SP.w - SP.r} y1={sy(a)} y2={sy(a)} stroke="#e2e8f0" strokeWidth={1} />
          <text x={SP.l - 5} y={sy(a) + 3.5} textAnchor="end" fontSize={10} fill="#94a3b8">{a}°</text>
        </g>
      ))}
      {[90, 135, 180, 225, 270].map(az => (
        <g key={az}>
          <line x1={sx(az)} x2={sx(az)} y1={SP.t} y2={sy(0)} stroke={az === 180 ? "#cbd5e1" : "#eef2f6"} strokeWidth={1} />
          <text x={sx(az)} y={SP.h - 7} textAnchor="middle" fontSize={11} fill="#475569" fontWeight={az === 180 ? 700 : 400}>
            {{ 90: "동", 135: "남동", 180: "남", 225: "남서", 270: "서" }[az]}
          </text>
        </g>
      ))}
      {refs.map(r => (
        <g key={r.name}>
          <polyline points={r.d} fill="none" stroke="#cbd5e1" strokeWidth={1} strokeDasharray="3 3" />
          {r.labelAt && (
            <text x={r.labelAt.x + 4} y={r.labelAt.y + 13} textAnchor="start" fontSize={10} fill="#94a3b8">{r.name}</text>
          )}
        </g>
      ))}
      {canopy && <polygon points={silhouette(canopy)} fill="#10b981" fillOpacity={0.45} />}
      <polygon points={silhouette(terrain)} fill="#475569" fillOpacity={0.92} />
      <line x1={SP.l} x2={SP.w - SP.r} y1={sy(0)} y2={sy(0)} stroke="#334155" strokeWidth={1} />
      {runs.map((r, i) => (
        <polyline key={i} points={r.pts} fill="none" stroke={r.lit ? AMBER : SHADE} strokeWidth={2.75} strokeLinecap="round" strokeDasharray={r.lit ? undefined : "4 3"} />
      ))}
      {hours.map(s => (
        <g key={s.min}>
          <circle cx={sx(s.az)} cy={sy(s.alt)} r={3.6} fill="#fff" stroke={s.lit ? AMBER : SHADE} strokeWidth={1.8}>
            <title>{`${s.min / 60}시 · 고도 ${s.alt.toFixed(1)}° · 방위 ${s.az.toFixed(0)}° · ${s.lit ? "일조" : "가림"}`}</title>
          </circle>
          <text x={sx(s.az)} y={sy(s.alt) - 7} textAnchor="middle" fontSize={10} fontWeight={700} fill="#334155">{s.min / 60}</text>
        </g>
      ))}
    </svg>
  );
}

function MonthlyBars({ months }: { months: AnnualResult["months"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 440, H = 170, l = 34, r = 4, t = 10, b = 22;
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
            <text x={l - 5} y={y(v) + 3.5} textAnchor="end" fontSize={10} fill="#94a3b8">{(v * 100).toFixed(1)}%</text>
          </g>
        ))}
        {months.map((m, i) => {
          const x = l + i * bw + 4, w = bw - 8, top = y(m.totalLoss), h = Math.max(0, y(0) - top);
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
              <text x={x + w / 2} y={H - 7} textAnchor="middle" fontSize={10.5} fill="#64748b">{i + 1}월</text>
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div
          className="absolute pointer-events-none rounded-md bg-slate-900 text-white text-[12px] px-3 py-2 shadow-lg tabular-nums whitespace-nowrap"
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

function MonthlyTable({ months }: { months: AnnualResult["months"] }) {
  return (
    <table className="w-full text-[12.5px] tabular-nums">
      <thead>
        <tr className="text-slate-500 border-b border-slate-200">
          <th className="py-1.5 text-left font-medium">월</th>
          <th className="py-1.5 text-right font-medium">일조 / 가조 (h/일)</th>
          <th className="py-1.5 text-right font-medium">직달 손실</th>
          <th className="py-1.5 text-right font-medium">전체 손실</th>
          <th className="py-1.5 text-right font-medium" title="모듈면 입사 일사량 (음영 반영)">일사량(kWh/㎡)</th>
        </tr>
      </thead>
      <tbody>
        {months.map((m, i) => (
          <tr key={i} className="border-b border-slate-100">
            <td className="py-1">{i + 1}월</td>
            <td className="py-1 text-right">{m.litHours.toFixed(1)} / {m.astroHours.toFixed(1)}</td>
            <td className="py-1 text-right">{pct(m.beamLoss)}</td>
            <td className="py-1 text-right font-semibold text-slate-800">{pct(m.totalLoss)}</td>
            <td className="py-1 text-right text-slate-600">{m.poa.toFixed(0)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function HourlyTable({ rows }: { rows: HourlyRow[] }) {
  return (
    <table className="w-full text-[12.5px] tabular-nums">
      <thead>
        <tr className="text-slate-500 border-b border-slate-200">
          <th className="py-1.5 text-left font-medium">시각</th>
          <th className="py-1.5 text-right font-medium">고도</th>
          <th className="py-1.5 text-right font-medium">방위</th>
          <th className="py-1.5 text-right font-medium" title="해당 방위의 주변 능선(수목 포함 시 수목) 고도각">지평선</th>
          <th className="py-1.5 text-right font-medium" title="모듈 면의 수직선과 햇빛이 이루는 각 — 0°에 가까울수록 발전에 유리">입사각</th>
          <th className="py-1.5 text-right font-medium">일조</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(r => (
          <tr key={r.hour} className="border-b border-slate-100">
            <td className="py-1">{String(r.hour).padStart(2, "0")}:00</td>
            <td className="py-1 text-right">{r.alt.toFixed(1)}°</td>
            <td className="py-1 text-right">{r.az.toFixed(0)}°</td>
            <td className="py-1 text-right text-slate-500">{r.horizon.toFixed(1)}°</td>
            <td className={`py-1 text-right ${r.incidence >= 90 ? "text-slate-400" : ""}`}>{r.incidence >= 90 ? "후면" : `${r.incidence.toFixed(0)}°`}</td>
            <td className="py-1 text-right whitespace-nowrap">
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

function ShadeSection({
  hasSite, on, busy, failed, progress, map, metric, onStart, onStop, onFit,
}: {
  hasSite: boolean; on: boolean; busy: boolean; failed: boolean; progress: number; map: ShadeMap | null; metric: ShadeMetric;
  onStart: () => void; onStop: () => void; onFit: () => void;
}) {
  if (!hasSite) return <p className="text-[12.5px] text-slate-400">필지를 조회하면 부지 전체의 음영 분포를 지도에 표시할 수 있습니다.</p>;
  if (!on)
    return (
      <div className="rounded-md ring-1 ring-slate-200 px-3.5 py-3 flex items-center gap-3">
        <p className="flex-1 text-[12.5px] leading-relaxed text-slate-500 break-keep">
          대상 필지를 약 4m 칸으로 나눠 칸마다 주변 지형·수목을 따로 계산합니다. 부지 안에서 <b className="text-slate-700">그늘이 지는 곳</b>을 색으로 확인하세요.
        </p>
        <button onClick={onStart} className="shrink-0 h-9 px-3.5 rounded-md text-white text-[13px] font-semibold hover:opacity-90" style={{ background: NAVY }}>
          음영 지도 만들기
        </button>
      </div>
    );
  if (failed)
    return (
      <div className="text-[12.5px] text-amber-700">
        음영 지도를 만들지 못했습니다. <button onClick={onStop} className="underline">닫기</button>
      </div>
    );
  if (busy || !map)
    return (
      <div className="rounded-md ring-1 ring-slate-200 px-3.5 py-3">
        <div className="text-[13px] font-semibold text-slate-700">부지 음영 계산 중… {Math.round(progress * 100)}%</div>
        <div className="mt-2 h-1.5 rounded-full bg-slate-100 overflow-hidden">
          <div className="h-full bg-sky-500 transition-[width]" style={{ width: `${progress * 100}%` }} />
        </div>
      </div>
    );
  const st = map.stats;
  const winter = metric === "winter";
  const classes = winter ? WINTER_CLASSES : LOSS_CLASSES;
  const grades = [
    { label: "양호", range: "3% 미만", v: st.grade[0], color: "#15803d" },
    { label: "보통", range: "3~8%", v: st.grade[1], color: "#eab308" },
    { label: "주의", range: "8% 이상", v: st.grade[2], color: "#dc2626" },
  ];
  return (
    <div className="space-y-3.5">
      {/* 핵심 수치: 선택한 지표를 크게 */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className={`rounded-md px-3.5 py-2.5 ring-1 ${winter ? "ring-sky-300 bg-sky-50/60" : "ring-slate-200"}`}>
          <div className="text-[12px] font-semibold text-slate-500">동지 일조시간 (부지 평균)</div>
          <div className="text-[22px] font-bold text-slate-900 tabular-nums leading-tight mt-0.5">{st.winterMean.toFixed(1)}시간</div>
          <div className="text-[11.5px] text-slate-500 tabular-nums">가장 짧은 곳 {st.winterMin.toFixed(1)}h · 긴 곳 {st.winterMax.toFixed(1)}h</div>
        </div>
        <div className={`rounded-md px-3.5 py-2.5 ring-1 ${!winter ? "ring-sky-300 bg-sky-50/60" : "ring-slate-200"}`}>
          <div className="text-[12px] font-semibold text-slate-500">연간 음영 손실 (부지 평균)</div>
          <div className="text-[22px] font-bold text-slate-900 tabular-nums leading-tight mt-0.5">{pct(st.mean)}</div>
          <div className="text-[11.5px] text-slate-500 tabular-nums">
            직사광 {pct(st.beamMean)}p · 하늘 가림 {pct(st.skyMean)}p
          </div>
        </div>
      </div>

      {/* 지도 색 범례 */}
      <div>
        <div className="text-[12px] font-semibold text-slate-600 mb-1">지도 색 — {winter ? "동지 일조시간" : "연간 음영 손실률"}</div>
        <div className="flex rounded overflow-hidden ring-1 ring-slate-200">
          {(winter ? [...classes].reverse() : classes).map(c => (
            <div key={c.label} className="flex-1 h-2.5" style={{ background: c.color }} />
          ))}
        </div>
        <div className="flex text-[11px] text-slate-500 mt-1">
          {(winter ? [...classes].reverse() : classes).map(c => (
            <div key={c.label} className="flex-1 text-center whitespace-nowrap">{c.label.replace("시간", "h")}</div>
          ))}
        </div>
      </div>

      {/* 손실 등급 면적 */}
      <div>
        <div className="text-[12px] font-semibold text-slate-600 mb-1">연간 손실 등급별 면적</div>
        <div className="flex h-3 rounded overflow-hidden ring-1 ring-slate-200">
          {grades.map(g => g.v > 0 && <div key={g.label} style={{ width: `${g.v * 100}%`, background: g.color }} title={`${g.label} ${pct(g.v, 0)}`} />)}
        </div>
        <div className="mt-1.5 flex justify-between text-[12px] text-slate-600 tabular-nums">
          {grades.map(g => (
            <span key={g.label} className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-sm" style={{ background: g.color }} />
              {g.label} <span className="text-slate-400">{g.range}</span> <b className="text-slate-900">{pct(g.v, 0)}</b>
            </span>
          ))}
        </div>
      </div>

      <p className="rounded-md bg-slate-50 ring-1 ring-slate-200 px-3 py-2 text-[12px] leading-relaxed text-slate-500 break-keep">
        동지 일조는 <b className="text-slate-700">한겨울 정오 전후 직사광</b>만 봅니다. 연간 손실에는 여름 아침·저녁 햇빛과
        <b className="text-slate-700"> 하늘(산란광) 가림</b>이 함께 들어가, 동지 일조가 길어도 주변 숲·산이 하늘을 많이 가리면 손실이 크게 나옵니다.
        지도 위에 마우스를 올리면 칸별 값을 볼 수 있습니다.
      </p>

      <div className="flex items-center justify-between text-[11.5px] text-slate-400">
        <span>
          약 {map.cellM.toFixed(0)}m 칸 · {map.cells.toLocaleString()}칸 계산{!map.precise && " · 30m 지형(참고)"}
        </span>
        <span className="flex gap-3">
          <button onClick={onFit} className="text-sky-700 hover:text-sky-900 font-medium">부지 전체 보기</button>
          <button onClick={onStop} className="text-slate-500 hover:text-slate-800 underline underline-offset-2">지도에서 끄기</button>
        </span>
      </div>
    </div>
  );
}
