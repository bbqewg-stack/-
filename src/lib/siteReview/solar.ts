// 일조·음영 분석 엔진
// - 태양 위치: NOAA Solar Calculator 알고리즘 (대기 굴절 보정 포함)
// - 주변 지평선: 정밀 표고(등고선 기반, 3km 이내) + 저해상도 표고(10km 이내), 지구 곡률·굴절 보정
// - 수목 옵션: 주변 임야 필지(조회 범위 밖은 임야 가정)에 수목 높이를 가산. 임야 정보가 없으면 관측점 40m 밖 전체에 가산
// - 일사: 맑은 날 모델(Meinel 직달 + 등방성 산란 + 지면 반사)로 모듈면 입사량 계산 → 음영 손실률

import { getElevation, getElevationFar } from "./elevation";
import { treeAt, type ForestMask } from "./forest";

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
export const KST_OFFSET_MIN = 9 * 60;

// ───────────────────────── 태양 위치 ─────────────────────────

export interface SunPos {
  /** 고도각(°), 대기 굴절 보정 포함 */
  alt: number;
  /** 방위각(°), 북=0 시계방향 */
  az: number;
}

/** utcMs: UTC 기준 epoch(ms) */
export function sunPosition(utcMs: number, lat: number, lng: number): SunPos {
  const jd = utcMs / 86400000 + 2440587.5;
  const T = (jd - 2451545) / 36525;
  const L0 = (((280.46646 + T * (36000.76983 + T * 0.0003032)) % 360) + 360) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const Mr = M * RAD;
  const C =
    Math.sin(Mr) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * Mr) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * Mr) * 0.000289;
  const omega = 125.04 - 1934.136 * T;
  const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(omega * RAD);
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = (eps0 + 0.00256 * Math.cos(omega * RAD)) * RAD;
  const decl = Math.asin(Math.sin(eps) * Math.sin(lambda * RAD));
  const y = Math.tan(eps / 2) ** 2;
  const L0r = L0 * RAD;
  const eqTime =
    4 *
    DEG *
    (y * Math.sin(2 * L0r) -
      2 * e * Math.sin(Mr) +
      4 * e * y * Math.sin(Mr) * Math.cos(2 * L0r) -
      0.5 * y * y * Math.sin(4 * L0r) -
      1.25 * e * e * Math.sin(2 * Mr));
  const minutesUtc = (((utcMs / 60000) % 1440) + 1440) % 1440;
  const tst = (((minutesUtc + eqTime + 4 * lng) % 1440) + 1440) % 1440;
  const ha = (tst / 4 - 180) * RAD;
  const latr = lat * RAD;
  const cosZ = Math.min(1, Math.max(-1, Math.sin(latr) * Math.sin(decl) + Math.cos(latr) * Math.cos(decl) * Math.cos(ha)));
  const zen = Math.acos(cosZ);
  let az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(latr) - Math.tan(decl) * Math.cos(latr)) * DEG + 180;
  az = ((az % 360) + 360) % 360;
  let alt = 90 - zen * DEG;
  if (alt > -0.575) {
    // Bennett/Saemundsson 굴절 (arcmin)
    alt += 1.02 / Math.tan((alt + 10.3 / (alt + 5.11)) * RAD) / 60;
  }
  return { alt, az };
}

/** 한국 표준시 날짜(y, m, d)의 0시 UTC epoch(ms) */
export function kstMidnightUtc(y: number, m: number, d: number) {
  return Date.UTC(y, m - 1, d) - KST_OFFSET_MIN * 60000;
}

// ───────────────────────── 주변 지평선 ─────────────────────────

export const AZ_STEP = 2; // 방위 간격(°)
const NEAR_MAX = 3000; // 정밀 표고 사용 거리(m)
const FAR_MAX = 10000; // 원거리 탐색 한계(m)
const TREE_CLEAR = 40; // 관측점 주변 수목 제외 반경(m, 부지 내부 벌채 가정)
export const OBSERVER_H = 1.5; // 모듈 중심 높이(m)
const EARTH_R = 6371000;
const REFRACTION_K = 0.13;

