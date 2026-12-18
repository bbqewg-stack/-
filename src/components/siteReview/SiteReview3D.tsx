"use client";

// 3D 지형 보기 — VWorld 위성영상 + 정밀 표고(국토지리정보원 등고선 기반, /api/terrain) 위에 검토 필지 표시
import "maplibre-gl/dist/maplibre-gl.css";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type * as ML from "maplibre-gl";
import { VERDICT_STYLE } from "@/lib/siteReview/regulations";
import { getElevation } from "@/lib/siteReview/elevation";
import type { GeoGeometry, MapOverlay, NeighborParcel, ReviewParcel } from "@/lib/siteReview/types";
import { createSunRaysLayer, type SunRaysData } from "./sunRaysLayer";
import { layoutModules, type LayoutResult } from "@/lib/siteReview/autoLayout";
import type { Setback, SetbackBuilding } from "@/lib/siteReview/setback";

export interface SiteReview3DHandle {
  fitAll: () => void;
  fitIds: (ids: string[]) => void;
  focus: (id: string) => void;
  /** 일조 분석 지점으로 이동 (남쪽을 바라보는 시점 — 태양 궤적과 남측 능선이 한눈에 보이게) */
  flyToPoint: (lat: number, lng: number) => void;
  /** 이격거리 범위 전체가 보이게 */
  fitSetback: () => void;
  /** 부지 전체를 북쪽 위로 내려다보기 (음영 지도 확인용). rightPad: 오른쪽 패널 폭(px) */
  fitSite: (rightPad?: number) => void;
  /** 현재 3D 화면 캡처 (라벨 포함). cropRight: 오른쪽에서 잘라낼 CSS px (분석 패널 영역) */
  capture: (cropRight?: number) => Promise<{ data: string; w: number; h: number } | null>;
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
  setback?: Setback | null;
  buildings?: SetbackBuilding[];
  /** 경사도·음영 지도 이미지 (지형 위에 덮어 표시) */
  overlays?: MapOverlay[];
  /** 마우스 위치의 오버레이 값 (HTML) — 없으면 툴팁 없음 */
  probe?: (lng: number, lat: number) => string | null;
  /** 규칙 자동 배치 결과 */
  layout?: LayoutResult | null;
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
  { parcels, neighbors, showNeighbors, selectedId, onSelect, exaggeration, sunRays = null, picking = false, onPick, focusPoint = null, setback = null, buildings = [], overlays = [], probe, layout = null },
  ref,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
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
  const dataRef = useRef({ parcels, neighbors, showNeighbors, selectedId, exaggeration, setback, buildings, overlays, layout });
  dataRef.current = { parcels, neighbors, showNeighbors, selectedId, exaggeration, setback, buildings, overlays, layout };
  const overlayIds = useRef<string[]>([]);
  const probeRef = useRef(probe);
  probeRef.current = probe;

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
    const { parcels, neighbors, showNeighbors, selectedId, setback, buildings, layout } = dataRef.current;
    const empty = { type: "FeatureCollection" as const, features: [] };
    (map.getSource("layout") as ML.GeoJSONSource).setData({
      type: "FeatureCollection",
      features: layout
        ? [
            ...(layout.insetArea ? [{ ...(layout.insetArea as GeoJSON.Feature), properties: { kind: "inset" } }] : []),
            ...layout.blocks.flatMap(b =>
              layoutModules(b, layout.options).map(m => ({
                type: "Feature" as const,
                properties: { kind: "module" },
                geometry: { type: "Polygon" as const, coordinates: [[...m, m[0]]] },
              })),
            ),
          ]
        : [],
    });
    (map.getSource("setback") as ML.GeoJSONSource).setData(
      setback ? { type: "FeatureCollection", features: [setback.zone as GeoJSON.Feature] } : empty,
    );
    (map.getSource("buildings") as ML.GeoJSONSource).setData({
      type: "FeatureCollection",
      features: setback ? buildings.map(b => ({ type: "Feature" as const, properties: { kind: b.kind }, geometry: b.geometry as GeoJSON.Geometry })) : [],
    });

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
    syncOverlays();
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

