"use client";

import "leaflet/dist/leaflet.css";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type * as Leaflet from "leaflet";
import { VERDICT_STYLE } from "@/lib/siteReview/regulations";
import { ELEVATION_SOURCE, getElevation } from "@/lib/siteReview/elevation";
import type { MapOverlay, NeighborParcel, ReviewParcel } from "@/lib/siteReview/types";
import { BUILDING_KIND_LABEL, type Setback, type SetbackBuilding } from "@/lib/siteReview/setback";
import { layoutModules, type LayoutResult } from "@/lib/siteReview/autoLayout";

export type MeasureMode = "none" | "distance" | "elevation";

export interface SiteReviewMapHandle {
  fitAll: () => void;
  fitIds: (ids: string[]) => void;
  focus: (id: string) => void;
  clearMeasure: () => void;
  /** 이격거리 범위 전체가 보이게 */
  fitSetback: () => void;
}

interface Props {
  parcels: ReviewParcel[];
  neighbors: NeighborParcel[];
  showNeighbors: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  measureMode: MeasureMode;
  /** 부지 외곽 이격거리 범위 */
  setback?: Setback | null;
  /** 이격 범위 안 건물 (용도 분류·거리) */
  buildings?: SetbackBuilding[];
  /** 경사도·음영 지도 이미지 (있으면 필지 채움을 옅게) */
  overlays?: MapOverlay[];
  /** 마우스 위치의 오버레이 값 (HTML) — 없으면 툴팁 없음 */
  probe?: (lng: number, lat: number) => string | null;
  /** 규칙 자동 배치 결과 (안쪽선·블록) */
  layout?: LayoutResult | null;
}

interface Profile {
  /** 정밀 표고로 계산된 표본 비율 (0~1) */
  preciseRatio: number;
  total: number;
  points: { d: number; h: number }[];
  start: number;
  end: number;
  min: number;
  max: number;
  ascent: number;
  descent: number;
}

const LABEL_MIN_ZOOM = 16;
const NEIGHBOR_LABEL_MIN_ZOOM = 18;
const NEIGHBOR_MIN_ZOOM = 15;
const NEIGHBOR_LABEL_CAP = 500;
const MEASURE_COLOR = "#38bdf8";

function shortJibun(label: string) {
  // "109-3 답" → "109-3답" (지번+지목 약어)
  return label.replace(/\s+/g, "");
}

