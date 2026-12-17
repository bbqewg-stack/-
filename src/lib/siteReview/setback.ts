// 이격거리 범위: 대상 필지(여러 필지면 합친 외곽 경계)에서 지정 거리만큼 바깥으로 넓힌 영역
// 조례상 "부지 경계로부터 ○○m 이내 주거지(마을) 금지" 여부를 눈으로 확인하는 용도
import buffer from "@turf/buffer";
import union from "@turf/union";
import booleanIntersects from "@turf/boolean-intersects";
import { featureCollection, feature } from "@turf/helpers";
import type { Feature, MultiPolygon, Polygon } from "geojson";
import type { NeighborParcel, ReviewParcel } from "./types";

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

/** 지번 라벨("109-3 대", "산12임")에서 지목 약어 추출 */
export function jimokOf(jibun: string) {
  const m = jibun.replace(/\s+/g, "").match(/[가-힣]+$/);
  return m ? m[0].replace(/^산/, "") : "";
}

/** 이격 범위 안에 걸치는 주변 필지 중 지목이 '대'(대지)인 필지 — 주택이 있을 가능성이 높은 곳 */
export function residentialInSetback(setback: Setback, neighbors: NeighborParcel[]) {
  return neighbors.filter(n => {
    if (jimokOf(n.jibun) !== "대") return false;
    try {
      return booleanIntersects(setback.zone, feature(n.geometry as Polygon | MultiPolygon));
    } catch {
      return false;
    }
  });
}
