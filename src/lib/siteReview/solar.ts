// 일조·음영 분석 엔진
// - 태양 위치: NOAA Solar Calculator 알고리즘 (대기 굴절 보정 포함)
// - 주변 지평선: 정밀 표고(등고선 기반, 3km 이내) + 저해상도 표고(10km 이내), 지구 곡률·굴절 보정
// - 수목 옵션: 관측점 주변(40m 밖) 지표에 수목 높이를 일괄 가산 (보수적 추정)
// - 일사: 맑은 날 모델(Meinel 직달 + 등방성 산란 + 지면 반사)로 모듈면 입사량 계산 → 음영 손실률

import { getElevation, getElevationFar } from "./elevation";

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

export function buildHorizon(s: HorizonSamples, treeH: number): Horizon {
  const angles = new Float32Array(s.heights.length);
  const eye = s.h0 + OBSERVER_H;
  for (let i = 0; i < s.heights.length; i++) {
    let max = 0;
    const row = s.heights[i];
    for (let j = 0; j < s.dists.length; j++) {
      const h = row[j];
      if (!Number.isFinite(h)) continue;
      const d = s.dists[j];
      const drop = ((d * d) / (2 * EARTH_R)) * (1 - REFRACTION_K);
      const top = h + (treeH > 0 && d >= TREE_CLEAR ? treeH : 0) - drop;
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

export interface MonthStat {
  /** 직달 일사 음영 손실률 (0~1) */
  beamLoss: number;
  /** 전체(직달+산란+반사) 음영 손실률 (0~1) */
  totalLoss: number;
  /** 월 평균 일조시간(h/일, 지형 고려) */
  litHours: number;
  /** 월 평균 일조시간(h/일, 지형 무시) */
  astroHours: number;
  /** 모듈면 입사량 (맑은 날 기준, kWh/m²·월) */
  poa: number;
}

export interface AnnualResult {
  months: MonthStat[];
  beamLoss: number;
  totalLoss: number;
  /** 모듈면/수평면 일사 비 (음영 없을 때) */
  tiltGain: number;
  /** 연간 모듈면 입사량 (맑은 날·음영 반영, kWh/m²) */
  poaShaded: number;
}

const ALBEDO = 0.2;
const SOLAR_CONST = 1361;

function clearSky(altDeg: number) {
  const z = 90 - altDeg;
  const am = 1 / (Math.cos(z * RAD) + 0.50572 * Math.pow(96.07995 - z, -1.6364));
  const dni = SOLAR_CONST * Math.pow(0.7, Math.pow(am, 0.678));
  const dhi = 0.1 * dni;
  return { dni, dhi, ghi: dni * Math.sin(altDeg * RAD) + dhi };
}

export function analyzeYear(lat: number, lng: number, year: number, horizon: Horizon, mod: ModuleSetup, stepMin = 10): AnnualResult {
  const beta = mod.tilt * RAD;
  const skyTilt = (1 + Math.cos(beta)) / 2;
  const gndTilt = (1 - Math.cos(beta)) / 2;
  const months: MonthStat[] = [];
  let tBeamFree = 0, tBeamShaded = 0, tFree = 0, tShaded = 0, tGhi = 0;
  const h = stepMin / 60;
  for (let mo = 1; mo <= 12; mo++) {
    const days = new Date(Date.UTC(year, mo, 0)).getUTCDate();
    let beamFree = 0, beamShaded = 0, free = 0, shaded = 0, litMin = 0, upMin = 0;
    for (let d = 1; d <= days; d++) {
      const t0 = kstMidnightUtc(year, mo, d);
      for (let m = 0; m < 1440; m += stepMin) {
        const { alt, az } = sunPosition(t0 + (m + stepMin / 2) * 60000, lat, lng);
        if (alt <= 0) continue;
        upMin += stepMin;
        const lit = alt > horizonAt(horizon, az);
        if (lit) litMin += stepMin;
        const { dni, dhi, ghi } = clearSky(alt);
        const zr = (90 - alt) * RAD;
        const cosT = Math.cos(zr) * Math.cos(beta) + Math.sin(zr) * Math.sin(beta) * Math.cos((az - mod.azimuth) * RAD);
        const beam = dni * Math.max(0, cosT);
        const sky = dhi * skyTilt;
        const gnd = ALBEDO * ghi * gndTilt;
        beamFree += beam * h;
        beamShaded += (lit ? beam : 0) * h;
        free += (beam + sky + gnd) * h;
        shaded += ((lit ? beam : 0) + sky * horizon.svf + gnd) * h;
        tGhi += ghi * h;
      }
    }
    months.push({
      beamLoss: beamFree > 0 ? 1 - beamShaded / beamFree : 0,
      totalLoss: free > 0 ? 1 - shaded / free : 0,
      litHours: litMin / 60 / days,
      astroHours: upMin / 60 / days,
      poa: shaded / 1000,
    });
    tBeamFree += beamFree; tBeamShaded += beamShaded; tFree += free; tShaded += shaded;
  }
  return {
    months,
    beamLoss: tBeamFree > 0 ? 1 - tBeamShaded / tBeamFree : 0,
    totalLoss: tFree > 0 ? 1 - tShaded / tFree : 0,
    tiltGain: tGhi > 0 ? tFree / tGhi : 1,
    poaShaded: tShaded / 1000,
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
  const net = annual.tiltGain * (1 - annual.totalLoss) - 1;
  out.push(
    `모듈 경사 ${mod.tilt}°·${moduleAzimuthLabel(mod.azimuth)} 설치 시 수평면 대비 일사량 ${annual.tiltGain >= 1 ? "+" : ""}${p(annual.tiltGain - 1)}, 음영 반영 시 ${net >= 0 ? "+" : ""}${p(net)}.`,
  );
  return out;
}