export const fmtDist = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m.toFixed(1)} m`);

const SiteReviewMap = forwardRef<SiteReviewMapHandle, Props>(function SiteReviewMap(
  { parcels, neighbors, showNeighbors, selectedId, onSelect, measureMode, setback = null, buildings = [], overlays = [], probe, layout = null },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const LRef = useRef<typeof Leaflet | null>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const targetLayerRef = useRef<Leaflet.LayerGroup | null>(null);
  const targetLabelRef = useRef<Leaflet.LayerGroup | null>(null);
  const neighborLayerRef = useRef<Leaflet.LayerGroup | null>(null);
  const neighborLabelRef = useRef<Leaflet.LayerGroup | null>(null);
  const measureLayerRef = useRef<Leaflet.LayerGroup | null>(null);
  const setbackLayerRef = useRef<Leaflet.LayerGroup | null>(null);
  const overlayLayerRef = useRef<Leaflet.LayerGroup | null>(null);
  const layoutLayerRef = useRef<Leaflet.LayerGroup | null>(null);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const overlaysRef = useRef(overlays);
  overlaysRef.current = overlays;
  const probeRef = useRef(probe);
  probeRef.current = probe;
  const probeTipRef = useRef<Leaflet.Tooltip | null>(null);
  const setbackDataRef = useRef({ setback, buildings });
  setbackDataRef.current = { setback, buildings };
  const polyById = useRef(new Map<string, Leaflet.GeoJSON>());
  const neighborData = useRef<{ jibun: string; center: Leaflet.LatLng }[]>([]);
  const onSelectRef = useRef(onSelect);
  const readyRef = useRef(false);
  const pendingRender = useRef<() => void>(() => {});
  const modeRef = useRef<MeasureMode>(measureMode);
  const showNeighborsRef = useRef(showNeighbors);

  // 진행 중인 거리 측정
  const draft = useRef<{ pts: Leaflet.LatLng[]; line: Leaflet.Polyline | null; rubber: Leaflet.Polyline | null; tip: Leaflet.Tooltip | null }>({
    pts: [], line: null, rubber: null, tip: null,
  });
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);

  useEffect(() => {
    onSelectRef.current = onSelect;
    showNeighborsRef.current = showNeighbors;
  });

  // ── 측정 함수 ──
  const cancelDraft = () => {
    const d = draft.current;
    d.rubber?.remove();
    d.tip?.remove();
    if (d.pts.length < 2) d.line?.remove();
    draft.current = { pts: [], line: null, rubber: null, tip: null };
  };

  const vertexLabel = (L: typeof Leaflet, at: Leaflet.LatLng, html: string, layer: Leaflet.LayerGroup) =>
    L.marker(at, { interactive: false, icon: L.divIcon({ className: "sr-measure-label", html: `<span>${html}</span>`, iconSize: [0, 0] }) }).addTo(layer);

  const addDistancePoint = (ll: Leaflet.LatLng) => {
    const L = LRef.current, map = mapRef.current, layer = measureLayerRef.current;
    if (!L || !map || !layer) return;
    const d = draft.current;
    const last = d.pts[d.pts.length - 1];
    // 더블클릭 시 같은 지점이 중복 추가되는 것 방지
    if (last && map.latLngToContainerPoint(last).distanceTo(map.latLngToContainerPoint(ll)) < 4) return;
    d.pts.push(ll);
    if (!d.line) d.line = L.polyline([], { color: MEASURE_COLOR, weight: 3, interactive: false }).addTo(layer);
    d.line.setLatLngs(d.pts);
    L.circleMarker(ll, { radius: 4, color: "#fff", weight: 2, fillColor: MEASURE_COLOR, fillOpacity: 1, interactive: false }).addTo(layer);
    const total = d.pts.reduce((s, p, i) => (i ? s + map.distance(d.pts[i - 1], p) : 0), 0);
    vertexLabel(L, ll, d.pts.length === 1 ? "시작" : fmtDist(total), layer);
  };

  const finishDistance = async () => {
    const map = mapRef.current;
    const pts = [...draft.current.pts];
    draft.current.rubber?.remove();
    draft.current.tip?.remove();
    draft.current = { pts: [], line: null, rubber: null, tip: null };
    if (!map || pts.length < 2) return;

    // 경로를 따라 등간격 표본 → 종단면
    const segs = pts.slice(1).map((p, i) => map.distance(pts[i], p));
    const total = segs.reduce((a, b) => a + b, 0);
    const n = Math.min(80, Math.max(12, Math.ceil(total / 8)));
    const samples: { d: number; lat: number; lng: number }[] = [];
    for (let k = 0; k <= n; k++) {
      let target = (total * k) / n, i = 0;
      while (i < segs.length - 1 && target > segs[i]) target -= segs[i++];
      const t = segs[i] ? Math.min(1, target / segs[i]) : 0;
      samples.push({
        d: (total * k) / n,
        lat: pts[i].lat + (pts[i + 1].lat - pts[i].lat) * t,
        lng: pts[i].lng + (pts[i + 1].lng - pts[i].lng) * t,
      });
    }
    setProfileLoading(true);
    setProfile(null);
    try {
      const es = await Promise.all(samples.map(s => getElevation(s.lat, s.lng)));
      const hs = es.map(e => e.h);
      const preciseRatio = es.filter(e => e.precise).length / es.length;
      const points = samples.map((s, i) => ({ d: s.d, h: hs[i] }));
      let ascent = 0, descent = 0;
      for (let i = 1; i < hs.length; i++) {
        const dh = hs[i] - hs[i - 1];
        if (dh > 0) ascent += dh; else descent -= dh;
      }
      setProfile({ preciseRatio, total, points, start: hs[0], end: hs[hs.length - 1], min: Math.min(...hs), max: Math.max(...hs), ascent, descent });
    } catch {
      setProfile(null);
    } finally {
      setProfileLoading(false);
    }
  };

  const addElevationPoint = async (ll: Leaflet.LatLng) => {
    const L = LRef.current, layer = measureLayerRef.current;
    if (!L || !layer) return;
    L.circleMarker(ll, { radius: 5, color: "#fff", weight: 2, fillColor: "#f97316", fillOpacity: 1, interactive: false }).addTo(layer);
    const label = vertexLabel(L, ll, "표고 조회 중…", layer);
    try {
      const { h, precise } = await getElevation(ll.lat, ll.lng);
      const tag = precise ? "" : ` <small title="${ELEVATION_SOURCE.coarse}">(30m 참고)</small>`;
      label.setIcon(L.divIcon({ className: "sr-measure-label is-elev", html: `<span>EL. ${h.toFixed(1)} m${tag}</span>`, iconSize: [0, 0] }));
    } catch {
      label.setIcon(L.divIcon({ className: "sr-measure-label", html: `<span>표고 조회 실패</span>`, iconSize: [0, 0] }));
    }
  };

  const handleMeasureClick = (ll: Leaflet.LatLng) => {
    if (modeRef.current === "distance") addDistancePoint(ll);
    else if (modeRef.current === "elevation") addElevationPoint(ll);
  };

  const clearMeasure = () => {
    cancelDraft();
    measureLayerRef.current?.clearLayers();
    setProfile(null);
  };

  // ── 초기화 ──
  useEffect(() => {
    let disposed = false;
    let ro: ResizeObserver | null = null;
    import("leaflet").then(L => {
      if (disposed || !containerRef.current || mapRef.current) return;
      LRef.current = L;
      const map = L.map(containerRef.current, {
        center: [36.3, 127.9],
        zoom: 7,
        maxZoom: 21,
        zoomControl: false,
        attributionControl: false,
        preferCanvas: true,
      });
      L.control.zoom({ position: "bottomright" }).addTo(map);
      L.control.scale({ position: "bottomleft", imperial: false }).addTo(map);

      const key = process.env.NEXT_PUBLIC_VWORLD_KEY;
      L.tileLayer(`https://xdworld.vworld.kr/2d/Satellite/service/{z}/{x}/{y}.jpeg?apikey=${key}`, {
        maxZoom: 21,
        maxNativeZoom: 19,
      }).addTo(map);
      L.tileLayer(`https://xdworld.vworld.kr/2d/Hybrid/service/{z}/{x}/{y}.png?apikey=${key}`, {
        maxZoom: 21,
        maxNativeZoom: 19,
        opacity: 0.85,
      }).addTo(map);

      // 경사도·음영 이미지는 필지 선 아래 별도 층
      map.createPane("srRaster").style.zIndex = "390";
      overlayLayerRef.current = L.layerGroup().addTo(map);
      neighborLayerRef.current = L.layerGroup().addTo(map);
      neighborLabelRef.current = L.layerGroup().addTo(map);
      setbackLayerRef.current = L.layerGroup().addTo(map);
      layoutLayerRef.current = L.layerGroup().addTo(map);
      targetLayerRef.current = L.layerGroup().addTo(map);
      targetLabelRef.current = L.layerGroup().addTo(map);
      measureLayerRef.current = L.layerGroup().addTo(map);

      const syncZoomClass = () => {
        const z = map.getZoom();
        containerRef.current?.classList.toggle("sr-hide-labels", z < LABEL_MIN_ZOOM);
        // 저배율에서는 주변 필지 선이 뭉쳐 보이므로 숨김
        const nl = neighborLayerRef.current;
        if (nl) {
          if (z < NEIGHBOR_MIN_ZOOM && map.hasLayer(nl)) map.removeLayer(nl);
          if (z >= NEIGHBOR_MIN_ZOOM && !map.hasLayer(nl)) map.addLayer(nl);
        }
      };
      map.on("zoomend", syncZoomClass);
      map.on("moveend", () => renderNeighborLabels());
      map.on("click", e => {
        if (modeRef.current === "none") onSelectRef.current(null);
        else handleMeasureClick(e.latlng);
      });
      map.on("dblclick", () => {
        if (modeRef.current === "distance") finishDistance();
      });
      map.on("mousemove", e => {
        // 음영 지도 칸 값 툴팁
        const html = modeRef.current === "none" ? probeRef.current?.(e.latlng.lng, e.latlng.lat) : null;
        if (html) {
          if (!probeTipRef.current) probeTipRef.current = L.tooltip({ direction: "top", offset: [0, -10], className: "sr-tooltip" });
          probeTipRef.current.setLatLng(e.latlng).setContent(html);
          if (!map.hasLayer(probeTipRef.current)) probeTipRef.current.addTo(map);
        } else if (probeTipRef.current && map.hasLayer(probeTipRef.current)) map.removeLayer(probeTipRef.current);
        const d = draft.current;
        if (modeRef.current !== "distance" || d.pts.length === 0) return;
        const last = d.pts[d.pts.length - 1];
        if (!d.rubber) d.rubber = L.polyline([], { color: MEASURE_COLOR, weight: 2, dashArray: "6 6", interactive: false }).addTo(measureLayerRef.current!);
        d.rubber.setLatLngs([last, e.latlng]);
        const total = d.pts.reduce((s, p, i) => (i ? s + map.distance(d.pts[i - 1], p) : 0), 0) + map.distance(last, e.latlng);
        if (!d.tip) d.tip = L.tooltip({ permanent: true, direction: "right", offset: [12, 0], className: "sr-tooltip" });
        d.tip.setLatLng(e.latlng).setContent(`${fmtDist(total)} · 더블클릭으로 완료`);
        if (!map.hasLayer(d.tip)) d.tip.addTo(map);
      });
      syncZoomClass();

      // 결과표 접기/펼치기 등으로 컨테이너 크기가 바뀌면 지도 다시 맞춤
      ro = new ResizeObserver(() => map.invalidateSize({ pan: false }));
      ro.observe(containerRef.current);

      mapRef.current = map;
      readyRef.current = true;
      pendingRender.current();
      renderSetback();
      renderOverlays();
      renderLayout();
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancelDraft();
      if (e.key === "Enter" && modeRef.current === "distance") finishDistance();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      disposed = true;
      ro?.disconnect();
      window.removeEventListener("keydown", onKey);
      mapRef.current?.remove();
      mapRef.current = null;
      readyRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── 측정 모드 전환 ──
  useEffect(() => {
    modeRef.current = measureMode;
    const map = mapRef.current;
    if (!map) return;
    cancelDraft();
    if (measureMode === "distance") map.doubleClickZoom.disable();
    else map.doubleClickZoom.enable();
    containerRef.current?.classList.toggle("sr-measuring", measureMode !== "none");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measureMode]);

  // ── 주변 필지 라벨: 고배율에서 화면 안의 것만 그림 ──
  function renderNeighborLabels() {
    const L = LRef.current, map = mapRef.current, layer = neighborLabelRef.current;
    if (!L || !map || !layer) return;
    layer.clearLayers();
    if (!showNeighborsRef.current || map.getZoom() < NEIGHBOR_LABEL_MIN_ZOOM) return;
    const bounds = map.getBounds();
    let n = 0;
    for (const nb of neighborData.current) {
      if (!bounds.contains(nb.center)) continue;
      if (++n > NEIGHBOR_LABEL_CAP) break;
      L.marker(nb.center, {
        interactive: false,
        icon: L.divIcon({ className: "sr-nb-label", html: `<span>${nb.jibun}</span>`, iconSize: [0, 0] }),
      }).addTo(layer);
    }
  }

  // ── 대상 필지 렌더 ──
  const dimParcels = overlays.length > 0;
  useEffect(() => {
    const render = () => {
      const L = LRef.current, tl = targetLayerRef.current, ll = targetLabelRef.current;
      if (!L || !tl || !ll) return;
      tl.clearLayers();
      ll.clearLayers();
      polyById.current.clear();
      const dim = overlaysRef.current.length > 0;
      for (const p of parcels) {
        if (p.status !== "done" || !p.geometry || !p.verdict) continue;
        const st = VERDICT_STYLE[p.verdict];
        const selected = p.id === selectedId;
        const layer = L.geoJSON(p.geometry as GeoJSON.Geometry, {
          style: {
            color: selected ? "#ffffff" : st.stroke,
            weight: selected ? 3.5 : 2,
            fillColor: st.fill,
            fillOpacity: dim ? 0.04 : selected ? 0.55 : 0.38,
          },
        });
        layer.on("click", e => {
          L.DomEvent.stopPropagation(e);
          // 측정 중에는 필지 위를 눌러도 측정 지점으로 처리
          if (modeRef.current !== "none") handleMeasureClick(e.latlng);
          else onSelectRef.current(p.id);
        });
        layer.on("dblclick", e => {
          if (modeRef.current === "distance") {
            L.DomEvent.stopPropagation(e);
            finishDistance();
          }
        });
        layer.bindTooltip(`${p.jibun} · ${p.landChar?.jimok ?? ""} · ${p.verdict}`, { sticky: true, className: "sr-tooltip" });
        layer.addTo(tl);
        polyById.current.set(p.id, layer);

        const center = layer.getBounds().getCenter();
        L.marker(center, {
          interactive: false,
          icon: L.divIcon({
            className: "sr-target-label",
            html: `<span class="${selected ? "is-selected" : ""}">${p.jibun}</span>`,
            iconSize: [0, 0],
          }),
        }).addTo(ll);
      }
    };
    if (readyRef.current) render();
    else pendingRender.current = render;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parcels, selectedId, dimParcels]);

  // ── 주변 필지 렌더 ──
  useEffect(() => {
    const L = LRef.current, nl = neighborLayerRef.current;
    if (!L || !nl) return;
    nl.clearLayers();
    neighborData.current = [];
    if (!showNeighbors) {
      renderNeighborLabels();
      return;
    }
    for (const nb of neighbors) {
      const layer = L.geoJSON(nb.geometry as GeoJSON.Geometry, {
        interactive: false,
        style: { color: "#ffffff", weight: 0.8, opacity: 0.55, fill: false },
      });
      layer.addTo(nl);
      neighborData.current.push({ jibun: shortJibun(nb.jibun), center: layer.getBounds().getCenter() });
    }
    renderNeighborLabels();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [neighbors, showNeighbors]);

  // ── 이격거리 범위 ──
  function renderSetback() {
    const L = LRef.current, layer = setbackLayerRef.current;
    if (!L || !layer) return;
    layer.clearLayers();
    const { setback, buildings } = setbackDataRef.current;
    if (!setback) return;
    L.geoJSON(setback.zone as GeoJSON.Feature, {
      interactive: false,
      style: { color: "#f97316", weight: 2.5, dashArray: "8 6", fillColor: "#f97316", fillOpacity: 0.07 },
    }).addTo(layer);
    L.geoJSON(setback.outline as GeoJSON.Feature, {
      interactive: false,
      style: { color: "#fdba74", weight: 1.5, fill: false },
    }).addTo(layer);
    const STYLE = {
      house: { color: "#dc2626", weight: 2, fillColor: "#ef4444", fillOpacity: 0.7 },
      other: { color: "#f59e0b", weight: 1.5, fillColor: "#fbbf24", fillOpacity: 0.35 },
      unknown: { color: "#94a3b8", weight: 1.2, fillColor: "#cbd5e1", fillOpacity: 0.3 },
    } as const;
    for (const b of buildings) {
      const g = L.geoJSON(b.geometry as GeoJSON.Geometry, { style: STYLE[b.kind] });
      const use = b.uses?.length ? b.uses.map(u => u.name).join(", ") : "건축물대장 정보 없음";
      g.bindTooltip(
        `<b>${BUILDING_KIND_LABEL[b.kind]}</b> · 경계에서 ${b.distance < 1 ? "0m (경계 내)" : `${Math.round(b.distance)}m`}<br>${b.name ? `${b.name} · ` : ""}${b.address}${b.floors ? ` · 지상 ${b.floors}층` : ""}<br><span style="opacity:.75">대장 용도(필지): ${use}</span>`,
        { sticky: true, className: "sr-tooltip" },
      );
      g.addTo(layer);
    }
    // 범위 북쪽 끝에 거리 표시
    const b = L.geoJSON(setback.zone as GeoJSON.Feature).getBounds();
    L.marker([b.getNorth(), b.getCenter().lng], {
      interactive: false,
      icon: L.divIcon({ className: "sr-setback-label", html: `<span>부지 경계 +${setback.distance}m</span>`, iconSize: [0, 0] }),
    }).addTo(layer);
  }

  // ── 규칙 자동 배치 (모듈 칸을 캔버스로 — 수천 장도 가볍게) ──
  function renderLayout() {
    const L = LRef.current, layer = layoutLayerRef.current;
    if (!L || !layer) return;
    layer.clearLayers();
    const r = layoutRef.current;
    if (!r) return;
    const renderer = L.canvas({ padding: 0.3 });
    if (r.insetArea) {
      L.geoJSON(r.insetArea as GeoJSON.Feature, {
        interactive: false,
        style: { color: "#ef4444", weight: 1.8, dashArray: "6 4", fill: false },
      }).addTo(layer);
    }
    for (const b of r.blocks) {
      for (const m of layoutModules(b, r.options)) {
        L.polygon(m.map(([lng, lat]) => [lat, lng] as [number, number]), {
          renderer,
          interactive: false,
          color: "#e2e8f0",
          weight: 0.6,
          fillColor: "#1d4ed8",
          fillOpacity: 0.85,
        }).addTo(layer);
      }
    }
  }

  useEffect(() => {
    renderLayout();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);

  // ── 경사도·음영 이미지 ──
  function renderOverlays() {
    const L = LRef.current, layer = overlayLayerRef.current;
    if (!L || !layer) return;
    layer.clearLayers();
    for (const o of overlaysRef.current) {
      const [w, s, e, n] = o.bounds;
      L.imageOverlay(o.url, [[s, w], [n, e]], { pane: "srRaster", opacity: o.opacity, interactive: false, className: "sr-raster" }).addTo(layer);
    }
  }

  useEffect(() => {
    renderOverlays();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlays]);

  useEffect(() => {
    renderSetback();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setback, buildings]);

  useImperativeHandle(ref, () => ({
    fitAll() {
      this.fitIds([...polyById.current.keys()]);
    },
    fitSetback() {
      const L = LRef.current, map = mapRef.current, sb = setbackDataRef.current.setback;
      if (!L || !map || !sb) return;
      map.fitBounds(L.geoJSON(sb.zone as GeoJSON.Feature).getBounds(), { padding: [40, 40], maxZoom: 18 });
    },
    fitIds(ids) {
      const L = LRef.current, map = mapRef.current;
      if (!L || !map) return;
      const b = L.latLngBounds([]);
      for (const id of ids) {
        const l = polyById.current.get(id);
        if (l) b.extend(l.getBounds());
      }
      if (b.isValid()) map.fitBounds(b, { padding: [56, 56], maxZoom: 18 });
    },
    focus(id) {
      const map = mapRef.current;
      const layer = polyById.current.get(id);
      if (!map || !layer) return;
      map.fitBounds(layer.getBounds(), { padding: [120, 120], maxZoom: 19 });
    },
    clearMeasure,
  }));

  return (
    <div className="absolute inset-0">
      <div ref={containerRef} className="absolute inset-0 bg-slate-900" />
      {measureMode !== "none" && (
        <div className="absolute top-16 left-4 z-[500] rounded-md bg-[#0b1b33]/90 text-white text-[12px] px-3 py-2 shadow-lg leading-relaxed pointer-events-none">
          {measureMode === "distance" ? (
            <>지도를 클릭해 지점을 추가하고 <b>더블클릭</b>(또는 Enter)으로 완료 · Esc 취소</>
          ) : (
            <>지도를 클릭하면 해당 지점의 <b>표고</b>를 표시합니다</>
          )}
        </div>
      )}
      {(profile || profileLoading) && (
        <ProfilePanel profile={profile} loading={profileLoading} onClose={() => setProfile(null)} />
      )}
    </div>
  );
});

