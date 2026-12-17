// 이격거리 범위: 대상 필지(여러 필지면 합친 외곽 경계)에서 지정 거리만큼 바깥으로 넓힌 영역
// 조례상 "부지 경계로부터 ○○m 이내 주거지(마을) 금지" 여부를 눈으로 확인하는 용도
import buffer from "@turf/buffer";
import union from "@turf/union";
import booleanIntersects from "@turf/boolean-intersects";
import pointToPolygonDistance from "@turf/point-to-polygon-distance";
import { featureCollection, feature } from "@turf/helpers";
import type { Feature, MultiPolygon, Polygon } from "geojson";
import type { ReviewParcel } from "./types";

export const SETBACK_DISTANCES = [100, 200, 300, 500, 1000];
export const DEFAULT_SETBACK = 200;

export interface Setback {
  distance: number;
  /** 이격 범위 (외곽 경계 + distance) */
  zone: Feature<Polygon | MultiPolygon>;
  /** 대상 필지 합친 외곽 경계 */
  outline: Feature<Polygon | MultiPolygon>;
}

type Area = Feature<Polygon | MultiPolygon>;

export function buildSetback(parcels: ReviewParcel[], distance: number): Setback | null {
  const polys: Area[] = parcels
    .filter(p => p.status === "done" && p.geometry && (p.geometry.type === "Polygon" || p.geometry.type === "MultiPolygon"))
    .map(p => feature(p.geometry as Polygon | MultiPolygon));
  if (polys.length === 0) return null;
  try {
    const outline = polys.length === 1 ? polys[0] : (union(featureCollection(polys)) as Area | null);
    if (!outline) return null;
    // steps: 원호를 부드럽게 (1/4원당 16분할)
    const zone = buffer(outline, distance, { units: "meters", steps: 16 }) as Area | undefined;
    if (!zone) return null;
    return { distance, zone, outline };
  } catch {
    return null;
  }
}

export interface RawBuilding {
  pnu: string;
  address: string;
  name: string;
  floors: number;
  geometry: Polygon | MultiPolygon;
  /** 해당 필지 건축물대장 주용도 (null: 조회 실패, []: 대장 없음) */
  uses: { name: string; code: string }[] | null;
}

export type BuildingKind = "house" | "other" | "unknown";

export interface SetbackBuilding extends RawBuilding {
  kind: BuildingKind;
  /** 부지 외곽 경계로부터 직선거리(m), 경계 안이면 0 */
  distance: number;
}

/** 주거용 = 건축물대장 주용도 단독주택(01000)·공동주택(02000) */
const isHouseUse = (code: string) => code.startsWith("01") || code.startsWith("02");

export const BUILDING_KIND_LABEL: Record<BuildingKind, string> = {
  house: "주택",
  other: "기타 건물",
  unknown: "용도 미확인",
};

/** 이격 범위 안 건물만 골라 용도 분류 + 부지 경계까지 거리 (가까운 순) */
export function classifyBuildings(setback: Setback, raw: RawBuilding[]): SetbackBuilding[] {
  const out: SetbackBuilding[] = [];
  for (const b of raw) {
    const f = feature(b.geometry);
    try {
      if (!booleanIntersects(setback.zone, f)) continue;
    } catch {
      continue;
    }
    let distance = Infinity;
    const visit = (c: unknown): void => {
      if (Array.isArray(c) && typeof c[0] === "number") {
        const d = pointToPolygonDistance(c as [number, number], setback.outline, { units: "meters" });
        distance = Math.min(distance, Math.max(0, d));
      } else if (Array.isArray(c)) c.forEach(visit);
    };
    visit(b.geometry.coordinates);
    const kind: BuildingKind = !b.uses || b.uses.length === 0 ? "unknown" : b.uses.some(u => isHouseUse(u.code)) ? "house" : "other";
    out.push({ ...b, kind, distance: Number.isFinite(distance) ? distance : 0 });
  }
  return out.sort((a, b) => a.distance - b.distance);
}

/** 이격 범위를 덮는 조회 범위 (minLng,minLat,maxLng,maxLat) */
export function setbackBbox(setback: Setback) {
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  const visit = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === "number") {
      const [x, y] = c as number[];
      minx = Math.min(minx, x); miny = Math.min(miny, y); maxx = Math.max(maxx, x); maxy = Math.max(maxy, y);
    } else if (Array.isArray(c)) c.forEach(visit);
  };
  visit(setback.zone.geometry.coordinates);
  return [minx, miny, maxx, maxy].map(n => n.toFixed(6)).join(",");
}
