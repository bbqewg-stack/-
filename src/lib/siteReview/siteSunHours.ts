// 제안서용 "부지 검토 일조시간" — 배치 중심점에서 연간 발전시간(h/일) 추정
// 위성 월평균 일사량 + 주변 지형 음영(지평선) + 배치 경사·정남향 + 성능비(PR) → 1kW당 하루 평균 발전량(kWh/kW·일)
// 업계에서 쓰는 "일평균 발전시간 3.6h" 와 같은 단위.

import { analyzeYear, buildHorizon, PERFORMANCE_RATIO, sampleSurroundings, type MonthlyWeather } from "./solar";
import type { LayoutResult } from "./autoLayout";

export interface SiteSunHours {
  hours: number;
  note: string;
}

/** 배치된 블록들의 중심 (모듈이 실제 놓이는 곳) */
export function layoutCenter(layout: LayoutResult): { lat: number; lng: number } | null {
  if (!layout.blocks.length) return null;
  let x = 0, y = 0, n = 0;
  for (const b of layout.blocks)
    for (const [lng, lat] of b.ring) {
      x += lng;
      y += lat;
      n++;
    }
  return { lng: x / n, lat: y / n };
}

async function loadWeather(lat: number, lng: number): Promise<MonthlyWeather | null> {
  try {
    const d = await (await fetch(`/api/site-review/irradiance?lat=${lat.toFixed(2)}&lng=${lng.toFixed(2)}`)).json();
    return d.ok ? { ghi: d.ghi, dhi: d.dhi, source: d.source, period: d.period } : null;
  } catch {
    return null;
  }
}

export async function estimateSiteSunHours(lat: number, lng: number, tilt: number): Promise<SiteSunHours> {
  const [samples, weather] = await Promise.all([sampleSurroundings(lat, lng), loadWeather(lat, lng)]);
  const horizon = buildHorizon(samples, 0);
  const year = new Date().getFullYear() - 1; // 최근 1년 해 위치 (연도 차이는 무시할 수준)
  const a = analyzeYear(lat, lng, year, horizon, { tilt, azimuth: 180 }, 10, weather);
  const hours = Math.round((a.specificYield / 365) * 100) / 100;
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  const note = [
    weather ? `${weather.source} 월평균 일사량(${weather.period})` : "맑은 날 모델 (위성 일사 자료 없음 — 높게 나올 수 있음)",
    `모듈면 연 ${Math.round(a.poaShaded).toLocaleString("ko-KR")}kWh/㎡`,
    `주변 지형 음영 손실 ${pct(a.totalLoss)}`,
    `경사 ${tilt}° 정남`,
    `성능비 ${PERFORMANCE_RATIO * 100}%`,
    "수목 음영 제외",
  ].join(" · ");
  return { hours, note };
}