function distances(): number[] {
  const out: number[] = [];
  for (let d = 10; d < NEAR_MAX; d *= 1.05) out.push(d);
  for (let d = NEAR_MAX; d <= FAR_MAX; d *= 1.04) out.push(d);
  return out;
}

export interface HorizonSamples {
  lat: number;
  lng: number;
  /** 관측점 지반고(m) */
  h0: number;
  precise: boolean;
  dists: number[];
  /** [방위 index][거리 index] 지반고 */
  heights: Float32Array[];
}

/** 관측점 주변 방위별 지반고 표본 (수목 높이 변경 시 재계산 없이 재사용) */
export async function sampleSurroundings(lat: number, lng: number, onProgress?: (r: number) => void): Promise<HorizonSamples> {
  const base = await getElevation(lat, lng);
  const dists = distances();
  const nAz = 360 / AZ_STEP;
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * Math.cos(lat * RAD);
  const heights: Float32Array[] = [];
  for (let i = 0; i < nAz; i++) {
    const az = i * AZ_STEP * RAD;
    const sx = Math.sin(az), sy = Math.cos(az);
    const row = await Promise.all(
      dists.map(async d => {
        const la = lat + (sy * d) / mPerDegLat;
        const lo = lng + (sx * d) / mPerDegLng;
        if (d < NEAR_MAX) return (await getElevation(la, lo)).h;
        return getElevationFar(la, lo);
      }),
    );
    heights.push(Float32Array.from(row));
    onProgress?.((i + 1) / nAz);
  }
  return { lat, lng, h0: base.h, precise: base.precise, dists, heights };
}

export interface Horizon {
  /** 방위별 지평선 고도각(°), index = az / AZ_STEP */
  angles: Float32Array;
  /** 하늘 조망 계수 (수평면 기준, 0~1) */
  svf: number;
}

export function buildHorizon(s: HorizonSamples, treeH: number, forest: ForestMask | null = null): Horizon {
  const angles = new Float32Array(s.heights.length);
  const eye = s.h0 + OBSERVER_H;
  const mLat = 111320, mLng = 111320 * Math.cos(s.lat * RAD);
  for (let i = 0; i < s.heights.length; i++) {
    let max = 0;
    const row = s.heights[i];
    const sx = Math.sin(i * AZ_STEP * RAD), sy = Math.cos(i * AZ_STEP * RAD);
    for (let j = 0; j < s.dists.length; j++) {
      const h = row[j];
      if (!Number.isFinite(h)) continue;
      const d = s.dists[j];
      const drop = ((d * d) / (2 * EARTH_R)) * (1 - REFRACTION_K);
      const hasTree = treeH > 0 && (forest ? treeAt(forest, s.lng + (sx * d) / mLng, s.lat + (sy * d) / mLat) : d >= TREE_CLEAR);
      const top = h + (hasTree ? treeH : 0) - drop;
      const a = Math.atan2(top - eye, d) * DEG;
      if (a > max) max = a;
    }
    angles[i] = max;
  }
  let svf = 0;
  for (const a of angles) svf += Math.cos(a * RAD) ** 2;
  return { angles, svf: svf / angles.length };
}

export function horizonAt(h: Horizon, az: number): number {
  const n = h.angles.length;
  const f = (((az % 360) + 360) % 360) / AZ_STEP;
  const i = Math.floor(f) % n;
  const t = f - Math.floor(f);
  return h.angles[i] * (1 - t) + h.angles[(i + 1) % n] * t;
}

// ───────────────────────── 하루 일조 ─────────────────────────

export interface DayStep {
  /** KST 자정 기준 분 */
  min: number;
  alt: number;
  az: number;
  lit: boolean;
}

export interface DayResult {
  steps: DayStep[];
  /** 천문 일출·일몰 (지형 무시, KST 분) */
  rise: number | null;
  set: number | null;
  /** 지형 고려 첫·마지막 일조 (KST 분) */
  firstLit: number | null;
  lastLit: number | null;
  litMinutes: number;
  longestRun: number;
}

