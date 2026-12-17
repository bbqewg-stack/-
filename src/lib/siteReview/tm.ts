// 경위도(WGS84≈GRS80) → 한국 TM 평면좌표 (Korea 2000 / Belt 2010, EPSG:5185~5188)
// 지적도·측량도면과 동일한 좌표계 (단위 m)

export interface TmZone {
  epsg: number;
  name: string;
  lon0: number;
}

export const TM_ZONES: TmZone[] = [
  { epsg: 5185, name: "서부원점", lon0: 125 },
  { epsg: 5186, name: "중부원점", lon0: 127 },
  { epsg: 5187, name: "동부원점", lon0: 129 },
  { epsg: 5188, name: "동해원점", lon0: 131 },
];

/** 경도 기준 투영대 선택 (각 원점 ±1°) */
export function zoneForLon(lon: number): TmZone {
  if (lon < 126) return TM_ZONES[0];
  if (lon < 128) return TM_ZONES[1];
  if (lon < 130) return TM_ZONES[2];
  return TM_ZONES[3];
}

// GRS80 타원체
const A = 6378137;
const F = 1 / 298.257222101;
const E2 = F * (2 - F);
const EP2 = E2 / (1 - E2);
const K0 = 1;
const LAT0 = 38;
const FE = 200000;
const FN = 600000;

const rad = (d: number) => (d * Math.PI) / 180;

function meridianArc(phi: number) {
  const e4 = E2 * E2, e6 = e4 * E2;
  return A * (
    (1 - E2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * phi -
    ((3 * E2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * phi) +
    ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * phi) -
    ((35 * e6) / 3072) * Math.sin(6 * phi)
  );
}

const M0 = meridianArc(rad(LAT0));

/** [lon, lat] → [x(동), y(북)] — Snyder 횡메르카토르 전개식 (투영대 내 mm 수준) */
export function toTm(lon: number, lat: number, zone: TmZone): [number, number] {
  const phi = rad(lat);
  const sin = Math.sin(phi), cos = Math.cos(phi), tan = Math.tan(phi);
  const N = A / Math.sqrt(1 - E2 * sin * sin);
  const T = tan * tan;
  const C = EP2 * cos * cos;
  const Aa = rad(lon - zone.lon0) * cos;
  const M = meridianArc(phi);

  const x = FE + K0 * N * (
    Aa + ((1 - T + C) * Aa ** 3) / 6 +
    ((5 - 18 * T + T * T + 72 * C - 58 * EP2) * Aa ** 5) / 120
  );
  const y = FN + K0 * (
    M - M0 + N * tan * (
      (Aa * Aa) / 2 +
      ((5 - T + 9 * C + 4 * C * C) * Aa ** 4) / 24 +
      ((61 - 58 * T + T * T + 600 * C - 330 * EP2) * Aa ** 6) / 720
    )
  );
  return [x, y];
}
