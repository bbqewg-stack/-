"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AppHeader from "@/components/AppHeader";
import SiteReviewMap, { type MeasureMode, SiteReviewMapHandle } from "@/components/siteReview/SiteReviewMap";
import SiteReview3D, { type SiteReview3DHandle } from "@/components/siteReview/SiteReview3D";
import SolarPanel, { SOLAR_PANEL_W, type SolarPoint } from "@/components/siteReview/SolarPanel";
import SavedReviews, { type SavePayload } from "@/components/siteReview/SavedReviews";
import RecentSearches, { useRecentSearches } from "@/components/siteReview/RecentSearches";
import LayoutPanel from "@/components/siteReview/LayoutPanel";
import SheetExport from "@/components/siteReview/SheetExport";
import CadShiftPanel from "@/components/siteReview/CadShiftPanel";
import CadCompareKakao from "@/components/siteReview/CadCompareKakao";
import { openProposal, proposalFromLayout } from "@/lib/siteReview/proposalFromLayout";
import { fetchRoads } from "@/lib/siteReview/roads";
import { estimateSiteSunHours, layoutCenter, type SiteSunHours } from "@/lib/siteReview/siteSunHours";
import { useProposalDefaults } from "@/lib/proposalDefaultsClient";
import { defaultStationName } from "@/lib/siteReview/sheet";
import { DEFAULT_LAYOUT_OPTIONS, normalizeLayoutOptions, runAutoLayout, TERRAIN_MODE_LABEL, type LayoutOptions, type LayoutResult } from "@/lib/siteReview/autoLayout";
import type { SavedReview } from "@/lib/siteReview/savedReviews";
import type { SunRaysData } from "@/components/siteReview/sunRaysLayer";
import { buildSetback, classifyBuildings, DEFAULT_SETBACK, setbackBbox, SETBACK_DISTANCES, type RawBuilding } from "@/lib/siteReview/setback";
import { analyzeSlope, DEFAULT_SLOPE_LIMIT, overShare, SLOPE_LIMITS, slopeClasses, slopeImage, type SlopeAnalysis, type SlopeStats } from "@/lib/siteReview/slope";
import { buildForestMask } from "@/lib/siteReview/forest";
import { LOSS_CLASSES, shadeAt, WINTER_CLASSES, type ShadeMap, type ShadeMetric } from "@/lib/siteReview/shadeMap";
import { findRoadAddressLines, parseParcelText } from "@/lib/siteReview/parseParcels";
import { buildDxf } from "@/lib/siteReview/dxf";
import { evaluate, LEVEL_STYLE, VERDICT_STYLE, type Verdict } from "@/lib/siteReview/regulations";
import { describeShift, estimateCadastralShift, fetchRoadsInBox, isZeroShift, shiftParcels, shiftNeighbors, ZERO_SHIFT, type CadShift, type CadShiftSource, type ShiftEstimate } from "@/lib/siteReview/cadastralShift";
import { GROUP_COLORS, type GeoGeometry, type MapOverlay, type NeighborParcel, type ReviewParcel } from "@/lib/siteReview/types";

const CONCURRENCY = 4;
const NEIGHBOR_RADII = [50, 100, 150, 200, 250, 300];
const DEFAULT_NEIGHBOR_RADIUS = 200;
const PY = 0.3025;
const LAST_INPUT_KEY = "site_review_last_input";

type Filter = "전체" | Verdict | "오류";

interface CadState {
  shift: CadShift;
  source: CadShiftSource;
  status: "idle" | "checking" | "done" | "error";
  estimate?: ShiftEstimate;
}

/** 지적 어긋남 추정: 가장 넓은 묶음 주변 250m의 도로 필지와 수치지형도 도로선을 맞춰 봄 (원래 좌표 기준) */
async function estimateShiftFor(done: ReviewParcel[]): Promise<ShiftEstimate | null> {
  const byGroup = new Map<number, ReviewParcel[]>();
  for (const p of done) if (p.geometry) byGroup.set(p.group, [...(byGroup.get(p.group) ?? []), p]);
  const area = (l: ReviewParcel[]) => l.reduce((a, p) => a + (p.landChar?.area ?? 0), 0);
  const site = [...byGroup.values()].sort((a, b) => area(b) - area(a))[0];
  if (!site) return null;
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (const p of site) {
    const b = geometryBounds(p.geometry!);
    minx = Math.min(minx, b.minx); miny = Math.min(miny, b.miny);
    maxx = Math.max(maxx, b.maxx); maxy = Math.max(maxy, b.maxy);
  }
  const m = 250, lat = (miny + maxy) / 2;
  const dLat = m / 110950, dLng = m / (110950 * Math.cos((lat * Math.PI) / 180));
  const cx = (minx + maxx) / 2, cy = (miny + maxy) / 2;
  // 너무 넓은 묶음은 중심 주변만 (API 범위 제한)
  const hw = Math.min((maxx - minx) / 2 + dLng, 0.028), hh = Math.min((maxy - miny) / 2 + dLat, 0.023);
  const bbox = [cx - hw, cy - hh, cx + hw, cy + hh].map(n => n.toFixed(6)).join(",");
  const [nb, roads] = await Promise.all([
    fetch(`/api/site-review/neighbors?bbox=${bbox}`).then(r => r.json()).catch(() => null),
    fetchRoadsInBox([{ type: "Polygon", coordinates: [[[cx - hw, cy - hh], [cx + hw, cy - hh], [cx + hw, cy + hh], [cx - hw, cy + hh], [cx - hw, cy - hh]]] }]),
  ]);
  if (!nb?.ok || !roads) return null;
  return estimateCadastralShift(nb.features as NeighborParcel[], site, roads);
}

interface Resolution {
  status: "loading" | "ok" | "ambiguous" | "none";
  candidates: string[];
  chosen?: string;
}

const fmt = (n: number, d = 0) => n.toLocaleString("ko-KR", { maximumFractionDigits: d, minimumFractionDigits: d });

function geometryBounds(g: GeoGeometry) {
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  const walk = (a: unknown) => {
    if (Array.isArray(a) && typeof a[0] === "number") {
      const [x, y] = a as number[];
      if (x < minx) minx = x; if (x > maxx) maxx = x;
      if (y < miny) miny = y; if (y > maxy) maxy = y;
    } else if (Array.isArray(a)) a.forEach(walk);
  };
  walk(g.coordinates);
  return { minx, miny, maxx, maxy };
}

/** 일조 분석 기본 지점: 필지 대표점(없으면 경계 중심) */
function parcelPoint(p: ReviewParcel): SolarPoint | null {
  let lat = p.point?.lat, lng = p.point?.lng;
  if ((lat === undefined || lng === undefined) && p.geometry) {
    const b = geometryBounds(p.geometry);
    lat = (b.miny + b.maxy) / 2;
    lng = (b.minx + b.maxx) / 2;
  }
  if (lat === undefined || lng === undefined) return null;
  return { lat, lng, label: p.refined ?? p.address };
}

/** 도로명 주소 줄을 뺀 입력 (변환 전·실패 줄의 건물번호를 지번으로 오인하지 않도록) */
function withoutRoadLines(text: string): string {
  const road = new Set(findRoadAddressLines(text).map(r => r.line));
  return road.size ? text.split("\n").filter((_, i) => !road.has(i)).join("\n") : text;
}