function ProfilePanel({ profile: p, loading, onClose }: { profile: Profile | null; loading: boolean; onClose: () => void }) {
  const W = 300, H = 96, PAD = 4;
  let path = "", area = "";
  if (p) {
    const span = Math.max(1, p.max - p.min);
    const xy = p.points.map(pt => [PAD + (pt.d / p.total) * (W - PAD * 2), PAD + (1 - (pt.h - p.min) / span) * (H - PAD * 2)]);
    path = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    area = `${path} L${xy[xy.length - 1][0].toFixed(1)},${H} L${xy[0][0].toFixed(1)},${H} Z`;
  }
  const grade = p ? ((p.end - p.start) / p.total) * 100 : 0;
  return (
    <div className="absolute bottom-24 right-4 z-[600] w-[332px] rounded-lg bg-white shadow-2xl ring-1 ring-black/10 overflow-hidden">
      <div className="flex items-center px-4 h-10 border-b border-slate-200 bg-slate-50">
        <span className="text-[13px] font-semibold text-slate-900">거리 · 종단 측정</span>
        <button onClick={onClose} className="ml-auto w-7 h-7 rounded-md hover:bg-slate-200 text-slate-500" aria-label="닫기">✕</button>
      </div>
      {loading || !p ? (
        <div className="px-4 py-8 text-center text-[12px] text-slate-500">{loading ? "표고 자료를 불러오는 중…" : "표고를 불러오지 못했습니다"}</div>
      ) : (
        <div className="px-4 py-3">
          <div className="grid grid-cols-3 gap-y-2 text-[11px] text-slate-500">
            <Metric label="총 거리" value={fmtDist(p.total)} strong />
            <Metric label="고저차" value={`${(p.end - p.start).toFixed(1)} m`} strong />
            <Metric label="평균 경사" value={`${grade.toFixed(1)}% (${((Math.atan(Math.abs(grade) / 100) * 180) / Math.PI).toFixed(1)}°)`} strong />
            <Metric label="시점 표고" value={`${p.start.toFixed(1)} m`} />
            <Metric label="종점 표고" value={`${p.end.toFixed(1)} m`} />
            <Metric label="최고 / 최저" value={`${p.max.toFixed(0)} / ${p.min.toFixed(0)} m`} />
          </div>
          <svg viewBox={`0 0 ${W} ${H}`} className="mt-3 w-full h-24 rounded bg-slate-50 ring-1 ring-slate-200">
            <path d={area} fill="#38bdf833" />
            <path d={path} fill="none" stroke="#0284c7" strokeWidth="1.8" />
          </svg>
          <div className="mt-1 flex justify-between text-[10px] text-slate-400 tabular-nums">
            <span>0 m</span>
            <span>누적 오르막 {p.ascent.toFixed(0)} m · 내리막 {p.descent.toFixed(0)} m</span>
            <span>{fmtDist(p.total)}</span>
          </div>
          <div className={`mt-2 text-[10px] ${p.preciseRatio === 1 ? "text-emerald-600" : "text-slate-400"}`}>
            표고:{" "}
            {p.preciseRatio === 1
              ? ELEVATION_SOURCE.precise
              : p.preciseRatio === 0
                ? ELEVATION_SOURCE.coarse
                : `일부 구간 정밀 표고 (${Math.round(p.preciseRatio * 100)}%), 나머지 30m 참고값`}
          </div>
        </div>
      )}
    </div>
  );
}

function Metric({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <div>{label}</div>
      <div className={`tabular-nums ${strong ? "text-[13px] font-semibold text-slate-900" : "text-[12px] text-slate-700"}`}>{value}</div>
    </div>
  );
}

export default SiteReviewMap;
