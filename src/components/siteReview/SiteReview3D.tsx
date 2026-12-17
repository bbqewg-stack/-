"use client";

// 3D 지형 보기 — VWorld 위성영상 + 정밀 표고(국토지리정보원 등고선 기반, /api/terrain) 위에 검토 필지 표시
import "maplibre-gl/dist/maplibre-gl.css";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type * as ML from "maplibre-gl";
import { VERDICT_STYLE } from "@/lib/siteReview/regulations";
import { getElevation } from "@/lib/siteReview/elevation";
import type { GeoGeometry, NeighborParcel, ReviewParcel } from "@/lib/siteReview/types";
import { createSunRaysLayer, type SunRaysData } from "./sunRaysLayer";

export interface SiteReview3DHandle {
  fitAll: () => void;
  fitIds: (ids: string[]) => void;
  focus: (id: string) => void;
  /** 일조 분석 지점으로 이동 (남쪽을 바라보는 시점 — 태양 궤적과 남측 능선이 한눈에 보이게) */
  flyToPoint: (lat: number, lng: number) => void;
}

interface Props {
  parcels: ReviewParcel[];
  neighbors: NeighborParcel[];
  showNeighbors: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  exaggeration: number;
  /** 일조 분석 광선 (없으면 표시 안 함) */
  sunRays?: SunRaysData | null;
  /** 지점 선택 모드 — 지도 클릭 위치를 onPick으로 전달 */
  picking?: boolean;
  onPick?: (lat: number, lng: number) => void;
  /** 이 지점으로 카메라 이동 (남향 시점) */
  focusPoint?: { lat: number; lng: number } | null;
}

const PITCH = 62;
const BEARING = -25;

type Box = [number, number, number, number];

function geomBox(g: GeoGeometry, box: Box = [Infinity, Infinity, -Infinity, -Infinity]): Box {
  const visit = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === "number") {
      const [x, y] = c as number[];
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
    } else if (Array.isArray(c)) c.forEach(visit);
  };
  visit(g.coordinates);
  return box;
}

