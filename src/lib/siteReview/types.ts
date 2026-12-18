import type { Finding, LandChar, LandUseItem, Verdict } from "./regulations";

export type GeoGeometry = {
  type: "Polygon" | "MultiPolygon";
  coordinates: number[][][] | number[][][][];
};

export type ParcelStatus = "pending" | "loading" | "done" | "error";

export interface ReviewParcel {
  id: string;
  group: number;
  region: string;
  jibun: string;
  address: string;
  status: ParcelStatus;
  error?: string;
  pnu?: string;
  refined?: string;
  point?: { lat: number; lng: number };
  geometry?: GeoGeometry | null;
  landChar?: LandChar | null;
  landUses?: LandUseItem[];
  verdict?: Verdict;
  findings?: Finding[];
}

export interface NeighborParcel {
  pnu: string;
  jibun: string;
  geometry: GeoGeometry;
}

export const GROUP_COLORS = ["#2563eb", "#7c3aed", "#0891b2", "#db2777", "#ea580c", "#4f46e5", "#0d9488", "#9333ea"];

/** 지도 위 래스터 오버레이 (경사도·부지 음영 지도) — 웹 메르카토르 격자 이미지 */
export interface MapOverlay {
  id: string;
  url: string;
  /** [서, 남, 동, 북] */
  bounds: [number, number, number, number];
  opacity: number;
}

/** 실제 도로 중심선 (국토지리정보원 1:5,000 수치지형도 도로중심선 — 지목과 무관하게 농로·소로·임도 포함) */
export interface RoadLine {
  /** 경위도 선 (여러 조각이면 여러 개) */
  lines: [number, number][][];
  /** 도로 폭(m) — 자료에 없으면 0 */
  width: number;
  name: string;
  /** 수치지형도 도로 구분·포장 코드 (참고) */
  kind: string;
  pave: string;
}