export function analyzeDay(lat: number, lng: number, ymd: [number, number, number], horizon: Horizon, stepMin = 2): DayResult {
  const t0 = kstMidnightUtc(...ymd);
  const steps: DayStep[] = [];
  let rise: number | null = null, set: number | null = null, firstLit: number | null = null, lastLit: number | null = null;
  let lit = 0, run = 0, longest = 0;
  let prevUp = false;
  for (let m = 0; m <= 1440; m += stepMin) {
    const { alt, az } = sunPosition(t0 + m * 60000, lat, lng);
    const up = alt > 0;
    if (up && !prevUp && rise === null) rise = m;
    if (!up && prevUp) set = m;
    prevUp = up;
    const isLit = up && alt > horizonAt(horizon, az);
    if (isLit) {
      if (firstLit === null) firstLit = m;
      lastLit = m;
      lit += stepMin;
      run += stepMin;
      longest = Math.max(longest, run);
    } else run = 0;
    if (up) steps.push({ min: m, alt, az, lit: isLit });
  }
  return { steps, rise, set, firstLit, lastLit, litMinutes: lit, longestRun: longest };
}

// ───────────────────────── 연간 일사·음영 손실 ─────────────────────────

export interface ModuleSetup {
  /** 경사각(°) */
  tilt: number;
  /** 방위(°), 북=0 시계방향, 정남=180 */
  azimuth: number;
}

/** 월평균 일사 기상자료 (kWh/m²·일, 1~12월) */
export interface MonthlyWeather {
  /** 수평면 전일사 */
  ghi: number[];
  /** 수평면 산란일사 */
  dhi: number[];
  source: string;
  period: string;
}

export interface MonthStat {
  /** 직달 일사 음영 손실률 (0~1) */
  beamLoss: number;
  /** 전체(직달+산란+반사) 음영 손실률 (0~1) */
  totalLoss: number;
  /** 월 평균 일조시간(h/일, 지형 고려) */
  litHours: number;
  /** 월 평균 일조시간(h/일, 지형 무시) */
  astroHours: number;
  /** 모듈면 입사량 (음영 반영, kWh/m²·월) — 기상자료가 있으면 실측 기준, 없으면 맑은 날 기준 */
  poa: number;
  /** 수평면 일사량 (kWh/m²·월) */
  ghi: number;
}

export interface AnnualResult {
  months: MonthStat[];
  beamLoss: number;
  totalLoss: number;
  /** 모듈면/수평면 일사 비 (음영 없을 때) */
  tiltGain: number;
  /** 연간 모듈면 입사량 (음영 반영, kWh/m²) */
  poaShaded: number;
  /** 연간 수평면 일사량 (kWh/m²) */
  ghi: number;
  /** 실측 기상자료 반영 여부 */
  weather: boolean;
  /** 1kW당 연간 예상 발전량 (kWh/kW, 성능비 PR 적용) */
  specificYield: number;
}

const ALBEDO = 0.2;
const SOLAR_CONST = 1361;
/** 성능비 (인버터·온도·배선·오염 손실 — 음영 제외) */
export const PERFORMANCE_RATIO = 0.8;

function clearSky(altDeg: number) {
  const z = 90 - altDeg;
  const am = 1 / (Math.cos(z * RAD) + 0.50572 * Math.pow(96.07995 - z, -1.6364));
  const dni = SOLAR_CONST * Math.pow(0.7, Math.pow(am, 0.678));
  const dhi = 0.1 * dni;
  return { dni, dhi, ghi: dni * Math.sin(altDeg * RAD) + dhi };
}

/** 연간 태양 위치·맑은 날 일사 표 (10분 간격) — 지점·모듈 조건별 1회 계산 후 재사용 */
export interface SunTable {
  stepMin: number;
  n: number;
  month: Uint8Array;
  alt: Float32Array;
  az: Float32Array;
  /** 모듈면 직달 (Wh/m², 맑은 날) */
  beam: Float32Array;
  /** 월별 합계 (Wh/m², 맑은 날): 모듈면 산란·반사, 수평면 직달·산란·전일사 */
  sky: Float64Array;
  gnd: Float64Array;
  horBeam: Float64Array;
  horDiff: Float64Array;
  days: number[];
  upMin: Float64Array;
}

