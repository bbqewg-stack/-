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