export default function SiteReviewPage() {
  const [input, setInput] = useState("");
  // 조회한 그대로의 필지 (연속지적도 원래 좌표) — 화면·분석에는 아래 지적 위치 보정을 적용한 parcels를 씀
  const [rawParcels, setParcels] = useState<ReviewParcel[]>([]);
  const [rawNeighbors, setNeighbors] = useState<NeighborParcel[]>([]);
  // ── 지적 위치 보정: 연속지적도가 위성사진·지형과 어긋난 곳(지적 불부합)은 필지 전체를 평행 이동 ──
  const [cad, setCad] = useState<CadState>({ shift: ZERO_SHIFT, source: "none", status: "idle" });
  const cadShift = cad.shift;
  const parcels = useMemo(() => shiftParcels(rawParcels, cadShift), [rawParcels, cadShift]);
  const neighbors = useMemo(() => shiftNeighbors(rawNeighbors, cadShift), [rawNeighbors, cadShift]);
  /** 이번 조회의 보정값이 정해지면 풀리는 약속 (저장된 부지의 자동 배치가 기다림) */
  const cadReadyRef = useRef<Promise<CadShift>>(Promise.resolve(ZERO_SHIFT));
  const [neighborState, setNeighborState] = useState<"idle" | "loading" | "done" | "error">("idle");
  // 주변 필지 반경 (지도 표시·CAD 검토 범위 공통)
  const [radius, setRadius] = useState(DEFAULT_NEIGHBOR_RADIUS);
  const radiusRef = useRef(DEFAULT_NEIGHBOR_RADIUS); // 반경은 changeRadius에서만 바뀜
  const [showNeighbors, setShowNeighbors] = useState(true);
  const [running, setRunning] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("전체");
  const mapRef = useRef<SiteReviewMapHandle>(null);
  const runIdRef = useRef(0);
  const [lastRunInput, setLastRunInput] = useState<string | null>(null);
  const [measureMode, setMeasureMode] = useState<MeasureMode>("none");
  const [view3d, setView3d] = useState(false);
  const [exaggeration, setExaggeration] = useState(1);
  const map3dRef = useRef<SiteReview3DHandle>(null);
  // 일조·음영 분석
  const [solarOpen, setSolarOpen] = useState(false);
  const [solarPoint, setSolarPoint] = useState<SolarPoint | null>(null);
  const [solarPicking, setSolarPicking] = useState(false);
  const [sunRays, setSunRays] = useState<SunRaysData | null>(null);
  const [tableOpen, setTableOpen] = useState(true);
  const [resolutions, setResolutions] = useState<Record<string, Resolution>>({});
  // 지도 이동 요청: 필지가 지도에 그려진 뒤(자식 effect 이후) 실행되도록 effect로 처리
  const [fitToken, setFitToken] = useState(0);

  // 최근 검색 (내 계정 최근 5건, 서버 보관)
  const recent = useRecentSearches();
  const recordRecent = recent.record;

  // 입력은 이 창(탭)에서만 보관: 새로고침·메뉴 이동 후에는 남고, 창을 닫으면 지워짐
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.removeItem(LAST_INPUT_KEY); // 예전 버전이 남긴 영구 보관분 정리
        const saved = sessionStorage.getItem(LAST_INPUT_KEY);
        if (saved) setInput(v => v || saved);
      } catch {}
    }, 0);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    try {
      if (input) sessionStorage.setItem(LAST_INPUT_KEY, input);
      else sessionStorage.removeItem(LAST_INPUT_KEY);
    } catch {}
  }, [input]);

  // ── 도로명 주소 → 지번 변환 ──
  // "아산시 탕정면 탕정로 212"처럼 도로명 주소가 있는 줄은 조회 버튼을 누를 때 건물 위치의 지번으로 바꿔 입력란에 다시 씀
  // (입력 도중 자동으로 바꾸면 건물번호를 덜 친 상태로 엉뚱한 번지가 될 수 있어 버튼 시점에만).
  // 변환 전·실패한 줄은 지번 목록 인식에서 뺌 (건물번호를 지번으로 잘못 읽지 않도록)
  const roadLines = useMemo(() => findRoadAddressLines(input), [input]);
  const [roadBusy, setRoadBusy] = useState(false);
  // 변환 결과 안내 — 변환한 그 입력이 그대로 있을 때만 보임 (다른 주소를 입력하면 사라짐)
  const [roadResult, setRoadResult] = useState<{ text: string; notes: { from: string; to: string }[]; errors: { address: string; error: string }[] } | null>(null);
  const roadNotes = roadResult?.text === input ? roadResult.notes : [];
  const roadErrors = roadResult ? roadResult.errors.filter(e => roadLines.some(r => r.address === e.address)) : [];
  const convertRoadLines = async (text: string): Promise<string> => {
    const todo = findRoadAddressLines(text);
    if (todo.length === 0) return text;
    setRoadBusy(true);
    const results = await Promise.all(
      todo.map(async r => {
        try {
          const d = await (await fetch(`/api/site-review/road?address=${encodeURIComponent(r.address)}`)).json();
          return { r, to: d.ok ? (d.jibunAddress as string) : "", error: d.ok ? "" : d.error ?? "변환 실패" };
        } catch {
          return { r, to: "", error: "변환 실패" };
        }
      })
    );
    setRoadBusy(false);
    const lines = text.split("\n");
    for (const x of results) if (x.to) lines[x.r.line] = x.to;
    const next = lines.join("\n");
    setRoadResult({
      text: next,
      notes: results.filter(x => x.to).map(x => ({ from: x.r.address, to: x.to })),
      errors: results.filter(x => !x.to).map(x => ({ address: x.r.address, error: x.error })),
    });
    return next;
  };
  const runWithRoads = async () => {
    if (roadLines.length === 0) return run();
    const next = await convertRoadLines(input);
    setInput(next);
    if (parseParcelText(withoutRoadLines(next)).length > 0) run(next);
  };

  const preview = useMemo(() => parseParcelText(withoutRoadLines(input)), [input]);
  const previewCount = preview.reduce((s, g) => s + g.parcels.length, 0);

  // ── 행정구역 자동완성: 생략·약칭 주소를 정식 법정동으로 확인 ──
  useEffect(() => {
    const pending = [...new Set(preview.map(g => g.region))].filter(r => r && !resolutions[r]);
    if (pending.length === 0) return;
    const t = setTimeout(async () => {
      setResolutions(prev => ({ ...prev, ...Object.fromEntries(pending.map(r => [r, { status: "loading", candidates: [] } as Resolution])) }));
      const entries = await Promise.all(
        pending.map(async r => {
          try {
            const d = await (await fetch(`/api/site-review/resolve?region=${encodeURIComponent(r)}`)).json();
            const cands: string[] = (d.candidates ?? []).map((c: { title: string }) => c.title);
            const res: Resolution =
              cands.length === 1 ? { status: "ok", candidates: cands } : cands.length > 1 ? { status: "ambiguous", candidates: cands } : { status: "none", candidates: [] };
            return [r, res] as const;
          } catch {
            return [r, { status: "none", candidates: [] } as Resolution] as const;
          }
        })
      );
      setResolutions(prev => ({ ...prev, ...Object.fromEntries(entries) }));
    }, 500);
    return () => clearTimeout(t);
  }, [preview, resolutions]);

  const resolvedRegion = useCallback(
    (region: string) => {
      const r = resolutions[region];
      if (r?.chosen) return r.chosen;
      if (r?.status === "ok") return r.candidates[0];
      return region;
    },
    [resolutions]
  );
  const unresolvedAmbiguous = preview.filter(g => resolutions[g.region]?.status === "ambiguous" && !resolutions[g.region]?.chosen);
  const resolving = preview.some(g => g.region && (!resolutions[g.region] || resolutions[g.region].status === "loading"));

  const groups = useMemo(() => {
    const map = new Map<number, { index: number; region: string; items: ReviewParcel[] }>();
    for (const p of parcels) {
      if (!map.has(p.group)) map.set(p.group, { index: p.group, region: p.region, items: [] });
      map.get(p.group)!.items.push(p);
    }
    return [...map.values()];
  }, [parcels]);

  const stats = useMemo(() => {
    const done = parcels.filter(p => p.status === "done");
    const area = done.reduce((s, p) => s + (p.landChar?.area ?? 0), 0);
    const count = (v: Verdict) => done.filter(p => p.verdict === v).length;
    return {
      total: parcels.length,
      done: done.length,
      failed: parcels.filter(p => p.status === "error").length,
      finished: parcels.filter(p => p.status === "done" || p.status === "error").length,
      area,
      ok: count("가능"),
      review: count("검토필요"),
      block: count("불가"),
    };
  }, [parcels]);

  const selected = parcels.find(p => p.id === selectedId) ?? null;

  // ── 부지 외곽 이격거리 (조례상 주거지 이격 확인용) ──
  const [setbackOn, setSetbackOn] = useState(false);
  const [setbackDist, setSetbackDist] = useState(DEFAULT_SETBACK);
  const setback = useMemo(() => (setbackOn ? buildSetback(parcels, setbackDist) : null), [setbackOn, parcels, setbackDist]);
  // 범위 내 건물 (도로명주소 건물 외곽 + 건축물대장 주용도)
  const bldgKey = setback ? setbackBbox(setback) : "";
  const [bldgData, setBldgData] = useState<{ key: string; list: RawBuilding[]; ok: boolean; truncated?: boolean }>({ key: "", list: [], ok: true });
  useEffect(() => {
    if (!bldgKey) return;
    let cancelled = false;
    fetch(`/api/site-review/buildings?bbox=${bldgKey}`)
      .then(r => r.json())
      .then(d => !cancelled && setBldgData({ key: bldgKey, list: d.buildings ?? [], ok: !!d.ok, truncated: d.truncated }))
      .catch(() => !cancelled && setBldgData({ key: bldgKey, list: [], ok: false }));
    return () => {
      cancelled = true;
    };
  }, [bldgKey]);
  const bldgLoading = !!bldgKey && bldgData.key !== bldgKey;
  const buildings = useMemo(
    () => (setback && bldgData.key === bldgKey ? classifyBuildings(setback, bldgData.list) : []),
    [setback, bldgData, bldgKey],
  );
  const houses = buildings.filter(b => b.kind === "house");
  // 가까운 주택 목록: 같은 주소의 여러 동은 하나로 (가장 가까운 거리)
  const nearestHouses = houses.filter((h, i) => houses.findIndex(x => x.address === h.address) === i).slice(0, 3);

  // ── 경사도 (조회가 끝나면 자동 계산 → 결과표·상세에 표시, 지도 색상은 버튼으로) ──
  const [slopeOn, setSlopeOn] = useState(false);
  const [slopeLimit, setSlopeLimit] = useState(DEFAULT_SLOPE_LIMIT);
  const slopeKey = running ? "" : parcels.filter(p => p.status === "done").map(p => p.id).join(",") + `@${cadShift.dx},${cadShift.dy}`;
  const [slopeData, setSlopeData] = useState<{ key: string; a: SlopeAnalysis | null; error?: boolean }>({ key: "", a: null });
  useEffect(() => {
    if (!slopeKey) return;
    let cancelled = false;
    analyzeSlope(parcels)
      .then(a => !cancelled && setSlopeData({ key: slopeKey, a }))
      .catch(() => !cancelled && setSlopeData({ key: slopeKey, a: null, error: true }));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slopeKey]);
  const slope = slopeData.key === slopeKey ? slopeData.a : null;
  const slopeLoading = !!slopeKey && slopeData.key !== slopeKey;
  const slopeOverlays = useMemo<MapOverlay[]>(
    () => (slopeOn && slope ? slope.layers.map((l, i) => ({ id: `slope-${i}`, url: slopeImage(l, slopeLimit), bounds: l.bounds, opacity: 0.68 })) : []),
    [slopeOn, slope, slopeLimit],
  );
  // 부지 음영 지도(일조 분석)가 켜져 있으면 그것을 우선 표시
  const [solarOverlays, setSolarOverlays] = useState<MapOverlay[]>([]);
  const [shadeInfo, setShadeInfo] = useState<{ map: ShadeMap; metric: ShadeMetric } | null>(null);
  // 마지막으로 계산한 부지 음영 지도 — 일조 패널을 닫아도 자동 배치 음영 제외에 쓰도록 보관 (새로 조회하면 지움)
  const [lastShade, setLastShade] = useState<ShadeMap | null>(null);
  const onSolarOverlays = useCallback((o: MapOverlay[], info: { map: ShadeMap; metric: ShadeMetric } | null) => {
    setSolarOverlays(o);
    setShadeInfo(info);
    if (info?.map) setLastShade(info.map);
  }, []);
  // 지도 위 마우스 위치의 음영 칸 값 (툴팁)
  const probe = useMemo(() => {
    const m = shadeInfo?.map;
    if (!m) return undefined;
    return (lng: number, lat: number) => {
      const v = shadeAt(m, lng, lat);
      if (!v) return null;
      const p = (x: number) => `${(x * 100).toFixed(1)}%`;
      return `<b>동지 일조 ${v.winter.toFixed(1)}시간</b> · 연간 손실 ${p(v.loss)}<br><span style="opacity:.75">손실 구성: 직사광 ${p(v.beamPart)}p · 하늘 가림 ${p(v.skyPart)}p · 하늘 조망 ${Math.round(v.svf * 100)}%</span>`;
    };
  }, [shadeInfo]);
  // 지번 글자 표시 (넓게 볼 때 경계선이 가려지지 않게 끌 수 있음)
  const [showLabels, setShowLabels] = useState(true);
  // ── 규칙 자동 배치 ──
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [layoutResult, setLayoutResult] = useState<LayoutResult | null>(null);
  const [layoutOptions, setLayoutOptions] = useState<LayoutOptions>(DEFAULT_LAYOUT_OPTIONS);
  const [layoutAutoRunning, setLayoutAutoRunning] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [proposalNotice, setProposalNotice] = useState("");
  const proposalDefaults = useProposalDefaults();
  /** 산출물(도면·제안서)은 화면의 조건과 같은 결과일 때만 */
  const layoutReady =
    !!layoutResult?.blocks.length && !layoutAutoRunning && JSON.stringify(layoutResult.options) === JSON.stringify(layoutOptions);
  const baseOverlays = solarOverlays.length ? solarOverlays : slopeOverlays;
  const overlays = useMemo(
    () => (layoutOpen && layoutResult?.overlay ? [...baseOverlays, layoutResult.overlay] : baseOverlays),
    [baseOverlays, layoutOpen, layoutResult],
  );
  const siteParcels = useMemo(() => (running ? [] : parcels.filter(p => p.status === "done" && p.geometry)), [running, parcels]);
  // 수목 적용 위치: 주변 필지 중 임야 (주변 필지를 다 불러온 뒤)
  const forest = useMemo(
    () => (neighborState === "done" ? buildForestMask(neighbors, siteParcels.map(p => p.geometry!)) : null),
    [neighborState, neighbors, siteParcels],
  );

  useEffect(() => {
    if (fitToken) (view3d ? map3dRef.current : mapRef.current)?.fitAll();
    // 조회가 끝났을 때만 맞춤 — 2D/3D 전환(view3d)으로는 다시 맞추지 않음
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitToken]);

  const filtered = useMemo(() => {
    if (filter === "전체") return parcels;
    if (filter === "오류") return parcels.filter(p => p.status === "error");
    return parcels.filter(p => p.verdict === filter);
  }, [parcels, filter]);

  // ── 주변 필지 (묶음별 범위 + 선택 반경) ──
  const loadNeighbors = useCallback(async (list: ReviewParcel[], runId: number) => {
    const radiusM = radiusRef.current;
    setNeighborState("loading");
    const targetPnus = new Set(list.map(p => p.pnu).filter(Boolean));
    const byGroup = new Map<number, ReviewParcel[]>();
    for (const p of list) if (p.geometry) byGroup.set(p.group, [...(byGroup.get(p.group) ?? []), p]);

    const seen = new Set<string>();
    const out: NeighborParcel[] = [];
    let failed = false;
    for (const items of byGroup.values()) {
      let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
      for (const p of items) {
        const b = geometryBounds(p.geometry!);
        minx = Math.min(minx, b.minx); miny = Math.min(miny, b.miny);
        maxx = Math.max(maxx, b.maxx); maxy = Math.max(maxy, b.maxy);
      }
      const lat = (miny + maxy) / 2;
      const dLat = radiusM / 111320;
      const dLng = radiusM / (111320 * Math.cos((lat * Math.PI) / 180));
      const bbox = [minx - dLng, miny - dLat, maxx + dLng, maxy + dLat].map(n => n.toFixed(6)).join(",");
      try {
        const res = await fetch(`/api/site-review/neighbors?bbox=${bbox}`);
        const data = await res.json();
        if (!data.ok) failed = true;
        for (const f of data.features ?? []) {
          if (seen.has(f.pnu) || targetPnus.has(f.pnu)) continue;
          seen.add(f.pnu);
          out.push(f);
        }
      } catch {
        failed = true;
      }
    }
    if (runIdRef.current !== runId || radiusRef.current !== radiusM) return;
    setNeighbors(out);
    setNeighborState(failed ? "error" : "done");
  }, []);

  // ── 조회 실행 ──
  // text·regionMap: 저장된 부지를 불러와 바로 조회할 때 (상태 갱신을 기다리지 않도록 직접 전달)
  // presetCad: 저장된 부지에 직접 맞춘 보정값이 있으면 자동 추정 대신 그 값
  const run = useCallback(async (text: string = input, regionMap?: Record<string, string>, presetCad?: CadShift) => {
    const parsed = parseParcelText(withoutRoadLines(text));
    const list: ReviewParcel[] = parsed.flatMap(g => {
      const region = regionMap?.[g.region] ?? resolvedRegion(g.region);
      return g.parcels.map(p => ({ ...p, region, address: `${region} ${p.jibun}`.trim(), status: "pending" as const }));
    });
    if (list.length === 0) return null;

    const runId = ++runIdRef.current;
    setLastRunInput(text);
    setRunning(true);
    setSelectedId(null);
    setFilter("전체");
    setNeighbors([]);
    setNeighborState("idle");
    setLayoutResult(null);
    setLastShade(null);
    setParcels(list);
    setCad({ shift: ZERO_SHIFT, source: "none", status: "idle" });
    let resolveCad: (s: CadShift) => void = () => {};
    cadReadyRef.current = new Promise<CadShift>(r => (resolveCad = r));

    const results = new Map<string, ReviewParcel>();
    let cursor = 0;
    const worker = async () => {
      while (cursor < list.length) {
        const item = list[cursor++];
        setParcels(prev => prev.map(p => (p.id === item.id ? { ...p, status: "loading" } : p)));
        let next: ReviewParcel;
        try {
          const res = await fetch(`/api/site-review/parcel?address=${encodeURIComponent(item.address)}`);
          const d = await res.json();
          if (!d.ok) {
            next = { ...item, status: "error", error: d.error ?? "조회 실패" };
          } else {
            const { verdict, findings } = evaluate(d.landUses ?? [], d.landChar ?? null);
            next = {
              ...item,
              status: d.geometry ? "done" : "error",
              error: d.geometry ? undefined : "경계 정보 없음",
              pnu: d.pnu,
              refined: d.refined,
              point: d.point,
              geometry: d.geometry,
              landChar: d.landChar,
              landUses: d.landUses,
              verdict,
              findings,
            };
          }
        } catch {
          next = { ...item, status: "error", error: "네트워크 오류" };
        }
        if (runIdRef.current !== runId) return;
        const isFirstDone = next.status === "done" && ![...results.values()].some(r => r.status === "done");
        results.set(item.id, next);
        setParcels(prev => prev.map(p => (p.id === item.id ? next : p)));
        // 첫 필지가 나오면 바로 그 위치로 이동 (조회 진행 상황을 지도에서 확인)
        if (isFirstDone) {
          setFitToken(t => t + 1);
          setSolarPicking(false); // 일조 분석 지점이 조회 필지로 자동 지정되므로 지도 클릭 대기 해제
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    if (runIdRef.current !== runId) return null;
    setRunning(false);
    setFitToken(t => t + 1);
    const done = [...results.values()].filter(p => p.status === "done");
    loadNeighbors(done, runId);
    // 지적 위치 보정: 직접 맞춘 값이 저장돼 있으면 그대로, 아니면 도로 기준 자동 추정 (확실할 때만 적용)
    if (presetCad) {
      setCad({ shift: presetCad, source: isZeroShift(presetCad) ? "none" : "manual", status: "done" });
      if (!isZeroShift(presetCad)) setFitToken(t => t + 1);
      resolveCad(presetCad);
    } else if (done.length) {
      setCad(c => ({ ...c, status: "checking" }));
      estimateShiftFor(done)
        .catch(() => null)
        .then(est => {
          if (runIdRef.current !== runId) return;
          const shift = est?.shift ?? ZERO_SHIFT;
          if (!isZeroShift(shift)) {
            // 보정 전 좌표로 만든 결과는 무효
            setLayoutResult(null);
            setLastShade(null);
            setFitToken(t => t + 1);
          }
          setCad({ shift, source: est?.shift ? "auto" : "none", status: est ? "done" : "error", estimate: est ?? undefined });
          resolveCad(shift);
        });
    } else resolveCad(ZERO_SHIFT);
    if (done.length) {
      const first = list.find(p => results.get(p.id)?.status === "done") ?? done[0];
      recordRecent({
        input_text: text.trim(),
        regions: Object.fromEntries(parsed.map(g => [g.region, regionMap?.[g.region] ?? resolvedRegion(g.region)])),
        label: `${first.region.split(" ").slice(-1)[0]} ${first.jibun}${list.length > 1 ? ` 외 ${list.length - 1}필지` : ""}`.trim(),
        parcels: done.length,
        area: done.reduce((a, p) => a + (p.landChar?.area ?? 0), 0),
      });
    }
    return done;
  }, [input, loadNeighbors, resolvedRegion, recordRecent]);

  const selectParcel = (id: string | null) => {
    setSelectedId(id);
    if (id && solarOpen) setSolarPoint(null); // 일조 분석 중 필지를 고르면 그 필지로 분석
    if (id) {
      (view3d ? map3dRef.current : mapRef.current)?.focus(id);
      document.getElementById(`row-${id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  };

  const fileStamp = () => {
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
    const head = groups[0]?.region.split(" ").slice(-1)[0] ?? "부지";
    return `${head}_${stamp}`;
  };

  // 지도에서 직접 찍은 지점이 없으면 선택 필지(없으면 면적이 가장 큰 필지)를 분석 — 조회가 끝나면 자동 지정
  const defaultSolarPoint = useMemo(() => {
    const done = parcels.filter(p => p.status === "done");
    const largest = done.reduce<ReviewParcel | null>((a, p) => (!a || (p.landChar?.area ?? 0) > (a.landChar?.area ?? 0) ? p : a), null);
    const base = (selected?.status === "done" ? selected : null) ?? largest;
    return base ? parcelPoint(base) : null;
  }, [selected, parcels]);
  const activeSolarPoint = solarPoint ?? defaultSolarPoint;

  const openSolar = () => {
    if (solarOpen) return closeSolar();
    setMeasureMode("none");
    setView3d(true);
    setLayoutOpen(false);
    setLayoutResult(null);
    setSolarOpen(true);
    setTableOpen(false); // 분석 패널이 들어갈 수 있게 지도를 크게
    setSolarPoint(null);
    setSolarPicking(!defaultSolarPoint);
  };

  const toggleLayout = () => {
    if (layoutOpen) {
      setLayoutOpen(false);
      setLayoutResult(null);
      return;
    }
    if (solarOpen) closeSolar();
    setMeasureMode("none");
    setTableOpen(false);
    setLayoutOpen(true);
  };

  const closeSolar = () => {
    setSolarOpen(false);
    setSolarPicking(false);
    setSunRays(null);
    setSolarOverlays([]);
    setShadeInfo(null);
  };

  // 지적 위치를 직접 맞춤 — 옛 좌표로 만든 배치·음영 결과는 지움 (경사도는 키가 바뀌어 자동 재계산)
  const [cadOpen, setCadOpen] = useState(false);
  const [cadCompare, setCadCompare] = useState(false);
  const changeCadShift = (shift: CadShift) => {
    setCad(c => ({ ...c, shift, source: "manual", status: "done" }));
    setLayoutResult(null);
    setLastShade(null);
    setSunRays(null);
    setSolarOverlays([]);
    setShadeInfo(null);
  };

  const pickSolarPoint = (lat: number, lng: number) => {
    setSolarPoint({ lat, lng, label: `지정 지점 · ${lat.toFixed(5)}, ${lng.toFixed(5)}` });
    setSolarPicking(false);
  };

  const changeRadius = (r: number) => {
    setRadius(r);
    radiusRef.current = r;
    const done = rawParcels.filter(p => p.status === "done"); // 조회 범위는 원래 좌표 기준 (받은 뒤 보정 적용)
    if (done.length && !running) {
      setNeighbors([]);
      loadNeighbors(done, runIdRef.current);
    }
  };

  // ── 저장된 부지: 마지막 조회 입력 + 설정 저장, 불러오면 그대로 재조회 ──
  const savePayload = useMemo<SavePayload | null>(() => {
    if (running || !lastRunInput || stats.done === 0) return null;
    const regions: Record<string, string> = {};
    for (const g of parseParcelText(lastRunInput)) {
      const resolved = groups.find(x => x.index === g.index)?.region;
      if (g.region && resolved) regions[g.region] = resolved;
    }
    return {
      input_text: lastRunInput,
      options: {
        regions,
        radius,
        slopeLimit,
        slopeOn,
        setbackOn,
        setbackDist,
        ...(layoutResult ? { layout: layoutResult.options } : {}),
        // 직접 맞춘 지적 보정만 저장 (자동 보정은 불러올 때 다시 추정)
        ...(cad.source === "manual" ? { cadShift: cad.shift } : {}),
      },
      summary: {
        parcels: stats.done,
        area: stats.area,
        ok: stats.ok,
        review: stats.review,
        block: stats.block,
        ...(layoutResult ? { layoutModules: layoutResult.modules, layoutKw: layoutResult.kw } : {}),
      },
    };
  }, [running, lastRunInput, stats, groups, radius, slopeLimit, slopeOn, setbackOn, setbackDist, layoutResult, cad]);
  const defaultSaveName = useMemo(() => {
    const g = groups[0];
    if (!g) return "";
    const dong = g.region.split(" ").slice(-1)[0];
    return `${dong} ${g.items[0]?.jibun ?? ""}${parcels.length > 1 ? ` 외 ${parcels.length - 1}필지` : ""}`.trim();
  }, [groups, parcels.length]);

  // 도면 표기용 위치: "경상남도 거창군 웅양면 신촌리 197 외 2필지"
  const sheetLocation = useMemo(() => {
    const done = parcels.filter(p => p.status === "done");
    if (!done.length) return "";
    return `${done[0].region} ${done[0].jibun}${done.length > 1 ? ` 외 ${done.length - 1}필지` : ""}`.trim();
  }, [parcels]);

  const loadSaved = async (item: SavedReview) => {
    const o = item.options ?? ({} as SavedReview["options"]);
    if (o.regions) {
      setResolutions(prev => ({
        ...prev,
        ...Object.fromEntries(Object.entries(o.regions).map(([raw, v]) => [raw, { status: "ok", candidates: [v], chosen: v } as Resolution])),
      }));
    }
    if (o.radius) {
      setRadius(o.radius);
      radiusRef.current = o.radius;
    }
    if (o.slopeLimit) setSlopeLimit(o.slopeLimit);
    setSlopeOn(!!o.slopeOn);
    setSetbackOn(!!o.setbackOn);
    if (o.setbackDist) setSetbackDist(o.setbackDist);
    if (solarOpen) closeSolar();
    setLayoutResult(null);
    setLayoutOptions(normalizeLayoutOptions(o.layout));
    if (o.layout) {
      // 배치까지 저장된 부지: 패널을 열어 두고 조회가 끝나면 같은 조건으로 재배치
      setMeasureMode("none");
      setTableOpen(false);
      setLayoutOpen(true);
    } else {
      setLayoutOpen(false);
    }
    setInput(item.input_text);
    const done = await run(item.input_text, o.regions ?? {}, o.cadShift);
    if (!o.layout || !done?.length) return;
    setLayoutAutoRunning(true);
    try {
      // 지적 위치 보정이 정해진 뒤 보정된 필지로 배치
      const site = shiftParcels(done, await cadReadyRef.current);
      const lo = normalizeLayoutOptions(o.layout);
      const roads = lo.roadOn ? await fetchRoads(site) : [];
      setLayoutResult(await runAutoLayout(site, lo, { roads }));
    } catch {
      // 실패하면 패널에서 다시 실행
    } finally {
      setLayoutAutoRunning(false);
    }
  };

  const stationName = defaultStationName(groups[0]?.region ?? "");

  // 제안서 일조시간: 배치가 끝나면 배치 중심에서 부지 검토값(위성 일사·지형 음영)을 미리 계산
  const sunCenter = layoutReady && layoutResult ? layoutCenter(layoutResult) : null;
  const sunKey = sunCenter && layoutResult ? `${sunCenter.lat.toFixed(4)},${sunCenter.lng.toFixed(4)},${layoutResult.options.tilt}` : "";
  const [reviewSun, setReviewSun] = useState<{ key: string; v: SiteSunHours | null }>({ key: "", v: null });
  useEffect(() => {
    if (!sunKey) return;
    let alive = true;
    const [la, lo, tilt] = sunKey.split(",").map(Number);
    estimateSiteSunHours(la, lo, tilt)
      .then(v => alive && setReviewSun({ key: sunKey, v }))
      .catch(() => alive && setReviewSun({ key: sunKey, v: null }));
    return () => {
      alive = false;
    };
  }, [sunKey]);
  const reviewSunReady = !!sunKey && reviewSun.key === sunKey;
  const reviewSunValue = reviewSunReady ? reviewSun.v : null;
  const [sunMode, setSunMode] = useState<"review" | "manual">("review");

  const makeProposal = () => {
    if (!layoutResult || !layoutReady) return;
    if (sunMode === "review" && !reviewSunReady) {
      setProposalNotice("부지 검토 일조시간을 계산하는 중입니다. 잠시 후 다시 눌러주세요.");
      return;
    }
    const data = proposalFromLayout({
      parcels: siteParcels,
      neighbors,
      layout: layoutResult,
      stationName,
      location: sheetLocation,
      defaults: proposalDefaults,
      sun: { mode: sunMode, review: reviewSunValue },
    });
    const opened = openProposal(data);
    setProposalNotice(opened ? "" : "팝업이 차단되었습니다. 브라우저 주소창의 팝업 허용 후 다시 눌러주세요.");
  };

  const exportDxf = () => {
    const region = [...new Set(groups.map(g => g.region))].join(" · ");
    const { content } = buildDxf(parcels, neighbors, `태양광 부지 검토도 — ${region}${isZeroShift(cadShift) ? "" : ` (지적 위치 보정 ${describeShift(cadShift)} 적용)`}`, radius, setback, buildings, layoutResult);
    const url = URL.createObjectURL(new Blob([content], { type: "application/dxf" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `부지검토_${fileStamp()}.dxf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const exportExcel = async () => {
    const XLSX = await import("xlsx");
    const rows = parcels.map((p, i) => ({
      No: i + 1,
      묶음: `묶음 ${p.group + 1}`,
      소재지: p.refined ?? p.address,
      PNU: p.pnu ?? "",
      지목: p.landChar?.jimok ?? "",
      "면적(㎡)": p.landChar?.area ?? "",
      "면적(평)": p.landChar ? Math.round(p.landChar.area * PY * 10) / 10 : "",
      용도지역: [p.landChar?.zone1, p.landChar?.zone2].filter(z => z && z !== "지정되지않음").join(", "),
      "공시지가(원/㎡)": p.landChar?.price ?? "",
      기준년도: p.landChar?.year ?? "",
      지형: p.landChar?.terrainHeight ?? "",
      도로접면: p.landChar?.road ?? "",
      "평균경사(°)": slope?.parcels[p.id] ? Math.round(slope.parcels[p.id].mean * 10) / 10 : "",
      "급경사(상위5%,°)": slope?.parcels[p.id] ? Math.round(slope.parcels[p.id].p95 * 10) / 10 : "",
      [`${slopeLimit}°초과 면적비(%)`]: slope?.parcels[p.id] ? Math.round(overShare(slope.parcels[p.id], slopeLimit) * 1000) / 10 : "",
      판정: p.status === "error" ? `조회오류(${p.error})` : p.verdict ?? "",
      주요규제: (p.findings ?? []).filter(f => f.level !== "info").map(f => f.label).join(", "),
      "지역·지구 전체": (p.landUses ?? []).map(u => `${u.name}(${u.relation})`).join(", "),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    ws["!cols"] = [6, 8, 32, 22, 8, 10, 10, 22, 14, 8, 10, 14, 11, 14, 16, 12, 40, 60].map(w => ({ wch: w }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "부지검토");
    XLSX.writeFile(wb, `부지검토_${fileStamp()}.xlsx`);
  };

  const progress = stats.total ? Math.round((stats.finished / stats.total) * 100) : 0;
  const hasResult = parcels.length > 0;

  return (
    <div className="sr-root h-screen flex flex-col bg-slate-100 text-slate-900">
      <link
        rel="stylesheet"
        href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        precedence="default"
      />

      <AppHeader
        title="태양광 부지 검토"
        subtitle="Site Feasibility Screening"
        active="/site-review"
        right={<span className="text-[11px] text-slate-400">데이터 출처 · 국토교통부 VWorld</span>}
      />

      {sheetOpen && layoutResult && layoutReady && (
        <SheetExport
          parcels={siteParcels}
          neighbors={neighbors}
          layout={layoutResult}
          defaultStation={stationName}
          location={sheetLocation}
          onClose={() => setSheetOpen(false)}
        />
      )}

      <div className="flex-1 flex min-h-0">
        {/* ── 좌측 패널 ── */}
        <aside className="w-[360px] shrink-0 bg-white border-r border-slate-200 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto">
            {/* 입력 */}
            <section className="p-5 border-b border-slate-200">
              <SectionTitle step="01" title="검토 대상 지번 입력" />
              <div className="mt-3">
                <SavedReviews payload={savePayload} defaultName={defaultSaveName} onLoad={loadSaved} />
              </div>
              <p className="text-[12px] text-slate-500 mt-1.5 mb-3 leading-relaxed">
                행정구역 뒤에 지번을 나열하세요. 줄바꿈·쉼표·마침표 모두 구분자로 인식하며, 생략된 상위 행정구역은 앞 줄에서 이어받습니다.
              </p>
              <textarea
                value={input}
                onChange={e => setInput(e.target.value)}
                spellCheck={false}
                placeholder="주소 입력 (시·군·구 읍·면·동 지번)"
                className="w-full h-44 resize-none rounded-md border border-slate-300 bg-slate-50/60 px-3 py-2.5 text-[13px] leading-6 text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/40 focus:border-sky-500"
              />
              <div className="flex items-center justify-between mt-2">
                <button
                  onClick={() => {
                    setInput("");
                    setRoadResult(null);
                  }}
                  disabled={!input}
                  className="text-[12px] text-slate-500 hover:text-sky-700 underline-offset-2 hover:underline disabled:invisible"
                >
                  입력 지우기
                </button>
                <span className="text-[12px] text-slate-500 tabular-nums">
                  인식 <b className="text-slate-800">{previewCount}</b>필지 · {preview.length}개 묶음
                </span>
              </div>

              {(roadLines.length > 0 || roadNotes.length > 0 || roadErrors.length > 0) && (
                <div className="mt-2 space-y-1 text-[11.5px] leading-snug">
                  {roadLines.length > roadErrors.length && !roadBusy && (
                    <div className="text-sky-700">도로명 주소 {roadLines.length - roadErrors.length}건 — 조회 버튼을 누르면 건물 위치의 지번으로 바꿔서 조회합니다</div>
                  )}
                  {roadBusy && <div className="text-sky-700">도로명 주소를 지번으로 바꾸는 중…</div>}
                  {roadErrors.map(r => (
                    <div key={r.address} className="text-rose-600">
                      {r.address} — {r.error}. 주소를 확인해 주세요 (이 줄은 검토에서 빠졌습니다)
                    </div>
                  ))}
                  {roadNotes.map((n, i) => (
                    <div key={i} className="text-slate-500">
                      도로명 <span className="text-slate-700">{n.from}</span> → 지번 <b className="text-slate-800">{n.to}</b>
                      <span className="text-slate-400"> (건물 위치의 필지 1곳 — 여러 필지에 걸친 건물이면 나머지 지번을 더 적어 주세요)</span>
                    </div>
                  ))}
                </div>
              )}

              {!input.trim() && (
                <RecentSearches
                  items={recent.items}
                  disabled={running}
                  onRemove={recent.remove}
                  onPick={it => {
                    setInput(it.input_text);
                    if (Object.keys(it.regions).length) {
                      setResolutions(prev => ({
                        ...prev,
                        ...Object.fromEntries(Object.entries(it.regions).map(([raw, v]) => [raw, { status: "ok", candidates: [v], chosen: v } as Resolution])),
                      }));
                    }
                    run(it.input_text, it.regions);
                  }}
                />
              )}

              {preview.length > 0 && input !== lastRunInput && (
                <div className="mt-3 rounded-md border border-slate-200 divide-y divide-slate-100">
                  {preview.map(g => (
                    <div key={g.index} className="px-3 py-2">
                      <div className="flex items-center gap-2 text-[12px] font-medium text-slate-700">
                        <span className="w-2 h-2 rounded-sm" style={{ background: GROUP_COLORS[g.index % GROUP_COLORS.length] }} />
                        묶음 {g.index + 1} · {g.region || "행정구역 미지정"}
                        <span className="ml-auto text-slate-400 tabular-nums">{g.parcels.length}</span>
                      </div>
                      <RegionStatus
                        res={resolutions[g.region]}
                        onChoose={v => setResolutions(prev => ({ ...prev, [g.region]: { ...prev[g.region], chosen: v } }))}
                      />
                      <div className="mt-1 text-[11px] text-slate-500 leading-5 tabular-nums break-all">
                        {g.parcels.map(p => p.jibun).join(", ")}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <button
                onClick={() => runWithRoads()}
                disabled={running || roadBusy || (previewCount === 0 && roadLines.length === 0) || unresolvedAmbiguous.length > 0 || resolving}
                className="mt-4 w-full h-10 rounded-md bg-[#0b1b33] text-white text-[13px] font-semibold tracking-tight hover:bg-[#13294b] disabled:bg-slate-300 disabled:cursor-not-allowed transition-colors"
              >
                {running
                  ? `조회 중… ${stats.finished}/${stats.total}`
                  : unresolvedAmbiguous.length > 0
                  ? "행정구역을 선택하세요"
                  : roadBusy
                  ? "도로명 주소 변환 중…"
                  : resolving
                  ? "행정구역 확인 중…"
                  : "필지 조회 및 검토 실행"}
              </button>
              {running && (
                <div className="mt-2 h-1 rounded-full bg-slate-200 overflow-hidden">
                  <div className="h-full bg-sky-500 transition-all" style={{ width: `${progress}%` }} />
                </div>
              )}
            </section>

            {/* 요약 */}
            {hasResult && (
              <section className="p-5 border-b border-slate-200">
                <SectionTitle step="02" title="검토 요약" />
                <div className="grid grid-cols-2 gap-px mt-3 bg-slate-200 rounded-md overflow-hidden border border-slate-200">
                  <Kpi label="조회 필지" value={`${stats.done}`} unit={`/ ${stats.total}`} />
                  <Kpi label="조회 실패" value={`${stats.failed}`} unit="필지" tone={stats.failed ? "warn" : undefined} />
                  <Kpi label="총 면적" value={fmt(stats.area)} unit="㎡" />
                  <Kpi label="총 면적" value={fmt(stats.area * PY)} unit="평" />
                </div>

                <div className="mt-4">
                  <div className="flex h-2 rounded-full overflow-hidden bg-slate-100">
                    {(["가능", "검토필요", "불가"] as Verdict[]).map(v => {
                      const n = v === "가능" ? stats.ok : v === "검토필요" ? stats.review : stats.block;
                      return stats.done ? <div key={v} className={VERDICT_STYLE[v].dot} style={{ width: `${(n / stats.done) * 100}%` }} /> : null;
                    })}
                  </div>
                  <div className="flex justify-between mt-2 text-[12px]">
                    {(["가능", "검토필요", "불가"] as Verdict[]).map(v => {
                      const n = v === "가능" ? stats.ok : v === "검토필요" ? stats.review : stats.block;
                      return (
                        <span key={v} className="flex items-center gap-1.5 text-slate-600">
                          <span className={`w-2 h-2 rounded-full ${VERDICT_STYLE[v].dot}`} />
                          {v} <b className="text-slate-900 tabular-nums">{n}</b>
                        </span>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-5 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">묶음별 현황</div>
                <div className="mt-2 space-y-1.5">
                  {groups.map(g => {
                    const done = g.items.filter(p => p.status === "done");
                    const area = done.reduce((s, p) => s + (p.landChar?.area ?? 0), 0);
                    const worst: Verdict | null = done.some(p => p.verdict === "불가")
                      ? "불가"
                      : done.some(p => p.verdict === "검토필요")
                      ? "검토필요"
                      : done.length
                      ? "가능"
                      : null;
                    return (
                      <button
                        key={g.index}
                        onClick={() => (view3d ? map3dRef.current : mapRef.current)?.fitIds(g.items.map(p => p.id))}
                        className="w-full text-left rounded-md border border-slate-200 px-3 py-2 hover:border-sky-400 hover:bg-sky-50/40 transition-colors"
                      >
                        <div className="flex items-center gap-2 text-[12px]">
                          <span className="w-2 h-2 rounded-sm" style={{ background: GROUP_COLORS[g.index % GROUP_COLORS.length] }} />
                          <span className="font-medium text-slate-800">묶음 {g.index + 1}</span>
                          <span className="text-slate-500 truncate">{g.region.split(" ").slice(-1)[0]}</span>
                          {worst && <VerdictChip v={worst} small />}
                        </div>
                        <div className="mt-1 pl-4 text-[11px] text-slate-500 tabular-nums">
                          {done.length}/{g.items.length}필지 · {fmt(area)}㎡ · {fmt(area * PY)}평
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* 설계·산출물 — 부지 검토에서 배치·도면·제안서까지 한 번에 */}
            {hasResult && (
              <section className="p-5 border-b border-slate-200">
                <SectionTitle step="03" title="설계 · 산출물" />
                <p className="mt-1.5 text-[12px] text-slate-500 leading-relaxed">
                  자동 배치 결과로 회사 도각 도면과 사업제안서를 바로 만듭니다. 배치 조건을 바꾸면 다시 배치한 뒤 출력할 수 있습니다.
                </p>
                <div className="mt-3 rounded-md border border-slate-200 divide-y divide-slate-100 overflow-hidden">
                  <WorkRow
                    no="1"
                    title="규칙 자동 배치"
                    desc={
                      layoutResult
                        ? `${TERRAIN_MODE_LABEL[layoutResult.options.terrain]} · ${fmt(layoutResult.kw, 2)}kW · ${fmt(layoutResult.modules)}장`
                        : `${layoutOptions.module.label} · ${layoutOptions.rows * layoutOptions.cols}장 블록 · 음영 간격 자동`
                    }
                    state={
                      layoutAutoRunning ? "run" : layoutReady ? "done" : layoutResult ? "warn" : "idle"
                    }
                    note={layoutResult && !layoutReady && !layoutAutoRunning ? "조건이 바뀌었습니다 — 다시 배치하세요" : undefined}
                  >
                    <WorkButton onClick={toggleLayout} disabled={!stats.done || running || layoutOpen} primary={!layoutResult}>
                      {layoutOpen ? "패널 열림" : "배치 시작"}
                    </WorkButton>
                  </WorkRow>
                  <WorkRow no="2" title="모듈 배치도" desc="회사 도각 · PDF(A3) / CAD(DXF)" state={layoutReady ? "ready" : "lock"}>
                    <WorkButton onClick={() => setSheetOpen(true)} disabled={!layoutReady} primary>
                      도면 출력
                    </WorkButton>
                  </WorkRow>
                  <WorkRow
                    no="3"
                    title="사업제안서"
                    desc="배치 용량·모듈·직병렬·배치도 자동 반영"
                    state={layoutReady ? "ready" : "lock"}
                    note={proposalNotice || undefined}
                  >
                    <WorkButton onClick={makeProposal} disabled={!layoutReady || (sunMode === "review" && !reviewSunReady)} primary>
                      {layoutReady && sunMode === "review" && !reviewSunReady ? "일조 계산 중" : "제안서 작성"}
                    </WorkButton>
                  </WorkRow>
                  {layoutReady && (
                    <div className="px-3 py-2.5 bg-slate-50/70">
                      <div className="text-[11.5px] font-semibold text-slate-600">제안서 일평균 일조시간</div>
                      <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-md bg-slate-200/70 p-1">
                        <button
                          onClick={() => setSunMode("review")}
                          disabled={reviewSunReady && !reviewSunValue}
                          className={`h-8 rounded text-[11.5px] font-semibold disabled:opacity-40 ${sunMode === "review" ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}
                        >
                          부지 검토값{" "}
                          <span className="tabular-nums">
                            {reviewSunValue ? `${reviewSunValue.hours.toFixed(2)}h` : reviewSunReady ? "실패" : "계산 중…"}
                          </span>
                        </button>
                        <button
                          onClick={() => setSunMode("manual")}
                          className={`h-8 rounded text-[11.5px] font-semibold ${sunMode === "manual" ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}
                        >
                          기준값 <span className="tabular-nums">{proposalDefaults.peakSunHours}h</span>
                        </button>
                      </div>
                      <p className="mt-1.5 text-[10.5px] leading-relaxed text-slate-500">
                        {sunMode === "review"
                          ? reviewSunValue?.note ?? "배치 중심점에서 위성 일사량과 주변 지형 음영으로 계산합니다 (수십 초 소요)."
                          : "회사 기본값(관리자 설정)을 씁니다. 제안서 편집에서 현장별로 바꿀 수 있습니다."}
                      </p>
                    </div>
                  )}
                  <WorkRow no="4" title="검토 자료" desc="부지 검토도(DXF) · 필지별 검토표(엑셀)" state={stats.done ? "ready" : "lock"}>
                    <div className="flex gap-1">
                      <WorkButton onClick={exportDxf} disabled={!stats.done || running || neighborState === "loading"}>
                        DXF
                      </WorkButton>
                      <WorkButton onClick={exportExcel} disabled={!stats.finished || running}>
                        엑셀
                      </WorkButton>
                    </div>
                  </WorkRow>
                </div>
                <div className="mt-2.5 flex items-center justify-between text-[11.5px] text-slate-500">
                  <span>{layoutReady ? "" : "도면·제안서는 자동 배치 후 사용할 수 있습니다."}</span>
                  <a href="/proposal/new" target="_blank" rel="noreferrer" className="shrink-0 text-sky-700 hover:underline underline-offset-2">
                    제안서 직접 입력 →
                  </a>
                </div>
              </section>
            )}
          </div>

          <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 text-[10.5px] leading-relaxed text-slate-500">
            본 결과는 공부(公簿) 자료 기반 <b>1차 스크리닝</b>으로 인허가 가능 여부를 확정하지 않습니다. 지자체 조례(이격거리 등) 및 관계기관 협의 결과에 따라 달라질 수 있습니다.
          </div>
        </aside>

        {/* ── 우측: 지도 + 결과표 ── */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0">
          <div className={`relative flex-[1.35] min-h-0${view3d ? " sr-3d-on" : ""}${showLabels ? "" : " sr-hide-jibun"}`}>
            <SiteReviewMap
              ref={mapRef}
              parcels={parcels}
              neighbors={neighbors}
              showNeighbors={showNeighbors}
              selectedId={selectedId}
              onSelect={selectParcel}
              measureMode={measureMode}
              setback={setback}
              buildings={buildings}
              overlays={overlays}
              layout={layoutResult}
              probe={probe}
            />
            {view3d && (
              <div className="absolute inset-0 z-[450]">
                <SiteReview3D
                  ref={map3dRef}
                  parcels={parcels}
                  neighbors={neighbors}
                  showNeighbors={showNeighbors}
                  selectedId={selectedId}
                  onSelect={selectParcel}
                  exaggeration={exaggeration}
                  sunRays={solarOpen ? sunRays : null}
                  picking={solarOpen && solarPicking}
                  onPick={pickSolarPoint}
                  focusPoint={solarOpen ? activeSolarPoint : null}
                  setback={setback}
                  buildings={buildings}
                  overlays={overlays}
                  layout={layoutResult}
                  probe={probe}
                />
              </div>
            )}

            {/* 지도 툴바 */}
            <div className={`absolute top-4 left-4 z-[500] flex flex-wrap gap-2 ${solarOpen ? "right-[560px]" : layoutOpen ? "right-[480px]" : "right-16"}`}>
              <MapButton onClick={() => (view3d ? map3dRef.current : mapRef.current)?.fitAll()} disabled={!stats.done}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="mr-1.5">
                  <circle cx="12" cy="12" r="7" />
                  <circle cx="12" cy="12" r="2" fill="currentColor" />
                  <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
                </svg>
                검색 위치로
              </MapButton>
              <MapButton onClick={() => setShowNeighbors(v => !v)} active={showNeighbors}>
                주변 필지
                {neighborState === "loading" && <span className="ml-1.5 text-slate-400">불러오는 중</span>}
                {neighborState === "done" && <span className="ml-1.5 text-slate-400 tabular-nums">{fmt(neighbors.length)}</span>}
                {neighborState === "error" && <span className="ml-1.5 text-amber-600">일부 실패</span>}
              </MapButton>
              <MapButton onClick={() => setShowLabels(v => !v)} active={showLabels}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="mr-1.5">
                  <path d="M4 7V5h16v2M9 19h6M12 5v14" />
                </svg>
                지번
              </MapButton>
              <button
                onClick={() => setCadOpen(v => !v)}
                disabled={!stats.done}
                title="연속지적도가 위성사진(실제 땅)과 어긋난 곳은 필지를 옮겨 맞춥니다"
                className={`h-8 px-3 rounded-md text-[12px] font-medium shadow-lg ring-1 backdrop-blur flex items-center transition-colors disabled:opacity-50 ${
                  !isZeroShift(cadShift) ? "bg-amber-500 text-white ring-amber-500 hover:bg-amber-600" : cadOpen ? "bg-[#0b1b33] text-white ring-black/5" : "bg-white/95 text-slate-700 ring-black/5 hover:bg-white"
                }`}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="mr-1.5">
                  <path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M21 12l-3-3M21 12l-3 3" />
                </svg>
                지적 보정
                {cad.status === "checking" && <span className="ml-1.5 opacity-60">확인 중</span>}
                {cad.status !== "checking" && !isZeroShift(cadShift) && (
                  <span className="ml-1.5 tabular-nums">
                    {cad.source === "auto" ? "자동 " : ""}
                    {describeShift(cadShift)}
                  </span>
                )}
              </button>
              <label
                className="h-8 flex items-center gap-1 rounded-md bg-white/95 shadow-lg ring-1 ring-black/5 pl-2.5 pr-1 text-[12px] text-slate-500"
                title="주변 필지 표시 범위 — CAD(DXF) 내보내기 검토 범위에도 같이 적용됩니다"
              >
                반경
                <select
                  value={radius}
                  onChange={e => changeRadius(Number(e.target.value))}
                  className="h-6 rounded bg-transparent font-semibold text-slate-800 tabular-nums outline-none cursor-pointer"
                >
                  {NEIGHBOR_RADII.map(r => (
                    <option key={r} value={r}>
                      {r}m
                    </option>
                  ))}
                </select>
              </label>
              <MapButton
                onClick={() => {
                  setMeasureMode("none");
                  if (view3d) closeSolar();
                  setView3d(v => !v);
                }}
                active={view3d}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="mr-1.5">
                  <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zM12 12l8-4.5M12 12v9M12 12L4 7.5" />
                </svg>
                3D 보기
              </MapButton>
              <MapButton onClick={openSolar} active={solarOpen}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="mr-1.5">
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
                </svg>
                일조 분석
              </MapButton>
              <MapButton onClick={toggleLayout} active={layoutOpen} disabled={!stats.done}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="mr-1.5">
                  <rect x="3" y="4" width="8" height="5" />
                  <rect x="13" y="4" width="8" height="5" />
                  <rect x="3" y="14" width="8" height="5" />
                  <rect x="13" y="14" width="8" height="5" />
                </svg>
                자동 배치
              </MapButton>
              <div
                className={`h-8 flex items-center rounded-md shadow-lg ring-1 text-[12px] font-medium overflow-hidden ${
                  setbackOn ? "bg-orange-500 text-white ring-orange-500" : "bg-white/95 text-slate-700 ring-black/5"
                }`}
                title="대상 필지 외곽 경계(여러 필지는 합친 외곽)에서 직선거리 범위를 표시합니다 — 조례상 주거지 이격 확인용"
              >
                <button
                  onClick={() => {
                    if (!setbackOn) setTimeout(() => (view3d ? map3dRef.current : mapRef.current)?.fitSetback(), 50);
                    setSetbackOn(v => !v);
                  }}
                  disabled={!stats.done}
                  className={`h-full pl-2.5 pr-2 flex items-center disabled:opacity-40 ${setbackOn ? "hover:bg-orange-600" : "hover:bg-slate-50"}`}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="mr-1.5">
                    <rect x="8" y="8" width="8" height="8" rx="1" />
                    <rect x="3" y="3" width="18" height="18" rx="4" strokeDasharray="3 2.5" />
                  </svg>
                  이격거리
                </button>
                <select
                  value={setbackDist}
                  onChange={e => {
                    setSetbackDist(Number(e.target.value));
                    setSetbackOn(true);
                    setTimeout(() => (view3d ? map3dRef.current : mapRef.current)?.fitSetback(), 50);
                  }}
                  disabled={!stats.done}
                  className={`h-full pr-1.5 pl-1 font-semibold tabular-nums outline-none cursor-pointer border-l ${
                    setbackOn ? "bg-orange-500 border-orange-400 text-white" : "bg-transparent border-slate-200 text-slate-800"
                  }`}
                >
                  {SETBACK_DISTANCES.map(d => (
                    <option key={d} value={d} className="text-slate-800 bg-white">
                      {d >= 1000 ? `${d / 1000}km` : `${d}m`}
                    </option>
                  ))}
                </select>
              </div>
              <div
                className={`h-8 flex items-center rounded-md shadow-lg ring-1 text-[12px] font-medium overflow-hidden ${
                  slopeOn ? "bg-emerald-700 text-white ring-emerald-700" : "bg-white/95 text-slate-700 ring-black/5"
                }`}
                title="대상 필지의 경사도를 정밀 지형(약 4m 격자)으로 계산해 색으로 표시합니다 — 산지전용 평균경사도 기준은 지자체 조례에 따라 선택"
              >
                <button
                  onClick={() => setSlopeOn(v => !v)}
                  disabled={!stats.done}
                  className={`h-full pl-2.5 pr-2 flex items-center disabled:opacity-40 ${slopeOn ? "hover:bg-emerald-800" : "hover:bg-slate-50"}`}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="mr-1.5">
                    <path d="M3 20h18L3 6z" />
                    <path d="M8 20a5 5 0 00-2.2-4.1" />
                  </svg>
                  경사도
                  {slopeLoading && <span className="ml-1.5 opacity-60">계산 중</span>}
                </button>
                <select
                  value={slopeLimit}
                  onChange={e => {
                    setSlopeLimit(Number(e.target.value));
                    setSlopeOn(true);
                  }}
                  disabled={!stats.done}
                  title="평균경사도 허가 기준 (지자체 조례)"
                  className={`h-full pr-1.5 pl-1 font-semibold tabular-nums outline-none cursor-pointer border-l ${
                    slopeOn ? "bg-emerald-700 border-emerald-600 text-white" : "bg-transparent border-slate-200 text-slate-800"
                  }`}
                >
                  {SLOPE_LIMITS.map(d => (
                    <option key={d} value={d} className="text-slate-800 bg-white">
                      기준 {d}°
                    </option>
                  ))}
                </select>
              </div>
              <span className="w-px bg-white/40 mx-1" />
              {view3d ? (
                <div className="h-8 flex items-center rounded-md bg-white/95 shadow ring-1 ring-black/10 px-1 text-[12px]">
                  <span className="px-2 text-slate-500" title="완만한 지형의 굴곡·경사를 눈으로 잘 보이게 높이를 키워 표시합니다. 실제 비율은 1×입니다.">높이 강조</span>
                  {[1, 1.5, 2, 3].map(v => (
                    <button
                      key={v}
                      onClick={() => setExaggeration(v)}
                      className={`h-6 px-2 rounded font-medium tabular-nums ${exaggeration === v ? "bg-[#0b1b33] text-white" : "text-slate-700 hover:bg-slate-100"}`}
                    >
                      {v === 1 ? "실제" : `${v}×`}
                    </button>
                  ))}
                </div>
              ) : (
              <>
              <MapButton onClick={() => setMeasureMode(m => (m === "distance" ? "none" : "distance"))} active={measureMode === "distance"}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="mr-1.5"><path d="M3 17l6-6 4 4 8-8M3 21h18" /></svg>
                거리·종단 측정
              </MapButton>
              <MapButton onClick={() => setMeasureMode(m => (m === "elevation" ? "none" : "elevation"))} active={measureMode === "elevation"}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="mr-1.5"><path d="M3 20l6-10 4 6 3-4 5 8z" /></svg>
                표고 확인
              </MapButton>
              <MapButton onClick={() => { mapRef.current?.clearMeasure(); setMeasureMode("none"); }}>측정 지우기</MapButton>
              </>
              )}
            </div>

            {cadOpen && stats.done > 0 && (
              <CadShiftPanel
                shift={cadShift}
                source={cad.source}
                status={cad.status}
                estimate={cad.estimate}
                onChange={changeCadShift}
                onClose={() => setCadOpen(false)}
                onCompare={() => {
                  setCadOpen(false);
                  setCadCompare(true);
                }}
              />
            )}
            {cadCompare && stats.done > 0 && (
              <CadCompareKakao
                parcels={rawParcels}
                neighbors={rawNeighbors}
                shift={cadShift}
                source={cad.source}
                status={cad.status}
                estimate={cad.estimate}
                onChange={changeCadShift}
                onClose={() => setCadCompare(false)}
              />
            )}

            {/* 범례 */}
            <div className="absolute bottom-8 left-4 z-[500] rounded-md bg-white/95 backdrop-blur shadow-lg ring-1 ring-black/5 px-3 py-2.5 text-[11px] text-slate-600 space-y-1.5">
              <div className="font-semibold text-slate-800 text-[11px] mb-1">판정 범례</div>
              {(["가능", "검토필요", "불가"] as Verdict[]).map(v => (
                <div key={v} className="flex items-center gap-2">
                  <span className="w-3.5 h-2.5 rounded-[2px] border" style={{ background: VERDICT_STYLE[v].fill + "88", borderColor: VERDICT_STYLE[v].stroke }} />
                  {v}
                </div>
              ))}
              <div className="flex items-center gap-2">
                <span className="w-3.5 h-2.5 rounded-[2px] border border-white bg-slate-500" />
                주변 필지
              </div>
              {shadeInfo && (
                <>
                  <div className="border-t border-slate-200 my-1.5" />
                  <div className="font-semibold text-slate-800 text-[11px]">
                    부지 음영 · {shadeInfo.metric === "winter" ? "동지 일조시간" : "연간 손실"}
                  </div>
                  {(shadeInfo.metric === "winter" ? WINTER_CLASSES : LOSS_CLASSES).map(c => (
                    <div key={c.label} className="flex items-center gap-2">
                      <span className="w-3.5 h-2.5 rounded-[2px]" style={{ background: c.color }} />
                      {c.label}
                    </div>
                  ))}
                </>
              )}
              {slopeOn && !solarOverlays.length && (
                <SlopeLegend analysis={slope} loading={slopeLoading} error={!!slopeData.error && slopeData.key === slopeKey} limit={slopeLimit} />
              )}
              {setback && (
                <>
                  <div className="border-t border-slate-200 my-1.5" />
                  <div className="flex items-center gap-2">
                    <span className="w-3.5 h-2.5 rounded-[2px] border-2 border-dashed border-orange-500 bg-orange-500/10" />
                    부지 경계 +{setback.distance}m
                  </div>
                  {bldgLoading ? (
                    <div className="text-slate-400">범위 내 건물 확인 중…</div>
                  ) : !bldgData.ok ? (
                    <div className="text-amber-700">건물 정보를 불러오지 못했습니다</div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2">
                        <span className="w-3.5 h-2.5 rounded-[2px] border border-red-600 bg-red-500/70" />
                        주택 (건축물대장)
                        <b className={`ml-auto tabular-nums ${houses.length ? "text-red-600" : "text-emerald-600"}`}>{houses.length}동</b>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="w-3.5 h-2.5 rounded-[2px] border border-amber-500 bg-amber-400/40" />
                        기타 건물
                        <b className="ml-auto tabular-nums text-slate-700">{buildings.filter(b => b.kind === "other").length}동</b>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="w-3.5 h-2.5 rounded-[2px] border border-slate-400 bg-slate-300/40" />
                        용도 미확인
                        <b className="ml-auto tabular-nums text-slate-500">{buildings.filter(b => b.kind === "unknown").length}동</b>
                      </div>
                      {houses.length > 0 && (
                        <div className="mt-1 rounded bg-red-50 ring-1 ring-red-100 px-2 py-1.5 max-w-[220px]">
                          <div className="font-semibold text-red-700 text-[11px]">가까운 주택</div>
                          {nearestHouses.map((h, i) => (
                            <div key={i} className="flex justify-between gap-2 text-[10.5px] text-slate-600">
                              <span className="truncate">{h.name || h.address}</span>
                              <b className="tabular-nums text-slate-800 shrink-0">{h.distance < 1 ? "경계 내" : `${Math.round(h.distance)}m`}</b>
                            </div>
                          ))}
                        </div>
                      )}
                      {bldgData.truncated && <div className="max-w-[220px] text-[10.5px] text-amber-700">건물이 많아 일부만 표시됩니다</div>}
                    </>
                  )}
                  <div className="max-w-[220px] text-[10.5px] leading-snug text-slate-400">
                    도로명주소 건물 기준 · 미등록 건물은 위성영상으로 확인
                  </div>
                </>
              )}
            </div>

            {layoutOpen && (
              <LayoutPanel
                parcels={siteParcels}
                result={layoutResult}
                onResult={setLayoutResult}
                options={layoutOptions}
                onOptions={setLayoutOptions}
                autoRunning={layoutAutoRunning}
                onClose={toggleLayout}
                onExportSheet={() => setSheetOpen(true)}
                onProposal={makeProposal}
                shade={lastShade}
              />
            )}

            {/* 선택 필지 상세 */}
            {solarOpen && (
              <SolarPanel
                point={activeSolarPoint}
                picking={solarPicking}
                onTogglePick={() => setSolarPicking(v => !v)}
                onClose={closeSolar}
                onRays={setSunRays}
                capture3d={() => map3dRef.current?.capture(SOLAR_PANEL_W + 70) ?? Promise.resolve(null)}
                siteParcels={siteParcels}
                onOverlays={onSolarOverlays}
                onFitSite={() => map3dRef.current?.fitSite(SOLAR_PANEL_W + 70)}
                forest={forest}
              />
            )}
            {solarOpen && solarPicking && (
              <div className="absolute top-16 left-1/2 -translate-x-1/2 z-[600] rounded-full bg-amber-400 text-slate-900 text-[12.5px] font-semibold px-4 py-1.5 shadow-lg pointer-events-none">
                지도에서 일조 분석 지점을 클릭하세요
              </div>
            )}

            {!solarOpen && selected && selected.status === "done" && (
              <DetailCard parcel={selected} slope={slope?.parcels[selected.id] ?? null} slopeLimit={slopeLimit} onClose={() => setSelectedId(null)} />
            )}

            {!hasResult && (
              <div className="absolute inset-0 z-[400] flex items-center justify-center pointer-events-none">
                <div className="rounded-lg bg-[#0b1b33]/85 backdrop-blur px-6 py-4 text-center text-white shadow-2xl">
                  <div className="text-[14px] font-semibold">검토할 지번을 입력하세요</div>
                  <div className="text-[12px] text-slate-300 mt-1">대상 필지가 판정 결과에 따라 색상으로 표시됩니다</div>
                </div>
              </div>
            )}
          </div>

          {/* 결과 테이블 */}
          <div className={`${tableOpen ? "flex-1 min-h-[220px]" : "flex-none"} flex flex-col bg-white border-t border-slate-200`}>
            <div className="h-11 shrink-0 flex items-center px-4 gap-4 border-b border-slate-200">
              <button
                onClick={() => setTableOpen(v => !v)}
                className="flex items-center gap-2 text-[13px] font-semibold text-slate-800 hover:text-sky-700"
                title={tableOpen ? "결과표 접기 (지도 크게 보기)" : "결과표 펼치기"}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={`transition-transform ${tableOpen ? "" : "rotate-180"}`}>
                  <path d="M6 9l6 6 6-6" />
                </svg>
                필지별 검토 결과
                {!tableOpen && <span className="text-[11px] font-normal text-slate-400">펼치기</span>}
              </button>
              <div className="flex items-center gap-1 text-[12px]">
                {(["전체", "가능", "검토필요", "불가", "오류"] as Filter[]).map(f => {
                  const n =
                    f === "전체" ? stats.total : f === "가능" ? stats.ok : f === "검토필요" ? stats.review : f === "불가" ? stats.block : stats.failed;
                  return (
                    <button
                      key={f}
                      onClick={() => setFilter(f)}
                      className={`px-2.5 h-7 rounded-md transition-colors ${
                        filter === f ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      {f} <span className="tabular-nums opacity-70">{n}</span>
                    </button>
                  );
                })}
              </div>
              <button
                onClick={exportDxf}
                disabled={!stats.done || running || neighborState === "loading"}
                title={neighborState === "loading" ? "주변 필지를 불러오는 중입니다" : "GstarCAD·AutoCAD에서 열 수 있는 DXF 파일"}
                className="ml-auto h-8 px-3 rounded-md bg-[#0b1b33] text-white text-[12px] font-medium hover:bg-[#13294b] disabled:opacity-40 flex items-center gap-1.5"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6" /></svg>
                CAD(DXF) 내보내기
              </button>
              <button
                onClick={exportExcel}
                disabled={!stats.finished || running}
                className="h-8 px-3 rounded-md border border-slate-300 text-[12px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 flex items-center gap-1.5"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" /></svg>
                엑셀 내보내기
              </button>
            </div>

            <div className={`flex-1 overflow-auto ${tableOpen ? "" : "hidden"}`}>
              <table className="w-full text-[12px] border-separate border-spacing-0">
                <thead className="sticky top-0 z-10 bg-slate-50 text-slate-500">
                  <tr className="[&>th]:h-9 [&>th]:px-3 [&>th]:font-medium [&>th]:text-left [&>th]:border-b [&>th]:border-slate-200 [&>th]:whitespace-nowrap">
                    <th className="w-10 text-center!">No</th>
                    <th>소재지</th>
                    <th>지목</th>
                    <th className="text-right!">면적(㎡)</th>
                    <th className="text-right!">면적(평)</th>
                    <th>용도지역</th>
                    <th className="text-right!">공시지가(원/㎡)</th>
                    <th>지형</th>
                    <th className="text-right!" title={`평균 경사 · 괄호는 기준 ${slopeLimit}° 초과 면적 비율`}>평균 경사</th>
                    <th>도로접면</th>
                    <th>주요 규제</th>
                    <th className="w-24">판정</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={12} className="py-12 text-center text-slate-400">
                        {hasResult ? "해당 조건의 필지가 없습니다" : "조회 결과가 여기에 표시됩니다"}
                      </td>
                    </tr>
                  )}
                  {filtered.map(p => {
                    const no = parcels.indexOf(p) + 1;
                    const ch = p.landChar;
                    const isSel = p.id === selectedId;
                    const issues = (p.findings ?? []).filter(f => f.level !== "info");
                    return (
                      <tr
                        key={p.id}
                        id={`row-${p.id}`}
                        onClick={() => p.status === "done" && selectParcel(p.id)}
                        className={`[&>td]:h-10 [&>td]:px-3 [&>td]:border-b [&>td]:border-slate-100 [&>td]:whitespace-nowrap ${
                          p.status === "done" ? "cursor-pointer" : ""
                        } ${isSel ? "bg-sky-50" : "hover:bg-slate-50"}`}
                      >
                        <td className="text-center text-slate-400 tabular-nums">{no}</td>
                        <td>
                          <div className="flex items-center gap-2">
                            <span className="w-1.5 h-4 rounded-sm" style={{ background: GROUP_COLORS[p.group % GROUP_COLORS.length] }} />
                            <span className="text-slate-500">{p.region.split(" ").slice(-1)[0]}</span>
                            <span className="font-semibold text-slate-900">{p.jibun}</span>
                          </div>
                        </td>
                        <td>{ch?.jimok ?? "–"}</td>
                        <td className="text-right tabular-nums">{ch ? fmt(ch.area) : "–"}</td>
                        <td className="text-right tabular-nums text-slate-500">{ch ? fmt(ch.area * PY, 1) : "–"}</td>
                        <td>{ch ? [ch.zone1, ch.zone2].filter(z => z && z !== "지정되지않음").join(" · ") : "–"}</td>
                        <td className="text-right tabular-nums">{ch?.price ? fmt(ch.price) : "–"}</td>
                        <td>{ch?.terrainHeight || "–"}</td>
                        <td className="text-right tabular-nums">
                          <SlopeCell s={slope?.parcels[p.id]} limit={slopeLimit} loading={slopeLoading && p.status === "done"} />
                        </td>
                        <td className="text-slate-500">{ch?.road || "–"}</td>
                        <td className="max-w-[320px]">
                          <div className="flex gap-1 overflow-hidden">
                            {issues.slice(0, 3).map(f => (
                              <span key={f.label} title={f.note} className={`px-1.5 py-0.5 rounded ring-1 ring-inset text-[11px] ${LEVEL_STYLE[f.level]}`}>
                                {f.label}
                              </span>
                            ))}
                            {issues.length > 3 && <span className="text-slate-400 text-[11px] self-center">+{issues.length - 3}</span>}
                          </div>
                        </td>
                        <td>
                          {p.status === "pending" && <span className="text-slate-400">대기</span>}
                          {p.status === "loading" && <span className="text-sky-600">조회 중…</span>}
                          {p.status === "error" && (
                            <span className="text-rose-600" title={p.error}>
                              오류 · {p.error}
                            </span>
                          )}
                          {p.status === "done" && p.verdict && <VerdictChip v={p.verdict} />}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────

function RegionStatus({ res, onChoose }: { res?: Resolution; onChoose: (v: string) => void }) {
  if (!res || res.status === "loading") return <div className="mt-1 text-[11px] text-slate-400">행정구역 확인 중…</div>;
  if (res.status === "ok") return <div className="mt-1 text-[11px] text-emerald-700">✓ {res.candidates[0]}</div>;
  if (res.status === "none") return <div className="mt-1 text-[11px] text-slate-400">정식 행정구역 미확인 — 입력값 그대로 조회</div>;
  return (
    <div className="mt-1.5">
      <select
        value={res.chosen ?? ""}
        onChange={e => onChoose(e.target.value)}
        className={`w-full h-8 rounded-md border px-2 text-[12px] ${res.chosen ? "border-slate-300 text-slate-800" : "border-amber-400 bg-amber-50 text-amber-800"}`}
      >
        <option value="" disabled>
          같은 이름이 {res.candidates.length}곳 있습니다 — 선택하세요
        </option>
        {res.candidates.map(c => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
    </div>
  );
}

type WorkState = "idle" | "run" | "done" | "warn" | "ready" | "lock";

const WORK_STATE: Record<WorkState, { label: string; cls: string }> = {
  idle: { label: "대기", cls: "bg-slate-100 text-slate-500" },
  run: { label: "계산 중", cls: "bg-sky-50 text-sky-700 ring-1 ring-sky-200" },
  done: { label: "완료", cls: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200" },
  warn: { label: "재배치", cls: "bg-amber-50 text-amber-700 ring-1 ring-amber-200" },
  ready: { label: "가능", cls: "bg-sky-50 text-sky-700 ring-1 ring-sky-200" },
  lock: { label: "배치 필요", cls: "bg-slate-100 text-slate-400" },
};

/** 설계·산출물 단계 한 줄 */
function WorkRow({ no, title, desc, state, note, children }: { no: string; title: string; desc: string; state: WorkState; note?: string; children: React.ReactNode }) {
  const st = WORK_STATE[state];
  return (
    <div className="px-3 py-2.5 flex items-center gap-3 bg-white">
      <span className={`w-6 h-6 shrink-0 rounded-full grid place-items-center text-[11px] font-bold tabular-nums ${state === "done" ? "bg-[#0b1b33] text-white" : "bg-slate-100 text-slate-500"}`}>
        {no}
      </span>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="text-[13px] font-semibold text-slate-800">{title}</span>
          <span className={`px-1.5 h-[18px] leading-[18px] rounded text-[10.5px] font-semibold ${st.cls}`}>{st.label}</span>
        </div>
        <div className="mt-0.5 text-[11.5px] text-slate-500 truncate tabular-nums" title={desc}>
          {desc}
        </div>
        {note && <div className="mt-0.5 text-[11px] text-amber-700">{note}</div>}
      </div>
      {children}
    </div>
  );
}

function WorkButton({ onClick, disabled, primary, children }: { onClick: () => void; disabled?: boolean; primary?: boolean; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`h-7 px-2.5 shrink-0 rounded-md text-[12px] font-semibold transition-colors disabled:cursor-not-allowed ${
        primary
          ? "bg-[#0b1b33] text-white hover:bg-[#13294b] disabled:bg-slate-200 disabled:text-slate-400"
          : "border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
      }`}
    >
      {children}
    </button>
  );
}

function SectionTitle({ step, title }: { step: string; title: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="text-[11px] font-bold text-sky-600 tabular-nums">{step}</span>
      <h2 className="text-[14px] font-semibold tracking-tight text-slate-900">{title}</h2>
    </div>
  );
}

function Kpi({ label, value, unit, tone }: { label: string; value: string; unit?: string; tone?: "warn" }) {
  return (
    <div className="bg-white px-3 py-2.5">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className={`mt-0.5 text-[18px] font-semibold tabular-nums tracking-tight ${tone === "warn" ? "text-amber-600" : "text-slate-900"}`}>
        {value}
        {unit && <span className="ml-1 text-[11px] font-normal text-slate-500">{unit}</span>}
      </div>
    </div>
  );
}

function VerdictChip({ v, small }: { v: Verdict; small?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full ring-1 ring-inset font-medium ${VERDICT_STYLE[v].chip} ${
        small ? "ml-auto px-1.5 py-0 text-[10.5px]" : "px-2 py-0.5 text-[11px]"
      }`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${VERDICT_STYLE[v].dot}`} />
      {v}
    </span>
  );
}

function MapButton({ children, onClick, active, disabled }: { children: React.ReactNode; onClick: () => void; active?: boolean; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`h-8 px-3 rounded-md text-[12px] font-medium shadow-lg ring-1 ring-black/5 backdrop-blur flex items-center transition-colors disabled:opacity-50 ${
        active ? "bg-[#0b1b33] text-white" : "bg-white/95 text-slate-700 hover:bg-white"
      }`}
    >
      {children}
    </button>
  );
}

function DetailCard({ parcel: p, slope, slopeLimit, onClose }: { parcel: ReviewParcel; slope: SlopeStats | null; slopeLimit: number; onClose: () => void }) {
  const ch = p.landChar;
  const rows: [string, string][] = ch
    ? [
        ["지목", ch.jimok],
        ["면적", `${fmt(ch.area)}㎡ (${fmt(ch.area * PY, 1)}평)`],
        ["용도지역", [ch.zone1, ch.zone2].filter(z => z && z !== "지정되지않음").join(" · ") || "–"],
        ["공시지가", ch.price ? `${fmt(ch.price)}원/㎡ (${ch.year}년)` : "–"],
        ["토지이용", ch.landUse || "–"],
        ["지형", [ch.terrainHeight, ch.terrainShape].filter(Boolean).join(" · ") || "–"],
        ["도로접면", ch.road || "–"],
      ]
    : [];
  if (slope)
    rows.push(
      ["평균 경사", `${slope.mean.toFixed(1)}° — 기준 ${slopeLimit}° ${slope.mean <= slopeLimit ? "이하" : "초과"}`],
      ["경사 분포", `상위 5% ${slope.p95.toFixed(1)}° · ${slopeLimit}° 초과 면적 ${(overShare(slope, slopeLimit) * 100).toFixed(0)}%`],
    );
  return (
    <div className="absolute top-4 right-4 bottom-20 z-[600] w-[340px] flex flex-col rounded-lg bg-white shadow-2xl ring-1 ring-black/10 overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
        <div className="flex items-start gap-2">
          <div className="min-w-0">
            <div className="text-[11px] text-slate-500">{p.refined?.replace(/\s\S+$/, "")}</div>
            <div className="text-[17px] font-semibold tracking-tight text-slate-900">{p.jibun}</div>
            <div className="text-[10.5px] text-slate-400 font-mono mt-0.5">PNU {p.pnu}</div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {p.verdict && <VerdictChip v={p.verdict} />}
            <button onClick={onClose} className="w-7 h-7 rounded-md hover:bg-slate-200 text-slate-500 flex items-center justify-center" aria-label="닫기">
              ✕
            </button>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        <dl className="px-4 py-3 grid grid-cols-[72px_1fr] gap-y-2 text-[12px]">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-slate-500">{k}</dt>
              <dd className="text-slate-900">{v}</dd>
            </div>
          ))}
        </dl>

        <div className="px-4 pt-2 pb-1 text-[11px] font-semibold text-slate-500 uppercase tracking-wider border-t border-slate-100">
          검토 의견
        </div>
        <ul className="px-4 pb-3 space-y-2">
          {(p.findings ?? []).length === 0 && <li className="text-[12px] text-slate-500">특이 규제 없음</li>}
          {(p.findings ?? []).map(f => (
            <li key={f.label} className="text-[12px]">
              <span className={`inline-block px-1.5 py-0.5 rounded ring-1 ring-inset text-[11px] font-medium ${LEVEL_STYLE[f.level]}`}>{f.label}</span>
              <div className="mt-1 text-slate-600 leading-relaxed">{f.note}</div>
            </li>
          ))}
        </ul>

        <div className="px-4 pt-2 pb-1 text-[11px] font-semibold text-slate-500 uppercase tracking-wider border-t border-slate-100">
          지역·지구 전체 ({p.landUses?.length ?? 0})
        </div>
        <div className="px-4 pb-4 flex flex-wrap gap-1">
          {(p.landUses ?? []).map(u => (
            <span key={u.name} className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[11px]">
              {u.name}
              {u.relation && u.relation !== "포함" && <span className="text-slate-400"> · {u.relation}</span>}
            </span>
          ))}
        </div>
      </div>

      {p.pnu && (
        <a
          href={`https://www.eum.go.kr/web/ar/lu/luLandDet.jsp?pnu=${p.pnu}&mode=search&isNoScr=script&selGbn=umd`}
          target="_blank"
          rel="noreferrer"
          className="shrink-0 h-10 flex items-center justify-center gap-1.5 border-t border-slate-200 text-[12px] font-medium text-sky-700 hover:bg-sky-50"
        >
          토지이음에서 원문 확인 ↗
        </a>
      )}
    </div>
  );
}

function SlopeCell({ s, limit, loading }: { s?: SlopeStats; limit: number; loading: boolean }) {
  if (!s) return <span className="text-slate-300">{loading ? "계산 중" : "–"}</span>;
  const over = s.mean > limit;
  const share = overShare(s, limit);
  return (
    <span
      title={`평균 ${s.mean.toFixed(1)}° · 상위 5% ${s.p95.toFixed(1)}° · 최대 ${s.max.toFixed(1)}°\n기준 ${limit}° 초과 면적 ${(share * 100).toFixed(1)}%`}
      className={over ? "font-semibold text-rose-600" : "text-slate-800"}
    >
      {s.mean.toFixed(1)}°
      <span className={`ml-1 text-[11px] font-normal ${share > 0 ? "text-amber-600" : "text-slate-400"}`}>({(share * 100).toFixed(0)}%)</span>
    </span>
  );
}

function SlopeLegend({ analysis, loading, error, limit }: { analysis: SlopeAnalysis | null; loading: boolean; error: boolean; limit: number }) {
  const site = analysis?.site;
  const ok = site ? site.mean <= limit : false;
  return (
    <>
      <div className="border-t border-slate-200 my-1.5" />
      <div className="font-semibold text-slate-800 text-[11px]">경사도 · 기준 {limit}°</div>
      {slopeClasses(limit).map(c => (
        <div key={c.from} className="flex items-center gap-2">
          <span className="w-3.5 h-2.5 rounded-[2px]" style={{ background: c.color }} />
          <span className="tabular-nums">{c.to === null ? `${c.from}° 초과` : `${Math.max(0, c.from)}~${c.to}°`}</span>
          {c.over && c.from === limit && <span className="text-rose-600">기준 초과</span>}
        </div>
      ))}
      {loading && <div className="text-slate-400">경사 계산 중…</div>}
      {error && <div className="text-amber-700">지형 자료를 불러오지 못했습니다</div>}
      {site && (
        <div className={`mt-1 rounded px-2 py-1.5 ring-1 max-w-[220px] ${ok ? "bg-emerald-50 ring-emerald-100" : "bg-rose-50 ring-rose-100"}`}>
          <div className="flex justify-between gap-3">
            <span>부지 전체 평균</span>
            <b className={`tabular-nums ${ok ? "text-emerald-700" : "text-rose-700"}`}>
              {site.mean.toFixed(1)}° {ok ? "✓ 기준 이하" : "▲ 기준 초과"}
            </b>
          </div>
          <div className="flex justify-between gap-3 text-[10.5px] text-slate-500">
            <span>{limit}° 초과 면적</span>
            <span className="tabular-nums">{(overShare(site, limit) * 100).toFixed(1)}%</span>
          </div>
        </div>
      )}
      <div className="max-w-[220px] text-[10.5px] leading-snug text-slate-400">
        {analysis && !analysis.precise ? "30m 지형 기준 (참고용) · " : "1:5,000 등고선 정밀 지형 · "}
        공식 평균경사도는 측량 성과로 확인
      </div>
    </>
  );
}