let tableCache: { key: string; t: SunTable } | null = null;

export function sunTable(lat: number, lng: number, year: number, mod: ModuleSetup, stepMin = 10): SunTable {
  const key = `${lat.toFixed(3)},${lng.toFixed(3)},${year},${mod.tilt},${mod.azimuth},${stepMin}`;
  if (tableCache?.key === key) return tableCache.t;
  const beta = mod.tilt * RAD;
  const skyTilt = (1 + Math.cos(beta)) / 2;
  const gndTilt = (1 - Math.cos(beta)) / 2;
  const h = stepMin / 60;
  const month: number[] = [], alt: number[] = [], az: number[] = [], beam: number[] = [];
  const sky = new Float64Array(12), gnd = new Float64Array(12), horBeam = new Float64Array(12), horDiff = new Float64Array(12), upMin = new Float64Array(12);
  const days: number[] = [];
  for (let mo = 1; mo <= 12; mo++) {
    const nd = new Date(Date.UTC(year, mo, 0)).getUTCDate();
    days.push(nd);
    for (let d = 1; d <= nd; d++) {
      const t0 = kstMidnightUtc(year, mo, d);
      for (let m = 0; m < 1440; m += stepMin) {
        const sp = sunPosition(t0 + (m + stepMin / 2) * 60000, lat, lng);
        if (sp.alt <= 0) continue;
        const cs = clearSky(sp.alt);
        const zr = (90 - sp.alt) * RAD;
        const cosT = Math.cos(zr) * Math.cos(beta) + Math.sin(zr) * Math.sin(beta) * Math.cos((sp.az - mod.azimuth) * RAD);
        month.push(mo - 1);
        alt.push(sp.alt);
        az.push(sp.az);
        beam.push(cs.dni * Math.max(0, cosT) * h);
        sky[mo - 1] += cs.dhi * skyTilt * h;
        gnd[mo - 1] += ALBEDO * cs.ghi * gndTilt * h;
        horBeam[mo - 1] += cs.dni * Math.sin(sp.alt * RAD) * h;
        horDiff[mo - 1] += cs.dhi * h;
        upMin[mo - 1] += stepMin;
      }
    }
  }
  const t: SunTable = {
    stepMin, n: month.length, month: Uint8Array.from(month), alt: Float32Array.from(alt), az: Float32Array.from(az), beam: Float32Array.from(beam),
    sky, gnd, horBeam, horDiff, days, upMin,
  };
  tableCache = { key, t };
  return t;
}

/** 월별 보정 계수: 맑은 날 모델 → 실측 월평균(직달·산란 따로). 기상자료가 없으면 1 */
export function weatherScales(t: SunTable, w: MonthlyWeather | null | undefined) {
  const kb = new Float64Array(12).fill(1), kd = new Float64Array(12).fill(1), kg = new Float64Array(12).fill(1);
  if (w) {
    for (let m = 0; m < 12; m++) {
      const ghi = w.ghi[m] * t.days[m] * 1000, dhi = Math.min(w.dhi[m], w.ghi[m]) * t.days[m] * 1000;
      const mb = t.horBeam[m], md = t.horDiff[m];
      if (mb > 0) kb[m] = (ghi - dhi) / mb;
      if (md > 0) kd[m] = dhi / md;
      if (mb + md > 0) kg[m] = ghi / (mb + md);
    }
  }
  return { kb, kd, kg };
}

