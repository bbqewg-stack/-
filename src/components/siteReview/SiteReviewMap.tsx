"use client";

import "leaflet/dist/leaflet.css";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import type * as Leaflet from "leaflet";
import { VERDICT_STYLE } from "@/lib/siteReview/regulations";
import type { NeighborParcel, ReviewParcel } from "@/lib/siteReview/types";

export interface SiteReviewMapHandle {
  fitAll: () => void;
  fitIds: (ids: string[]) => void;
  focus: (id: string) => void;
}

interface Props {
  parcels: ReviewParcel[];
  neighbors: NeighborParcel[];
  showNeighbors: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

const LABEL_MIN_ZOOM = 16;
const NEIGHBOR_LABEL_MIN_ZOOM = 18;
const NEIGHBOR_MIN_ZOOM = 15;
const NEIGHBOR_LABEL_CAP = 500;

function shortJibun(label: string) {
  // "109-3 답" → "109-3답" (지번+지목 약어)
  return label.replace(/\s+/g, "");
}

const SiteReviewMap = forwardRef<SiteReviewMapHandle, Props>(function SiteReviewMap(
  { parcels, neighbors, showNeighbors, selectedId, onSelect },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const LRef = useRef<typeof Leaflet | null>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const targetLayerRef = useRef<Leaflet.LayerGroup | null>(null);
  const targetLabelRef = useRef<Leaflet.LayerGroup | null>(null);
  const neighborLayerRef = useRef<Leaflet.LayerGroup | null>(null);
  const neighborLabelRef = useRef<Leaflet.LayerGroup | null>(null);
  const polyById = useRef(new Map<string, Leaflet.GeoJSON>());
  const neighborData = useRef<{ jibun: string; center: Leaflet.LatLng }[]>([]);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const readyRef = useRef(false);
  const pendingRender = useRef<() => void>(() => {});

  // ── 초기화 ──
  useEffect(() => {
    let disposed = false;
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

      neighborLayerRef.current = L.layerGroup().addTo(map);
      neighborLabelRef.current = L.layerGroup().addTo(map);
      targetLayerRef.current = L.layerGroup().addTo(map);
      targetLabelRef.current = L.layerGroup().addTo(map);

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
      map.on("click", () => onSelectRef.current(null));
      syncZoomClass();

      mapRef.current = map;
      readyRef.current = true;
      pendingRender.current();
    });
    return () => {
      disposed = true;
      mapRef.current?.remove();
      mapRef.current = null;
      readyRef.current = false;
    };
  }, []);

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
  const showNeighborsRef = useRef(showNeighbors);
  showNeighborsRef.current = showNeighbors;

  // ── 대상 필지 렌더 ──
  useEffect(() => {
    const render = () => {
      const L = LRef.current, tl = targetLayerRef.current, ll = targetLabelRef.current;
      if (!L || !tl || !ll) return;
      tl.clearLayers();
      ll.clearLayers();
      polyById.current.clear();
      for (const p of parcels) {
        if (p.status !== "done" || !p.geometry || !p.verdict) continue;
        const st = VERDICT_STYLE[p.verdict];
        const selected = p.id === selectedId;
        const layer = L.geoJSON(p.geometry as GeoJSON.Geometry, {
          style: {
            color: selected ? "#ffffff" : st.stroke,
            weight: selected ? 3.5 : 2,
            fillColor: st.fill,
            fillOpacity: selected ? 0.55 : 0.38,
          },
        });
        layer.on("click", e => {
          L.DomEvent.stopPropagation(e);
          onSelectRef.current(p.id);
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
  }, [parcels, selectedId]);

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
     
  }, [neighbors, showNeighbors]);

  useImperativeHandle(ref, () => ({
    fitAll() {
      this.fitIds([...polyById.current.keys()]);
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
  }));

  return <div ref={containerRef} className="absolute inset-0 bg-slate-900" />;
});

export default SiteReviewMap;