const SiteReview3D = forwardRef<SiteReview3DHandle, Props>(function SiteReview3D(
  { parcels, neighbors, showNeighbors, selectedId, onSelect, exaggeration, sunRays = null, picking = false, onPick, focusPoint = null },
  ref,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<ML.Map | null>(null);
  const mlRef = useRef<typeof ML | null>(null);
  const markersRef = useRef<ML.Marker[]>([]);
  const readyRef = useRef(false);
  // 화면 중앙 지점의 지형 자료 종류 (정밀 등고선 / 30m)
  const [terrain, setTerrain] = useState<"checking" | "precise" | "coarse" | null>(null);
  const checkSeq = useRef(0);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const pickRef = useRef({ picking, onPick });
  pickRef.current = { picking, onPick };
  const labelHostRef = useRef<HTMLDivElement>(null);
  const sunRef = useRef<ReturnType<typeof createSunRaysLayer> | null>(null);
  const sunMarkerRef = useRef<ML.Marker | null>(null);
  const focusRef = useRef(focusPoint);
  focusRef.current = focusPoint;
  const sunDataRef = useRef(sunRays);
  sunDataRef.current = sunRays;
  const dataRef = useRef({ parcels, neighbors, showNeighbors, selectedId, exaggeration });
  dataRef.current = { parcels, neighbors, showNeighbors, selectedId, exaggeration };

  const fitBox = (box: Box, animate: boolean, maxZoom = 17.2) => {
    const map = mapRef.current;
    if (!map || !Number.isFinite(box[0])) return;
    const cam = map.cameraForBounds([[box[0], box[1]], [box[2], box[3]]], { padding: 90, bearing: BEARING, maxZoom });
    if (!cam) return;
    const opts = { ...cam, pitch: PITCH, bearing: BEARING };
    if (animate) map.flyTo({ ...opts, duration: 1400, essential: true });
    else map.jumpTo(opts);
  };

  const allBox = () => {
    let box: Box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of dataRef.current.parcels) if (p.status === "done" && p.geometry) box = geomBox(p.geometry, box);
    return box;
  };

  // ── 데이터 → 지도 ──
  const syncData = () => {
    const map = mapRef.current, ml = mlRef.current;
    if (!map || !ml || !readyRef.current) return;
    const { parcels, neighbors, showNeighbors, selectedId } = dataRef.current;

    const features = parcels
      .filter(p => p.status === "done" && p.geometry && p.verdict)
      .map(p => {
        const st = VERDICT_STYLE[p.verdict!];
        return {
          type: "Feature" as const,
          properties: { id: p.id, fill: st.fill, stroke: st.stroke, selected: p.id === selectedId ? 1 : 0 },
          geometry: p.geometry as GeoJSON.Geometry,
        };
      });
    (map.getSource("parcels") as ML.GeoJSONSource).setData({ type: "FeatureCollection", features });
    (map.getSource("neighbors") as ML.GeoJSONSource).setData({
      type: "FeatureCollection",
      features: showNeighbors
        ? neighbors.map(n => ({ type: "Feature" as const, properties: {}, geometry: n.geometry as GeoJSON.Geometry }))
        : [],
    });

    // 지번 라벨 (HTML 마커 — 지형 높이에 맞춰 표시)
    markersRef.current.forEach(m => m.remove());
    markersRef.current = [];
    for (const p of parcels) {
      if (p.status !== "done" || !p.geometry) continue;
      const b = geomBox(p.geometry);
      const at: [number, number] = p.point ? [p.point.lng, p.point.lat] : [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
      const el = document.createElement("div");
      el.className = `sr-3d-label${p.id === selectedId ? " is-selected" : ""}`;
      el.textContent = p.jibun;
      el.addEventListener("click", e => {
        e.stopPropagation();
        const { picking, onPick } = pickRef.current;
        if (picking && onPick) return onPick(at[1], at[0]); // 지점 선택 중엔 라벨 위치를 분석 지점으로
        onSelectRef.current(p.id);
      });
      markersRef.current.push(new ml.Marker({ element: el, anchor: "bottom" }).setLngLat(at).addTo(map));
    }
  };

  // ── 초기화 ──
  useEffect(() => {
    let disposed = false;
    let ro: ResizeObserver | null = null;
    (async () => {
      const ml = await import("maplibre-gl");
      if (disposed || !containerRef.current) return;
      mlRef.current = ml;
      // 워커는 public/maplibre 에 복사된 파일 사용 (scripts/copy-maplibre-worker.mjs)
      ml.setWorkerUrl(`${window.location.origin}/maplibre/maplibre-gl-worker.mjs?v=${ml.getVersion()}`);
      const key = process.env.NEXT_PUBLIC_VWORLD_KEY;
      const origin = window.location.origin;
      const map = new ml.Map({
        container: containerRef.current,
        style: {
          version: 8,
          sources: {
            sat: {
              type: "raster",
              tiles: [`https://xdworld.vworld.kr/2d/Satellite/service/{z}/{x}/{y}.jpeg?apikey=${key}`],
              tileSize: 256,
              maxzoom: 19,
              attribution: "국토교통부 VWorld",
            },
            hybrid: {
              type: "raster",
              tiles: [`https://xdworld.vworld.kr/2d/Hybrid/service/{z}/{x}/{y}.png?apikey=${key}`],
              tileSize: 256,
              maxzoom: 19,
            },
            dem: {
              type: "raster-dem",
              tiles: [`${origin}/api/terrain/{z}/{x}/{y}.png`],
              tileSize: 256,
              maxzoom: 15,
              encoding: "terrarium",
              attribution: "표고: 국토지리정보원 등고선 · AWS Terrain Tiles",
            },
            parcels: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
            neighbors: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
          },
          layers: [
            { id: "sat", type: "raster", source: "sat" },
            { id: "hybrid", type: "raster", source: "hybrid", paint: { "raster-opacity": 0.85 } },
            {
              id: "neighbors-line",
              type: "line",
              source: "neighbors",
              minzoom: 14,
              paint: { "line-color": "#ffffff", "line-opacity": 0.55, "line-width": 0.8 },
            },
            {
              id: "parcels-fill",
              type: "fill",
              source: "parcels",
              paint: {
                "fill-color": ["get", "fill"],
                "fill-opacity": ["case", ["==", ["get", "selected"], 1], 0.6, 0.42],
              },
            },
            {
              id: "parcels-line",
              type: "line",
              source: "parcels",
              paint: {
                "line-color": ["case", ["==", ["get", "selected"], 1], "#ffffff", ["get", "stroke"]],
                "line-width": ["case", ["==", ["get", "selected"], 1], 3.5, 2.2],
              },
            },
          ],
          sky: {
            "sky-color": "#7fb3e6",
            "horizon-color": "#dbe8f5",
            "fog-color": "#dbe8f5",
            "sky-horizon-blend": 0.6,
            "horizon-fog-blend": 0.6,
            "fog-ground-blend": 0.85,
          },
          terrain: { source: "dem", exaggeration: dataRef.current.exaggeration },
        },
        center: [127.8, 36.3],
        zoom: 7,
        pitch: PITCH,
        bearing: BEARING,
        maxPitch: 80,
        // 오른쪽 드래그 회전·기울기 속도 (기본 0.8 / -0.5 → 천천히)
        rotateSpeed: 0.3,
        pitchSpeed: -0.22,
        attributionControl: { compact: true },
      });
      mapRef.current = map;
      map.addControl(new ml.NavigationControl({ visualizePitch: true, showZoom: true, showCompass: true }), "top-right");

      map.on("load", () => {
        if (disposed) return;
        readyRef.current = true;
        if (labelHostRef.current) {
          sunRef.current = createSunRaysLayer(ml, labelHostRef.current);
          map.addLayer(sunRef.current.layer);
          syncSun();
        }
        syncData();
        if (focusRef.current) flyToPoint(focusRef.current.lat, focusRef.current.lng, false);
        else fitBox(allBox(), false);
      });
      const checkTerrain = () => {
        if (map.getZoom() < 12) return setTerrain(null);
        const c = map.getCenter();
        const seq = ++checkSeq.current;
        setTerrain("checking");
        getElevation(c.lat, c.lng)
          .then(r => seq === checkSeq.current && setTerrain(r.precise ? "precise" : "coarse"))
          .catch(() => seq === checkSeq.current && setTerrain(null));
      };
      map.on("moveend", checkTerrain);
      map.on("click", e => {
        const { picking, onPick } = pickRef.current;
        if (picking && onPick) onPick(e.lngLat.lat, e.lngLat.lng);
      });
      map.on("click", "parcels-fill", e => {
        if (pickRef.current.picking) return;
        const id = e.features?.[0]?.properties?.id as string | undefined;
        if (id) onSelectRef.current(id);
      });
      map.on("mouseenter", "parcels-fill", () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", "parcels-fill", () => (map.getCanvas().style.cursor = ""));

      ro = new ResizeObserver(() => map.resize());
      ro.observe(containerRef.current);
    })();
    return () => {
      disposed = true;
      ro?.disconnect();
      markersRef.current.forEach(m => m.remove());
      markersRef.current = [];
      sunMarkerRef.current?.remove();
      sunMarkerRef.current = null;
      sunRef.current = null;
      mapRef.current?.remove();
      mapRef.current = null;
      readyRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const flyToPoint = (lat: number, lng: number, animate: boolean) => {
    const map = mapRef.current;
    if (!map) return;
    // 오른쪽 분석 패널(약 400px)을 피해 지점을 화면 왼쪽 아래에 둔다
    const cam = { center: [lng, lat] as [number, number], zoom: 16.2, pitch: 58, bearing: 180, offset: [-200, 70] as [number, number] };
    if (animate) map.flyTo({ ...cam, duration: 1400, essential: true });
    else map.easeTo({ ...cam, duration: 0 }); // jumpTo는 offset을 지원하지 않음
  };

  const focusKey = focusPoint ? `${focusPoint.lat},${focusPoint.lng}` : "";
  useEffect(() => {
    if (focusPoint && readyRef.current) flyToPoint(focusPoint.lat, focusPoint.lng, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  // ── 일조 분석 광선 ──
  const syncSun = () => {
    const map = mapRef.current, ml = mlRef.current, d = sunDataRef.current;
    if (!map || !ml || !readyRef.current) return;
    sunRef.current?.setData(d);
    if (!d) {
      sunMarkerRef.current?.remove();
      sunMarkerRef.current = null;
      return;
    }
    if (!sunMarkerRef.current) {
      const el = document.createElement("div");
      el.className = "sr-sun-origin";
      sunMarkerRef.current = new ml.Marker({ element: el, anchor: "center" });
    }
    sunMarkerRef.current.setLngLat([d.lng, d.lat]).addTo(map);
  };

  useEffect(() => {
    syncSun();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sunRays]);

  useEffect(() => {
    const map = mapRef.current;
    if (map) map.getCanvas().style.cursor = picking ? "crosshair" : "";
  }, [picking]);

  useEffect(() => {
    syncData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parcels, neighbors, showNeighbors, selectedId]);

  useEffect(() => {
    const map = mapRef.current;
    if (map && readyRef.current) map.setTerrain({ source: "dem", exaggeration });
  }, [exaggeration]);

  useImperativeHandle(ref, () => ({
    fitAll() {
      fitBox(allBox(), true);
    },
    fitIds(ids) {
      let box: Box = [Infinity, Infinity, -Infinity, -Infinity];
      for (const p of dataRef.current.parcels) if (ids.includes(p.id) && p.geometry) box = geomBox(p.geometry, box);
      fitBox(box, true);
    },
    flyToPoint(lat, lng) {
      flyToPoint(lat, lng, true);
    },
    focus(id) {
      const p = dataRef.current.parcels.find(q => q.id === id);
      if (p?.geometry) fitBox(geomBox(p.geometry), true, 18);
    },
  }));

  return (
    <div className="absolute inset-0">
      {/* maplibre가 컨테이너에 position:relative를 지정하므로 별도 래퍼에 100% 크기로 둔다 */}
      <div className="absolute inset-0 bg-slate-900">
        <div ref={containerRef} style={{ width: "100%", height: "100%" }} />
        <div ref={labelHostRef} className="absolute inset-0 pointer-events-none overflow-hidden z-[2]" />
      </div>
      <div className="absolute top-16 left-4 z-[5] rounded-md bg-[#0b1b33]/85 text-white text-[12px] px-3 py-2 shadow-lg leading-relaxed pointer-events-none">
        <b>3D 지형</b> · 마우스 <b>오른쪽 드래그</b>(또는 Ctrl+드래그)로 회전·기울기
      </div>
      {terrain && (
        <div
          className={`absolute top-[106px] left-4 z-[5] rounded-md px-3 py-1.5 text-[12px] font-medium shadow-lg pointer-events-none flex items-center gap-2 ${
            terrain === "precise" ? "bg-emerald-600 text-white" : terrain === "coarse" ? "bg-amber-500 text-white" : "bg-white/90 text-slate-600"
          }`}
        >
          <span className={`w-2 h-2 rounded-full ${terrain === "checking" ? "bg-slate-400 animate-pulse" : "bg-white"}`} />
          {terrain === "precise" && "정밀 지형 · 국토지리정보원 1:5,000 등고선"}
          {terrain === "coarse" && "30m 지형 · 이 지역은 정밀 자료 없음 (참고용)"}
          {terrain === "checking" && "지형 자료 확인 중…"}
        </div>
      )}
    </div>
  );
});

export default SiteReview3D;