export function analyzeYear(
  lat: number, lng: number, year: number, horizon: Horizon, mod: ModuleSetup, stepMin = 10, weather: MonthlyWeather | null = null,
): AnnualResult {
  const t = sunTable(lat, lng, year, mod, stepMin);
  const { kb, kd, kg } = weatherScales(t, weather);
  const beamFree = new Float64Array(12), beamShaded = new Float64Array(12), litMin = new Float64Array(12);
  for (let i = 0; i < t.n; i++) {
    const m = t.month[i];
    beamFree[m] += t.beam[i];
    if (t.alt[i] > horizonAt(horizon, t.az[i])) {
      beamShaded[m] += t.beam[i];
      litMin[m] += stepMin;
    }
  }
  const months: MonthStat[] = [];
  let tBF = 0, tBS = 0, tFree = 0, tShaded = 0, tGhi = 0;
  for (let m = 0; m < 12; m++) {
    const bf = beamFree[m] * kb[m], bs = beamShaded[m] * kb[m], sky = t.sky[m] * kd[m], gnd = t.gnd[m] * kg[m];
    const free = bf + sky + gnd, shaded = bs + sky * horizon.svf + gnd;
    const ghi = t.horBeam[m] * kb[m] + t.horDiff[m] * kd[m];
    months.push({
      beamLoss: bf > 0 ? 1 - bs / bf : 0,
      totalLoss: free > 0 ? 1 - shaded / free : 0,
      litHours: litMin[m] / 60 / t.days[m],
      astroHours: t.upMin[m] / 60 / t.days[m],
      poa: shaded / 1000,
      ghi: ghi / 1000,
    });
    tBF += bf; tBS += bs; tFree += free; tShaded += shaded; tGhi += ghi;
  }
  return {
    months,
    beamLoss: tBF > 0 ? 1 - tBS / tBF : 0,
    totalLoss: tFree > 0 ? 1 - tShaded / tFree : 0,
    tiltGain: tGhi > 0 ? tFree / tGhi : 1,
    poaShaded: tShaded / 1000,
    ghi: tGhi / 1000,
    weather: !!weather,
    specificYield: (tShaded / 1000) * PERFORMANCE_RATIO,
  };
}

/** 특정 일시의 모듈면 입사각(°) — 90° 이상이면 모듈 뒷면 */
export function incidenceAngle(sun: SunPos, mod: ModuleSetup) {
  const zr = (90 - sun.alt) * RAD, beta = mod.tilt * RAD;
  const c = Math.cos(zr) * Math.cos(beta) + Math.sin(zr) * Math.sin(beta) * Math.cos((sun.az - mod.azimuth) * RAD);
  return Math.acos(Math.max(-1, Math.min(1, c))) * DEG;
}

export const fmtClock = (min: number | null) =>
  min === null ? "—" : `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(Math.round(min % 60)).padStart(2, "0")}`;
export const fmtDuration = (min: number) => `${Math.floor(min / 60)}시간 ${String(Math.round(min % 60)).padStart(2, "0")}분`;

// ───────────────────────── 시간대별 표 · 종합 의견 ─────────────────────────

export interface HourlyRow {
  hour: number;
  alt: number;
  az: number;
  /** 해당 방위 지평선 고도(수목 포함 시 수목 기준) */
  horizon: number;
  /** 모듈 입사각(°), 90 이상이면 후면 */
  incidence: number;
  state: "lit" | "tree" | "terrain";
}

export function hourlyRows(
  lat: number, lng: number, ymd: [number, number, number], terrain: Horizon, canopy: Horizon | null, mod: ModuleSetup,
): HourlyRow[] {
  const t0 = kstMidnightUtc(...ymd);
  const rows: HourlyRow[] = [];
  for (let h = 5; h <= 20; h++) {
    const s = sunPosition(t0 + h * 3600000, lat, lng);
    if (s.alt <= 0) continue;
    const ht = horizonAt(terrain, s.az), hc = canopy ? horizonAt(canopy, s.az) : ht;
    const top = Math.max(ht, hc);
    rows.push({
      hour: h, alt: s.alt, az: s.az, horizon: top, incidence: incidenceAngle(s, mod),
      state: s.alt > top ? "lit" : s.alt > ht ? "tree" : "terrain",
    });
  }
  return rows;
}

/** 방위각(북 0°, 시계방향) → 8방위 한글 */
export function compass8(az: number) {
  const names = ["북", "북동", "동", "남동", "남", "남서", "서", "북서"];
  return names[Math.round((((az % 360) + 360) % 360) / 45) % 8];
}