  // ── 경사도·음영 이미지 (필지 채움 아래, 지형에 덮음) ──
  const syncOverlays = () => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const list = dataRef.current.overlays;
    for (const id of overlayIds.current)
      if (!list.some(o => o.id === id)) {
        map.removeLayer(`ov-${id}`);
        map.removeSource(`ov-${id}`);
      }
    for (const o of list) {
      const [w, s, e, n] = o.bounds;
      const coordinates: [[number, number], [number, number], [number, number], [number, number]] = [[w, n], [e, n], [e, s], [w, s]];
      const src = map.getSource(`ov-${o.id}`) as ML.ImageSource | undefined;
      if (src) src.updateImage({ url: o.url, coordinates });
      else {
        map.addSource(`ov-${o.id}`, { type: "image", url: o.url, coordinates });
        map.addLayer(
          { id: `ov-${o.id}`, type: "raster", source: `ov-${o.id}`, paint: { "raster-opacity": o.opacity, "raster-resampling": "nearest", "raster-fade-duration": 0 } },
          "parcels-fill",
        );
      }
      map.setPaintProperty(`ov-${o.id}`, "raster-opacity", o.opacity);
    }
    overlayIds.current = list.map(o => o.id);
    syncParcelDim();
  };

  // 경사도·음영 이미지나 배치 모듈이 있으면 필지 바탕을 흐리게 (모듈을 덮지 않게)
  const syncParcelDim = () => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const { overlays, layout } = dataRef.current;
    const dim = overlays.length > 0 || !!layout?.blocks.length;
    map.setPaintProperty("parcels-fill", "fill-opacity", dim ? 0.04 : ["case", ["==", ["get", "selected"], 1], 0.6, 0.42]);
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
            setback: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
            buildings: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
            layout: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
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
            { id: "setback-fill", type: "fill", source: "setback", paint: { "fill-color": "#f97316", "fill-opacity": 0.08 } },
            {
              id: "layout-modules",
              type: "fill",
              source: "layout",
              filter: ["==", ["get", "kind"], "module"],
              paint: { "fill-color": "#1d4ed8", "fill-opacity": 0.9, "fill-outline-color": "#e2e8f0" },
            },
            {
              id: "layout-inset",
              type: "line",
              source: "layout",
              filter: ["==", ["get", "kind"], "inset"],
              paint: { "line-color": "#ef4444", "line-width": 1.8, "line-dasharray": [3, 2] },
            },
            {
              id: "setback-line",
              type: "line",
              source: "setback",
              paint: { "line-color": "#f97316", "line-width": 3, "line-dasharray": [3, 2] },
            },
            {
              id: "buildings-fill",
              type: "fill",
              source: "buildings",
              paint: {
                "fill-color": ["match", ["get", "kind"], "house", "#ef4444", "other", "#fbbf24", "#cbd5e1"],
                "fill-opacity": ["match", ["get", "kind"], "house", 0.75, 0.4],
              },
            },
            {
              id: "buildings-line",
              type: "line",
              source: "buildings",
              paint: { "line-color": ["match", ["get", "kind"], "house", "#dc2626", "other", "#f59e0b", "#94a3b8"], "line-width": 1.5 },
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
        // 오른쪽 드래그 회전: 기본 '원형' 방식은 화면 중심 아래에서 반대로 돌고 중심 근처에서 각도가 튐
        // → '직선' 방식(좌우 이동량만큼 일정하게 회전)으로
        dragRotate: { around: "center", movement: "linear" },
        // 회전·기울기 속도 (기본 0.8 / -0.5 → 천천히)
        rotateSpeed: 0.2,
        pitchSpeed: -0.15,
        // 북쪽 근처(기본 7°)에서 정북으로 갑자기 붙는 동작 끔
        bearingSnap: 0,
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
      // 음영 지도 칸 값 툴팁
      const tip = new ml.Popup({ closeButton: false, closeOnClick: false, className: "sr-probe", offset: 14, maxWidth: "360px" });
      map.on("mousemove", e => {
        const html = probeRef.current?.(e.lngLat.lng, e.lngLat.lat);
        if (html) tip.setLngLat(e.lngLat).setHTML(html).addTo(map);
        else tip.remove();
      });
      map.getCanvas().addEventListener("mouseleave", () => tip.remove());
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
  }, [sunRays]);

  useEffect(() => {
    const map = mapRef.current;
    if (map) map.getCanvas().style.cursor = picking ? "crosshair" : "";
  }, [picking]);

  useEffect(() => {
    syncData();
    syncParcelDim();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parcels, neighbors, showNeighbors, selectedId, setback, buildings, layout]);

  useEffect(() => {
    syncOverlays();
  }, [overlays]);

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
    fitSite(rightPad = 0) {
      const map = mapRef.current, box = allBox();
      if (!map || !Number.isFinite(box[0])) return;
      const cam = map.cameraForBounds([[box[0], box[1]], [box[2], box[3]]], {
        padding: { top: 120, bottom: 90, left: 90, right: 90 + rightPad },
        bearing: 0,
        maxZoom: 18.2,
      });
      if (cam) map.flyTo({ ...cam, pitch: 35, bearing: 0, duration: 1200, essential: true });
    },
    fitSetback() {
      const sb = dataRef.current.setback;
      if (sb) fitBox(geomBox(sb.zone.geometry as GeoGeometry), true);
    },
    capture(cropRight = 0) {
      const map = mapRef.current, root = rootRef.current;
      if (!map || !root) return Promise.resolve(null);
      return new Promise(resolve => {
        map.once("render", () => {
          try {
            const src = map.getCanvas();
            const scale = src.width / src.clientWidth;
            // 오른쪽 패널 영역을 빼고, 분석 지점이 아래쪽 1/4 지점에 오도록 4:3으로 자름
            const cw = src.clientWidth - (cropRight > 0 && src.clientWidth - cropRight > src.clientWidth * 0.45 ? cropRight : 0);
            const ch = Math.min(src.clientHeight, cw * 0.75);
            const fp = focusRef.current;
            const py = fp ? map.project([fp.lng, fp.lat]).y : src.clientHeight / 2;
            const oy = Math.max(0, Math.min(src.clientHeight - ch, py - ch * 0.75));
            const out = document.createElement("canvas");
            out.width = Math.round(cw * scale);
            out.height = Math.round(ch * scale);
            const ctx = out.getContext("2d")!;
            ctx.drawImage(src, 0, oy * scale, out.width, out.height, 0, 0, out.width, out.height);
            ctx.translate(0, -oy * scale);
            // HTML 라벨(시각·지번)을 그대로 그려 넣음
            const base = src.getBoundingClientRect();
            for (const el of root.querySelectorAll<HTMLElement>(".sr-sun-label, .sr-3d-label")) {
              if (el.style.display === "none") continue;
              const r = el.getBoundingClientRect();
              if (r.width === 0) continue;
              const cs = getComputedStyle(el);
              const x = (r.left - base.left) * scale, y = (r.top - base.top) * scale, w = r.width * scale, h = r.height * scale;
              ctx.fillStyle = cs.backgroundColor;
              ctx.beginPath();
              ctx.roundRect(x, y, w, h, Math.min(h / 2, parseFloat(cs.borderRadius) * scale || 4 * scale));
              ctx.fill();
              ctx.fillStyle = cs.color;
              ctx.font = `${cs.fontWeight} ${parseFloat(cs.fontSize) * scale}px ${cs.fontFamily}`;
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillText(el.textContent ?? "", x + w / 2, y + h / 2 + scale * 0.5);
            }
            resolve({ data: out.toDataURL("image/jpeg", 0.92), w: out.width, h: out.height });
          } catch {
            resolve(null);
          }
        });
        map.triggerRepaint();
      });
    },
    focus(id) {
      const p = dataRef.current.parcels.find(q => q.id === id);
      if (p?.geometry) fitBox(geomBox(p.geometry), true, 18);
    },
  }));

  return (
    <div ref={rootRef} className="absolute inset-0">
      {/* maplibre가 컨테이너에 position:relative를 지정하므로 별도 래퍼에 100% 크기로 둔다 */}
      <div className="absolute inset-0 bg-slate-900">
        <div ref={containerRef} style={{ width: "100%", height: "100%" }} />
        <div ref={labelHostRef} className="absolute inset-0 pointer-events-none overflow-hidden z-[2]" />
      </div>
      {/* 안내·지형 배지: 툴바가 줄바꿈돼도 겹치지 않게 지도 하단(범례 오른쪽)에 둔다 */}
      <div className="absolute bottom-8 left-[248px] z-[5] flex flex-col items-start gap-1.5 pointer-events-none">
      <div className="rounded-md bg-[#0b1b33]/85 text-white text-[12px] px-3 py-1.5 shadow-lg">
        <b>3D 지형</b> · 마우스 <b>오른쪽 드래그</b>(또는 Ctrl+드래그)로 회전·기울기
      </div>
      {terrain && (
        <div
          className={`rounded-md px-3 py-1.5 text-[12px] font-medium shadow-lg flex items-center gap-2 ${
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
    </div>
  );
});

export default SiteReview3D;
