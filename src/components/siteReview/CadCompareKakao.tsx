"use client";

// 지적 위치 확인 — 카카오 위성지도 + 지적편집도 위에 우리 필지선(보정 전·후)을 겹쳐 그림
// 카카오·네이버의 지적편집도는 연속지적도의 어긋남을 항공사진에 맞게 다듬은 자료라,
// 우리 필지선(분홍)이 지적편집도 경계선과 겹치면 보정이 맞는 것.
import { useEffect, useMemo, useRef, useState } from "react";
import { describeShift, shiftGeometry, type CadShift, type CadShiftSource, type ShiftEstimate } from "@/lib/siteReview/cadastralShift";
import type { GeoGeometry, NeighborParcel, ReviewParcel } from "@/lib/siteReview/types";
import { ShiftControls, ShiftStatus } from "./CadShiftPanel";

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    kakao?: any;
  }
}

let sdkPromise: Promise<any> | null = null;
function loadKakao(): Promise<any> {
  if (window.kakao?.maps?.Map) return Promise.resolve(window.kakao);
  if (sdkPromise) return sdkPromise;
  const key = process.env.NEXT_PUBLIC_KAKAO_MAP_KEY;
  if (!key) return Promise.reject(new Error("카카오 지도 키가 설정되지 않았습니다"));
  sdkPromise = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${key}&autoload=false`;
    s.async = true;
    s.onload = () => {
      if (!window.kakao?.maps) return reject(new Error("카카오 지도를 불러오지 못했습니다"));
      window.kakao.maps.load(() => resolve(window.kakao));
    };
    s.onerror = () => reject(new Error("카카오 지도를 불러오지 못했습니다 — 카카오 개발자 사이트(developers.kakao.com)의 앱 › 플랫폼 키 › JavaScript 키 › JavaScript SDK 도메인에 이 사이트 주소를 등록해야 합니다"));
    document.head.appendChild(s);
  });
  sdkPromise.catch(() => (sdkPromise = null));
  return sdkPromise;
}

/** GeoJSON 다각형 → 카카오 경로 목록 (조각마다 [바깥, 구멍…]) */
function toPaths(kakao: any, g: GeoGeometry): any[][][] {
  const polys = (g.type === "Polygon" ? [g.coordinates] : g.coordinates) as number[][][][];
  return polys.map(rings => rings.map(r => r.map(([lng, lat]) => new kakao.maps.LatLng(lat, lng))));
}

interface Props {
  /** 보정 전(원래 좌표) 대상 필지·주변 필지 */
  parcels: ReviewParcel[];
  neighbors: NeighborParcel[];
  shift: CadShift;
  source: CadShiftSource;
  status: "idle" | "checking" | "done" | "error";
  estimate?: ShiftEstimate;
  onChange: (s: CadShift) => void;
  onClose: () => void;
}

export default function CadCompareKakao({ parcels, neighbors, shift, source, status, estimate, onChange, onClose }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const kakaoRef = useRef<any>(null);
  const shapesRef = useRef<{ after: any[]; before: any[]; around: any[] }>({ after: [], before: [], around: [] });
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [district, setDistrict] = useState(true);
  // 지적편집도 진하기(%) — 경계선과 색칠이 한 장의 그림이라 색만 따로 끌 수 없어 그림 전체를 흐리게 함
  const [cadOpacity, setCadOpacity] = useState(55);
  const [satellite, setSatellite] = useState(true);
  const [showBefore, setShowBefore] = useState(true);
  const [showAround, setShowAround] = useState(true);

  const site = useMemo(() => parcels.filter(p => p.status === "done" && p.geometry), [parcels]);

  // 지도 만들기 (한 번)
  useEffect(() => {
    let alive = true;
    const slow = setTimeout(
      () => alive && !mapRef.current && setError("카카오 지도 응답이 없습니다 — 카카오 개발자 사이트에 이 사이트 주소가 등록돼 있는지 확인이 필요합니다"),
      12000,
    );
    loadKakao()
      .then(kakao => {
        if (!alive || !boxRef.current) return;
        kakaoRef.current = kakao;
        const map = new kakao.maps.Map(boxRef.current, {
          center: new kakao.maps.LatLng(36.3, 127.8),
          level: 3,
          mapTypeId: kakao.maps.MapTypeId.HYBRID,
        });
        map.addOverlayMapTypeId(kakao.maps.MapTypeId.USE_DISTRICT);
        map.addControl(new kakao.maps.ZoomControl(), kakao.maps.ControlPosition.RIGHT);
        mapRef.current = map;
        // 대상 필지가 다 보이게
        const b = new kakao.maps.LatLngBounds();
        for (const p of site) for (const path of toPaths(kakao, p.geometry!)) for (const ll of path[0]) b.extend(ll);
        if (!b.isEmpty()) map.setBounds(b, 60, 60, 60, 60);
        setError("");
        setReady(true);
        // 창 크기가 바뀌거나 처음 그릴 때 상자 크기가 덜 잡힌 경우 → 지도 다시 맞춤(아래쪽 회색 빈칸 방지)
        const center = map.getCenter();
        requestAnimationFrame(() => {
          map.relayout();
          map.setCenter(center);
        });
      })
      .catch(e => alive && setError(e instanceof Error ? e.message : "카카오 지도를 불러오지 못했습니다"));
    // 상자 크기가 바뀔 때마다 지도 다시 맞춤
    const ro = new ResizeObserver(() => mapRef.current?.relayout());
    if (boxRef.current) ro.observe(boxRef.current);
    return () => {
      alive = false;
      clearTimeout(slow);
      ro.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 지도 종류·지적편집도 켜고 끄기
  useEffect(() => {
    const map = mapRef.current, kakao = kakaoRef.current;
    if (!ready || !map) return;
    map.setMapTypeId(satellite ? kakao.maps.MapTypeId.HYBRID : kakao.maps.MapTypeId.ROADMAP);
    map.removeOverlayMapTypeId(kakao.maps.MapTypeId.USE_DISTRICT);
    if (district) map.addOverlayMapTypeId(kakao.maps.MapTypeId.USE_DISTRICT);
  }, [ready, district, satellite]);

  // 필지선 그리기 — 보정 후(분홍 굵은 선), 보정 전(흰 점선), 주변 필지(보정 후, 가는 하늘색)
  useEffect(() => {
    const map = mapRef.current, kakao = kakaoRef.current;
    if (!ready || !map) return;
    const s = shapesRef.current;
    for (const o of [...s.after, ...s.before, ...s.around]) o.setMap(null);
    s.after = [];
    s.before = [];
    s.around = [];
    const line = (path: any[], opt: object) => new kakao.maps.Polyline({ map, path: [...path, path[0]], ...opt });
    if (showAround)
      for (const n of neighbors)
        for (const rings of toPaths(kakao, shiftGeometry(n.geometry, shift)))
          for (const r of rings) s.around.push(line(r, { strokeWeight: 1.5, strokeColor: "#22d3ee", strokeOpacity: 0.9 }));
    if (showBefore)
      for (const p of site)
        for (const rings of toPaths(kakao, p.geometry!))
          for (const r of rings) s.before.push(line(r, { strokeWeight: 2, strokeColor: "#ffffff", strokeOpacity: 0.95, strokeStyle: "shortdash" }));
    for (const p of site)
      for (const rings of toPaths(kakao, shiftGeometry(p.geometry!, shift)))
        for (const r of rings) s.after.push(line(r, { strokeWeight: 3.5, strokeColor: "#ff2bd6", strokeOpacity: 1 }));
  }, [ready, site, neighbors, shift, showBefore, showAround]);

  return (
    <div className="absolute inset-0 z-[600] flex bg-slate-900/40 backdrop-blur-[1px]">
      <div className="relative flex-1 min-w-0 m-3 mr-0 rounded-l-lg overflow-hidden bg-slate-200 ring-1 ring-black/10">
        {/* 카카오 지적편집도 그림 주소: 보통 화질 PNGSD_CAD02, 고화질 PNG_CAD02 → 둘 다 "_CAD0" 포함.
            카카오가 그림마다 opacity를 직접 넣기도 해서 !important로 덮어씀 */}
        <style>{`.cad-cmp img[src*="_CAD0"]{opacity:var(--cad-op) !important}`}</style>
        <div ref={boxRef} className="cad-cmp absolute inset-0" style={{ ["--cad-op" as string]: String(cadOpacity / 100) }} />
        {!ready && (
          <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-[13px] text-slate-600">
            {error || "카카오 지도를 불러오는 중…"}
          </div>
        )}
        {ready && (
          <div className="absolute left-3 bottom-3 z-10 rounded-md bg-white/95 shadow-lg ring-1 ring-black/10 px-3 py-2 text-[11px] text-slate-600 space-y-1">
            <Legend color="#ff2bd6" w={3.5}>검토 필지 — 보정 후 (분석에 쓰는 위치)</Legend>
            {showBefore && <Legend color="#94a3b8" w={2} dash>검토 필지 — 보정 전 (연속지적도 원래 위치)</Legend>}
            {showAround && <Legend color="#22d3ee" w={1.5}>주변 필지 — 보정 후</Legend>}
            {district && <div className="pt-0.5 text-slate-400">바탕 경계선·색 = 카카오 지적편집도</div>}
          </div>
        )}
      </div>

      <aside className="w-[340px] shrink-0 m-3 ml-0 rounded-r-lg bg-white shadow-2xl ring-1 ring-black/10 flex flex-col text-[12px] text-slate-700 overflow-y-auto">
        <div className="flex items-center justify-between px-4 pt-3.5">
          <div className="font-semibold text-[14px] text-slate-900">지적 위치 확인 · 카카오</div>
          <button onClick={onClose} className="w-7 h-7 rounded hover:bg-slate-100 text-slate-500" aria-label="닫기">
            ✕
          </button>
        </div>
        <div className="px-4 pt-2 leading-relaxed text-slate-500 space-y-1.5">
          <p>
            <b className="text-slate-700">분홍 선</b>이 카카오 지적편집도의 경계선(바탕에 보이는 필지 경계)과 겹치면 보정이 맞는 것입니다. 어긋나면 아래 화살표로
            맞추세요 — 바꾼 값은 부지 검토 화면에 바로 적용됩니다.
          </p>
          <p className="text-[11px] text-slate-400">
            지적편집도는 연속지적도를 항공사진에 맞게 다듬은 참고 자료이며 법적 경계는 아닙니다. 확인 기준으로는 도로·하천·저수지처럼 사진에서 경계가 분명한 곳을
            보세요.
          </p>
        </div>

        <ShiftStatus shift={shift} source={source} status={status} estimate={estimate} className="mx-4 mt-3" />
        <ShiftControls shift={shift} onChange={onChange} className="px-4 pt-3" />

        <div className="mx-4 mt-3 border-t border-slate-200 pt-3 space-y-1.5">
          <Toggle on={district} set={setDistrict}>카카오 지적편집도</Toggle>
          {district && (
            <div className="pl-6 pb-1">
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-500 shrink-0">진하기</span>
                <input
                  type="range"
                  min={15}
                  max={100}
                  step={5}
                  value={cadOpacity}
                  onChange={e => setCadOpacity(Number(e.target.value))}
                  className="flex-1 accent-[#0b1b33]"
                />
                <span className="w-9 text-right tabular-nums text-[11px]">{cadOpacity}%</span>
              </div>
              <p className="text-[10.5px] text-slate-400 leading-snug">흐리게 하면 위성사진의 논두렁·밭둑이 비쳐 보여 실제 경계와 비교하기 쉽습니다</p>
            </div>
          )}
          <Toggle on={satellite} set={setSatellite}>위성사진 (끄면 일반 지도)</Toggle>
          <Toggle on={showBefore} set={setShowBefore}>보정 전 위치 (흰 점선)</Toggle>
          <Toggle on={showAround} set={setShowAround}>주변 필지</Toggle>
        </div>

        <div className="mt-auto px-4 py-3 flex gap-1.5">
          <button
            onClick={() => onChange({ dx: 0, dy: 0 })}
            className="h-8 flex-1 rounded-md bg-slate-100 text-slate-700 font-medium hover:bg-slate-200"
            title="연속지적도 원래 위치로"
          >
            원래 위치로
          </button>
          <button onClick={onClose} className="h-8 flex-1 rounded-md bg-[#0b1b33] text-white font-medium hover:bg-[#13294a]">
            확인 완료 ({describeShift(shift)})
          </button>
        </div>
      </aside>
    </div>
  );
}

function Legend({ color, w, dash, children }: { color: string; w: number; dash?: boolean; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-6 shrink-0" style={{ borderTop: `${w}px ${dash ? "dashed" : "solid"} ${color}` }} />
      {children}
    </div>
  );
}

function Toggle({ on, set, children }: { on: boolean; set: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex items-center gap-2 cursor-pointer select-none">
      <input type="checkbox" checked={on} onChange={e => set(e.target.checked)} className="accent-[#0b1b33]" />
      {children}
    </label>
  );
}