/** 모듈 방위 표기: 180 → "정남", 165 → "정남에서 동쪽 15°" */
export function moduleAzimuthLabel(az: number) {
  const d = Math.round(az - 180);
  if (d === 0) return "정남";
  return `정남에서 ${d < 0 ? "동" : "서"}쪽 ${Math.abs(d)}°`;
}

export function lossGradeOf(v: number): "양호" | "보통" | "주의" {
  return v < 0.03 ? "양호" : v < 0.08 ? "보통" : "주의";
}

/** 분석 결과 요약 문장 (패널 · 보고서 공용) */
export function buildRemarks(o: {
  annual: AnnualResult; annualTerrain: AnnualResult | null; day: DayResult; dayLabel: string;
  treeOn: boolean; treeH: number; mod: ModuleSetup;
}): string[] {
  const { annual, annualTerrain, day, dayLabel, treeOn, treeH, mod } = o;
  const p = (v: number) => `${(v * 100).toFixed(1)}%`;
  const out: string[] = [];
  const grade = lossGradeOf(annual.totalLoss);
  out.push(
    `연간 음영 손실률 ${p(annual.totalLoss)}(${grade}) — 주변 ${treeOn ? "지형·수목" : "지형"}에 의한 발전량 영향이 ${
      grade === "양호" ? "작은 편입니다" : grade === "보통" ? "다소 있습니다" : "커서 배치 검토가 필요합니다"
    }.`,
  );
  if (treeOn && annualTerrain) {
    out.push(`수목 높이 ${treeH}m 가정 시 손실이 ${p(annual.totalLoss - annualTerrain.totalLoss)}p 늘어납니다 (지형만 ${p(annualTerrain.totalLoss)}). 인접 산림 정리 시 개선 여지가 있습니다.`);
  }
  if (day.rise !== null && day.set !== null) {
    const astro = day.set - day.rise;
    const ratio = astro > 0 ? Math.round((day.litMinutes / astro) * 100) : 0;
    out.push(`${dayLabel} 일조시간 ${fmtDuration(day.litMinutes)} — 가조시간(${fmtDuration(astro)}) 대비 ${ratio}%, ${fmtClock(day.firstLit)}~${fmtClock(day.lastLit)} 일조.`);
    const blocked = (from: number, to: number) => day.steps.filter(s => s.min >= from && s.min < to && !s.lit);
    if (day.firstLit !== null && day.firstLit - day.rise >= 20) {
      const b = blocked(day.rise, day.firstLit);
      const az = b.reduce((s, x) => s + x.az, 0) / Math.max(1, b.length);
      out.push(`오전: 일출 후 약 ${Math.round(day.firstLit - day.rise)}분간 ${compass8(az)}쪽 ${treeOn ? "능선·수목" : "능선"}에 가려집니다.`);
    }
    if (day.lastLit !== null && day.set - day.lastLit >= 20) {
      const b = blocked(day.lastLit, day.set);
      const az = b.reduce((s, x) => s + x.az, 0) / Math.max(1, b.length);
      out.push(`오후: 일몰 전 약 ${Math.round(day.set - day.lastLit)}분간 ${compass8(az)}쪽 ${treeOn ? "능선·수목" : "능선"}에 가려집니다.`);
    }
  }
  if (annual.weather) {
    out.push(
      `위성 기상자료 기준 연간 모듈면 일사량 ${Math.round(annual.poaShaded).toLocaleString()}kWh/㎡ — 예상 발전시간 일 ${(annual.specificYield / 365).toFixed(2)}시간 (1kW당 연 ${Math.round(annual.specificYield).toLocaleString()}kWh, 성능비 ${PERFORMANCE_RATIO * 100}%).`,
    );
  }
  const net = annual.tiltGain * (1 - annual.totalLoss) - 1;
  out.push(
    `모듈 경사 ${mod.tilt}°·${moduleAzimuthLabel(mod.azimuth)} 설치 시 수평면 대비 일사량 ${annual.tiltGain >= 1 ? "+" : ""}${p(annual.tiltGain - 1)}, 음영 반영 시 ${net >= 0 ? "+" : ""}${p(net)}.`,
  );
  return out;
}
