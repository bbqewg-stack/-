"use client";

import { useState, RefObject, useCallback } from "react";
import { ModuleConfig, ZoneAdjust, MODULE_LAYOUT_LIMIT } from "@/lib/moduleLayout";
import { KakaoMapHandle, SavedPolygon, EXCLUSION_REASON_PRESETS, getExclusionColor } from "@/components/KakaoMap";
import { saveProposalData, BLANK_PROPOSAL, ProposalData } from "@/lib/proposalData";
import { useProposalDefaults } from "@/lib/proposalDefaultsClient";

interface Coord {
  lat: number;
  lng: number;
}

interface ModuleLayoutPanelProps {
  polygons: { area: number; coords: Coord[]; type: 'inclusion' | 'exclusion'; angle?: number; reason?: string }[];
  moduleConfig: ModuleConfig;
  onModuleConfigChange: (config: ModuleConfig) => void;
  moduleCounts: number[];
  mapRef?: RefObject<KakaoMapHandle | null>;
  zoneLabels?: string[];
  onZoneLabelChange?: (index: number, label: string) => void;
  onZoneAngleChange?: (index: number, angle: number) => void;
  onZoneRemove?: (index: number) => void;
  onLoadProject?: (data: { moduleConfig: ModuleConfig; zoneLabels: string[] }) => void;
  externalLocation?: string;
}

interface SavedProject {
  id: string;
  name: string;
  savedAt: string;
  moduleConfig: ModuleConfig;
  zoneLabels: string[];
  zoneAdjusts: ZoneAdjust[];
  polygons: SavedPolygon[];
  projectName: string;
  location: string;
  modulesPerString: number;
  peakSunHours: number;
  systemEfficiency: number;
}

function pointInPolygon(point: Coord, polygon: Coord[]): boolean {
  const { lat: y, lng: x } = point;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const { lat: yi, lng: xi } = polygon[i];
    const { lat: yj, lng: xj } = polygon[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function getCentroid(coords: Coord[]): Coord {
  return {
    lat: coords.reduce((s, c) => s + c.lat, 0) / coords.length,
    lng: coords.reduce((s, c) => s + c.lng, 0) / coords.length,
  };
}

const POLYGON_COLORS = ["#0066ff", "#ff6600", "#9900cc", "#00aa66", "#cc0033"];

const MODULE_PRESETS = [
  { label: "LONGI 660W",     wattage: 660, width: 1134, height: 2382 },
  { label: "JINKO 660W",     wattage: 660, width: 1134, height: 2382 },
  { label: "TRINA 730W",     wattage: 730, width: 1303, height: 2384 },
  { label: "한화큐셀 650W",   wattage: 650, width: 1134, height: 2382 },
  { label: "한화큐셀 730W",   wattage: 730, width: 1303, height: 2384 },
];

const LS_KEY = "solar_saved_projects";

function loadSavedProjects(): SavedProject[] {
  try {
    const raw = localStorage.getItem(LS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function saveSavedProjects(projects: SavedProject[]) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(projects)); } catch {}
}

const EMPTY_ADJUST: ZoneAdjust = { top: 0, bottom: 0, left: 0, right: 0 };

export default function ModuleLayoutPanel({
  polygons,
  moduleConfig,
  onModuleConfigChange,
  moduleCounts,
  mapRef,
  zoneLabels,
  onZoneLabelChange,
  onZoneAngleChange,
  onZoneRemove,
  onLoadProject,
  externalLocation,
}: ModuleLayoutPanelProps) {
  const proposalDefaults = useProposalDefaults();
  const [peakSunHours, setPeakSunHours] = useState(3.6);
  const [systemEfficiency, setSystemEfficiency] = useState(100);
  const [modulesPerString, setModulesPerString] = useState(15);
  const [printState, setPrintState] = useState<'idle' | 'capturing' | 'preview'>('idle');
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [projectName, setProjectName] = useState("태양광 발전소");
  const [location, setLocation] = useState(externalLocation ?? "");
  const [zoneAdjusts, setZoneAdjusts] = useState<ZoneAdjust[]>([]);
  const [customReasonEditIdx, setCustomReasonEditIdx] = useState<Set<number>>(new Set());

  // 지도에서 위치를 새로 찾으면 반영 (렌더 중 이전 값과 비교 — effect 안 setState 대신)
  const [prevExternal, setPrevExternal] = useState(externalLocation);
  if (externalLocation !== prevExternal) {
    setPrevExternal(externalLocation);
    if (externalLocation) setLocation(externalLocation);
  }

  // Save / Load modal state
  const [saveModal, setSaveModal] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [loadModal, setLoadModal] = useState(false);
  const [savedProjects, setSavedProjects] = useState<SavedProject[]>([]);

  const inclusions = polygons.filter(p => p.type === 'inclusion');
  const exclusions = polygons.filter(p => p.type === 'exclusion');

  const exclusionsByInclusion = inclusions.map(inc =>
    exclusions.filter(exc => pointInPolygon(getCentroid(exc.coords), inc.coords))
  );

  const inclusionNetAreas = inclusions.map((inc, i) => {
    const exclArea = exclusionsByInclusion[i].reduce((sum, e) => sum + e.area, 0);
    return Math.max(0, inc.area - exclArea);
  });

  const totalArea = Math.max(0, inclusions.reduce((s, p) => s + p.area, 0) - exclusions.reduce((s, p) => s + p.area, 0));

  const rawCounts = inclusions.map((_, i) => moduleCounts[i] ?? 0);
  const totalRawModules = rawCounts.reduce((s, n) => s + n, 0);
  const adjustedCounts = rawCounts.map(raw =>
    modulesPerString > 1 ? Math.floor(raw / modulesPerString) * modulesPerString : raw
  );
  const totalModules = adjustedCounts.reduce((s, n) => s + n, 0);
  const totalStrings = modulesPerString > 1 ? totalModules / modulesPerString : 0;

  const capacityKw = (totalModules * moduleConfig.moduleWattage) / 1000;
  const annualMwh = (capacityKw * peakSunHours * 365 * systemEfficiency / 100) / 1000;
  const isAtLimit = totalRawModules >= MODULE_LAYOUT_LIMIT;

  const set = (patch: Partial<ModuleConfig>) =>
    onModuleConfigChange({ ...moduleConfig, ...patch });

  const getZoneAdjust = (i: number): ZoneAdjust => zoneAdjusts[i] ?? EMPTY_ADJUST;

  const setZoneAdjust = useCallback((i: number, adj: ZoneAdjust) => {
    setZoneAdjusts(prev => {
      const next = [...prev];
      next[i] = adj;
      return next;
    });
    mapRef?.current?.setZoneAdjust(i, adj);
  }, [mapRef]);

  const buildPdfData = async () => {
    const mapImageDataUrl = await mapRef!.current!.captureMapImage();
    const selectedPreset = MODULE_PRESETS.find(p =>
      p.width === moduleConfig.moduleWidth &&
      p.height === moduleConfig.moduleHeight &&
      p.wattage === moduleConfig.moduleWattage
    );
    // 설치불가 구역 범례: polygons prop이 stale할 수 있으므로 map ref에서 직접 읽음
    const exclusionLegend = mapRef?.current?.getExclusionLegend() ?? [];
    return {
      mapImageDataUrl,
      zones: inclusions.map((inc, i) => ({
        label: zoneLabels?.[i] ?? String.fromCharCode(65 + i) + "구역",
        color: POLYGON_COLORS[i % POLYGON_COLORS.length],
        moduleCount: adjustedCounts[i] ?? 0,
        capacityKw: ((adjustedCounts[i] ?? 0) * moduleConfig.moduleWattage) / 1000,
        angle: inc.angle ?? 0,
      })),
      totalModules,
      totalCapacityKw: capacityKw,
      moduleWidth: moduleConfig.moduleWidth,
      moduleHeight: moduleConfig.moduleHeight,
      moduleWattage: moduleConfig.moduleWattage,
      moduleMaker: selectedPreset?.label ?? "",
      modulesPerString,
      totalStrings,
      rowSpacing: moduleConfig.rowSpacing,
      colSpacing: moduleConfig.colSpacing,
      location,
      projectName,
      exclusionLegend,
    };
  };

  const handlePrint = async () => {
    if (!mapRef?.current) return;
    setPrintState('capturing');
    try {
      const { generatePreviewImage } = await import("@/lib/generatePdf");
      const data = await buildPdfData();
      const url = await generatePreviewImage(data);
      setPreviewDataUrl(url);
      setPrintState('preview');
    } catch {
      setPrintState('idle');
    }
  };

  const handleConfirmPrint = async () => {
    if (!previewDataUrl) return;
    const { savePdfFromImage } = await import("@/lib/generatePdf");
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const kwStr = capacityKw >= 1000
      ? (capacityKw / 1000).toFixed(2) + 'MW'
      : capacityKw.toFixed(2) + 'kW';
    const safeName = (projectName || '태양광발전소').replace(/[\\/:*?"<>|]/g, '_');
    const filename = `${safeName}_${kwStr}_${today}.pdf`;
    await savePdfFromImage(previewDataUrl, filename);
    setPrintState('idle');
    setPreviewDataUrl(null);
  };

  const handleCancelPreview = () => {
    setPrintState('idle');
    setPreviewDataUrl(null);
  };

  const handleOpenProposal = async () => {
    if (!mapRef?.current || totalModules === 0) return;

    const selectedPreset = MODULE_PRESETS.find(p =>
      p.width === moduleConfig.moduleWidth &&
      p.height === moduleConfig.moduleHeight &&
      p.wattage === moduleConfig.moduleWattage
    );
    const baseData: ProposalData = {
      ...BLANK_PROPOSAL,
      // 금액·회사 정보 = 회사 기본값(관리자 설정), 현장별 변경은 제안서 화면 편집에서
      ...proposalDefaults,
      siteType: "roof",
      projectName,
      location,
      totalCapacityKw: capacityKw,
      totalModules,
      moduleWattage: moduleConfig.moduleWattage,
      moduleMaker: selectedPreset?.label ?? "",
      moduleWidth: moduleConfig.moduleWidth,
      moduleHeight: moduleConfig.moduleHeight,
      modulesPerString,
      totalStrings,
      peakSunHours,
      systemEfficiency: systemEfficiency / 100,
      zones: inclusions.map((inc, i) => ({
        label: zoneLabels?.[i] ?? String.fromCharCode(65 + i) + "구역",
        color: POLYGON_COLORS[i % POLYGON_COLORS.length],
        moduleCount: adjustedCounts[i] ?? 0,
        capacityKw: ((adjustedCounts[i] ?? 0) * moduleConfig.moduleWattage) / 1000,
        angle: inc.angle ?? 0,
      })),
      mapImageDataUrl: "",
      clientName: "",
      proposalDate: new Date().toLocaleDateString("ko-KR", { year: "numeric", month: "long" }),
    };

    // 1) Save data synchronously (no await yet) so the new tab can read it immediately
    saveProposalData(baseData);

    // 2) Open the new tab synchronously (in user-gesture context, no popup block)
    window.open("/proposal", "_blank");

    // 3) Capture map image in background and update localStorage
    // PNG at 3x scale can exceed localStorage 5MB limit, so compress to JPEG first
    setPrintState('capturing');
    try {
      const pngDataUrl = await mapRef.current.captureMapImage();
      let mapImageDataUrl = pngDataUrl;
      if (pngDataUrl && pngDataUrl.startsWith("data:image/png")) {
        const img = await new Promise<HTMLImageElement>((res, rej) => {
          const el = new Image();
          el.onload = () => res(el);
          el.onerror = rej;
          el.src = pngDataUrl;
        });
        const cvs = document.createElement("canvas");
        cvs.width = img.width;
        cvs.height = img.height;
        cvs.getContext("2d")!.drawImage(img, 0, 0);
        mapImageDataUrl = cvs.toDataURL("image/jpeg", 0.85);
      }
      if (mapImageDataUrl) {
        saveProposalData({ ...baseData, mapImageDataUrl });
      }
    } catch {
      // map capture failed; proposal page still works without map image
    } finally {
      setPrintState('idle');
    }
  };

  // ── Save ──
  const handleOpenSave = () => {
    setSaveName(projectName);
    setSaveModal(true);
  };

  const handleSave = () => {
    if (!saveName.trim()) return;
    const polygonData = mapRef?.current?.getSaveData() ?? [];
    const project: SavedProject = {
      id: Date.now().toString(),
      name: saveName.trim(),
      savedAt: new Date().toISOString(),
      moduleConfig,
      zoneLabels: zoneLabels ?? [],
      zoneAdjusts,
      polygons: polygonData,
      projectName,
      location,
      modulesPerString,
      peakSunHours,
      systemEfficiency,
    };
    const existing = loadSavedProjects();
    saveSavedProjects([project, ...existing]);
    setSaveModal(false);
    setSaveName("");
  };

  // ── Load ──
  const handleOpenLoad = () => {
    setSavedProjects(loadSavedProjects());
    setLoadModal(true);
  };

  const handleLoad = (project: SavedProject) => {
    // Restore panel state
    setPeakSunHours(project.peakSunHours);
    setSystemEfficiency(project.systemEfficiency);
    setModulesPerString(project.modulesPerString);
    setProjectName(project.projectName);
    setLocation(project.location);
    setZoneAdjusts(project.zoneAdjusts ?? []);

    // Restore parent state (moduleConfig + zoneLabels)
    onLoadProject?.({ moduleConfig: project.moduleConfig, zoneLabels: project.zoneLabels });

    // Restore polygons on map
    mapRef?.current?.loadProject(project.polygons);

    // Re-apply zone adjustments
    (project.zoneAdjusts ?? []).forEach((adj, i) => {
      mapRef?.current?.setZoneAdjust(i, adj);
    });

    setLoadModal(false);
  };

  const handleDeleteProject = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = loadSavedProjects().filter(p => p.id !== id);
    saveSavedProjects(updated);
    setSavedProjects(updated);
  };

  return (
    <div className="flex flex-col gap-3 p-4 h-full overflow-y-auto">

      {/* 저장/불러오기 버튼 */}
      <div className="flex gap-2">
        <button
          onClick={handleOpenSave}
          className="flex-1 py-1.5 bg-emerald-600 text-white rounded text-xs font-semibold hover:bg-emerald-700 transition-colors"
        >
          💾 저장
        </button>
        <button
          onClick={handleOpenLoad}
          className="flex-1 py-1.5 bg-amber-500 text-white rounded text-xs font-semibold hover:bg-amber-600 transition-colors"
        >
          📂 불러오기
        </button>
      </div>

      {/* 저장 모달 */}
      {saveModal && (
        <div className="fixed inset-0 z-[9999] bg-black/60 flex items-center justify-center p-4" onClick={() => setSaveModal(false)}>
          <div className="bg-white rounded-xl shadow-2xl w-80 p-5" onClick={e => e.stopPropagation()}>
            <p className="font-bold text-gray-800 mb-3">프로젝트 저장</p>
            <input
              type="text"
              value={saveName}
              onChange={e => setSaveName(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleSave()}
              placeholder="저장 이름 입력"
              className="w-full border rounded px-3 py-2 text-sm outline-none focus:border-emerald-400 mb-3"
              autoFocus
            />
            <div className="flex gap-2">
              <button onClick={() => setSaveModal(false)} className="flex-1 py-2 bg-gray-200 rounded text-sm hover:bg-gray-300">취소</button>
              <button onClick={handleSave} disabled={!saveName.trim()} className="flex-1 py-2 bg-emerald-600 text-white rounded text-sm hover:bg-emerald-700 disabled:opacity-40">저장</button>
            </div>
          </div>
        </div>
      )}

      {/* 불러오기 모달 */}
      {loadModal && (
        <div className="fixed inset-0 z-[9999] bg-black/60 flex items-center justify-center p-4" onClick={() => setLoadModal(false)}>
          <div className="bg-white rounded-xl shadow-2xl w-96 flex flex-col max-h-[80vh]" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 border-b">
              <span className="font-bold text-gray-800">저장된 프로젝트</span>
              <button onClick={() => setLoadModal(false)} className="text-gray-400 hover:text-gray-600 text-lg leading-none">✕</button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {savedProjects.length === 0 ? (
                <p className="text-sm text-gray-400 text-center py-8">저장된 프로젝트가 없습니다</p>
              ) : savedProjects.map(proj => (
                <div
                  key={proj.id}
                  onClick={() => handleLoad(proj)}
                  className="flex items-center justify-between p-3 border rounded-lg hover:bg-blue-50 cursor-pointer group"
                >
                  <div>
                    <p className="font-semibold text-sm text-gray-800">{proj.name}</p>
                    <p className="text-xs text-gray-400 mt-0.5">
                      {new Date(proj.savedAt).toLocaleString("ko")} · {proj.polygons.filter(p => p.type === 'inclusion').length}구역
                    </p>
                  </div>
                  <button
                    onClick={(e) => handleDeleteProject(proj.id, e)}
                    className="text-gray-300 hover:text-red-500 text-sm px-2 opacity-0 group-hover:opacity-100 transition-opacity"
                  >✕</button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* PDF 정보 입력 */}
      <div className="bg-white border rounded-lg p-4">
        <p className="text-xs font-semibold text-gray-600 mb-3">PDF 도면 정보</p>
        <div className="space-y-2.5">
          <LabelRow label="프로젝트명">
            <input
              type="text"
              value={projectName}
              onChange={e => setProjectName(e.target.value)}
              placeholder="태양광 발전소"
              className="text-xs border rounded px-1.5 py-0.5 outline-none focus:border-blue-400 flex-1 min-w-0"
            />
          </LabelRow>
          <LabelRow label="설치 위치">
            <input
              type="text"
              value={location}
              onChange={e => setLocation(e.target.value)}
              placeholder="예) 전남 해남군 산이면 00번지"
              className="text-xs border rounded px-1.5 py-0.5 outline-none focus:border-blue-400 flex-1 min-w-0"
            />
          </LabelRow>
        </div>
      </div>

      {/* PDF 인쇄 + 사업제안서 버튼 */}
      {mapRef && totalModules > 0 && (
        <div className="flex flex-col gap-2">
          <button
            onClick={handlePrint}
            disabled={printState !== 'idle'}
            className="w-full py-2 bg-slate-700 text-white rounded-lg text-sm font-semibold hover:bg-slate-800 disabled:opacity-50 transition-colors"
          >
            {printState === 'capturing' ? "캡처 중..." : "📄 도면 PDF 인쇄"}
          </button>
          <button
            onClick={handleOpenProposal}
            disabled={printState !== 'idle'}
            className="w-full py-2 bg-blue-600 text-white rounded-lg text-sm font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors"
          >
            {printState === 'capturing' ? "생성 중..." : "📋 사업제안서 생성"}
          </button>
        </div>
      )}

      {/* 독립 제안서 작성 버튼 (배치 없이도 사용 가능) */}
      <div className="border-t pt-3 mt-1">
        <a
          href="/proposal/new"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-1.5 w-full py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg text-sm font-medium transition-colors border border-slate-300"
        >
          ✏️ 직접 입력 제안서 작성
        </a>
      </div>

      {/* 미리보기 모달 */}
      {printState === 'preview' && previewDataUrl && (
        <div
          className="fixed inset-0 z-[9999] bg-black/70 flex items-center justify-center p-4"
          onClick={handleCancelPreview}
        >
          <div
            className="bg-white rounded-xl shadow-2xl flex flex-col overflow-hidden"
            style={{ maxWidth: "95vw", maxHeight: "95vh" }}
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3 border-b bg-gray-50">
              <span className="font-bold text-gray-800 text-base">도면 미리보기</span>
              <div className="flex gap-2">
                <button onClick={handleCancelPreview} className="px-4 py-1.5 text-sm rounded bg-gray-200 hover:bg-gray-300 font-medium">취소</button>
                <button onClick={handleConfirmPrint} className="px-4 py-1.5 text-sm rounded bg-blue-600 text-white hover:bg-blue-700 font-medium">PDF 저장</button>
              </div>
            </div>
            <div className="flex-1 bg-gray-300 overflow-hidden flex items-center justify-center p-2" style={{ minHeight: 0 }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={previewDataUrl} alt="도면 미리보기" className="shadow-xl"
                style={{ maxWidth: "100%", maxHeight: "calc(95vh - 70px)", objectFit: "contain", display: "block" }} />
            </div>
          </div>
        </div>
      )}

      {/* 모듈 규격 */}
      <div className="bg-white border rounded-lg p-4">
        <p className="text-xs font-semibold text-gray-600 mb-3">모듈 규격</p>
        <div className="space-y-2.5">
          <LabelRow label="메이커">
            <select
              value={MODULE_PRESETS.find(p =>
                p.width === moduleConfig.moduleWidth &&
                p.height === moduleConfig.moduleHeight &&
                p.wattage === moduleConfig.moduleWattage
              )?.label ?? ""}
              onChange={e => {
                const preset = MODULE_PRESETS.find(p => p.label === e.target.value);
                if (preset) set({ moduleWidth: preset.width, moduleHeight: preset.height, moduleWattage: preset.wattage });
              }}
              className="text-xs border rounded px-1.5 py-0.5 outline-none focus:border-blue-400 bg-white w-32"
            >
              <option value="">직접 입력</option>
              {MODULE_PRESETS.map(p => (
                <option key={p.label} value={p.label}>{p.label}</option>
              ))}
            </select>
          </LabelRow>
          <LabelRow label="크기 (W×H)">
            <div className="flex items-center gap-1">
              <NumInput value={moduleConfig.moduleWidth} min={500} max={3000} onChange={v => set({ moduleWidth: v })} />
              <span className="text-xs text-gray-400">×</span>
              <NumInput value={moduleConfig.moduleHeight} min={500} max={3000} onChange={v => set({ moduleHeight: v })} />
              <span className="text-xs text-gray-400">mm</span>
            </div>
          </LabelRow>
          <LabelRow label="1장 출력">
            <div className="flex items-center gap-1">
              <NumInput value={moduleConfig.moduleWattage} min={100} max={1000} step={5} onChange={v => set({ moduleWattage: v })} />
              <span className="text-xs text-gray-400">W</span>
            </div>
          </LabelRow>
        </div>
      </div>

      {/* 배치 설정 + 전기 결선 */}
      <div className="bg-white border rounded-lg p-4">
        <p className="text-xs font-semibold text-gray-600 mb-3">배치 설정</p>
        <div className="space-y-2.5">
          <LabelRow label="행 간격">
            <div className="flex items-center gap-1">
              <NumInput value={moduleConfig.rowSpacing} min={0} max={5000} step={10} onChange={v => set({ rowSpacing: v })} />
              <span className="text-xs text-gray-400">mm</span>
            </div>
          </LabelRow>
          <LabelRow label="열 간격">
            <div className="flex items-center gap-1">
              <NumInput value={moduleConfig.colSpacing} min={0} max={1000} step={5} onChange={v => set({ colSpacing: v })} />
              <span className="text-xs text-gray-400">mm</span>
            </div>
          </LabelRow>
          <LabelRow label="세로 최대 장수">
            <div className="flex items-center gap-1">
              <NumInput value={moduleConfig.maxModulesPerColumn} min={1} max={50} step={1} onChange={v => set({ maxModulesPerColumn: v })} />
              <span className="text-xs text-gray-400">장</span>
            </div>
          </LabelRow>
          <div className="border-t pt-2.5 mt-0.5">
            <LabelRow label="스트링 결선 수량">
              <div className="flex items-center gap-1">
                <NumInput value={modulesPerString} min={0} max={100} step={1} onChange={setModulesPerString} />
                <span className="text-xs text-gray-400">개/스트링</span>
              </div>
            </LabelRow>
            <p className="text-xs text-gray-400 mt-1.5">0 입력 시 결선 조정 없음</p>
          </div>
        </div>
      </div>

      {/* 선택 영역 */}
      {inclusions.length > 0 && (
        <div className="bg-blue-50 rounded-lg p-4">
          <p className="text-xs text-gray-500 mb-1">
            선택 영역{exclusions.length > 0 && ` (제외 ${exclusions.length}개 반영)`}
          </p>
          <p className="text-xl font-bold text-blue-600">{Math.round(totalArea).toLocaleString("ko")} m²</p>
          <p className="text-xs text-gray-400 mt-0.5">{(totalArea / 10000).toFixed(3)} ha</p>
          <div className="mt-2 pt-2 border-t space-y-1.5">
            {inclusions.map((p, i) => {
              const color = POLYGON_COLORS[i % POLYGON_COLORS.length];
              const label = zoneLabels?.[i] ?? String.fromCharCode(65 + i) + "구역";
              return (
                <div key={i} className="flex items-center gap-1.5">
                  <span style={{ background: color }} className="inline-block w-2 h-2 rounded-full flex-shrink-0" />
                  {onZoneLabelChange ? (
                    <select value={label} onChange={e => onZoneLabelChange(i, e.target.value)}
                      className="text-xs border rounded px-1 py-0.5 flex-1 min-w-0 outline-none focus:border-blue-400 bg-white">
                      {['A','B','C','D','E','F','G'].map(l => (
                        <option key={l} value={`${l}구역`}>{l}구역</option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-xs text-gray-600 flex-1">{label}</span>
                  )}
                  {inclusions.length > 1 && (
                    <span className="text-xs text-gray-500 flex-shrink-0">{Math.round(inclusionNetAreas[i]).toLocaleString("ko")} m²</span>
                  )}
                  {mapRef && (
                    <button onClick={() => mapRef.current?.duplicateZone(i)} className="text-gray-300 hover:text-blue-500 text-xs leading-none flex-shrink-0 px-0.5" title="구역 복사 (같은 모양으로 복제)">⧉</button>
                  )}
                  {onZoneRemove && (
                    <button onClick={() => onZoneRemove(i)} className="text-gray-300 hover:text-red-500 text-xs leading-none flex-shrink-0 px-0.5" title="구역 삭제">✕</button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 설치불가 구역 (음영/지장물 간섭 등) */}
      {exclusions.length > 0 && (
        <div className="bg-orange-50 rounded-lg p-4">
          <p className="text-xs text-gray-500 mb-2">설치불가 구역 ({exclusions.length}개)</p>
          <div className="space-y-1.5">
            {exclusions.map((exc, i) => {
              const reason = exc.reason ?? '';
              const color = getExclusionColor(reason);
              const isKnownPreset = reason !== '' && EXCLUSION_REASON_PRESETS.includes(reason);
              const showCustomInput = (reason !== '' && !isKnownPreset) || customReasonEditIdx.has(i);
              return (
                <div key={i} className="flex items-center gap-1.5">
                  <span style={{ background: color }} className="inline-block w-2 h-2 rounded-full flex-shrink-0" />
                  {showCustomInput ? (
                    <input
                      type="text"
                      defaultValue={reason}
                      placeholder="사유 입력 (예: 변압기 인접 설치불가)"
                      autoFocus={customReasonEditIdx.has(i) && reason === ''}
                      onBlur={e => {
                        const v = e.target.value.trim();
                        mapRef?.current?.setExclusionReason(i, v);
                        if (!v) {
                          setCustomReasonEditIdx(prev => { const n = new Set(prev); n.delete(i); return n; });
                        }
                      }}
                      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                      className="text-xs border rounded px-1.5 py-0.5 flex-1 min-w-0 outline-none focus:border-orange-400 bg-white"
                    />
                  ) : (
                    <select
                      value={reason}
                      onChange={e => {
                        const v = e.target.value;
                        if (v === '__custom__') {
                          setCustomReasonEditIdx(prev => new Set(prev).add(i));
                        } else {
                          mapRef?.current?.setExclusionReason(i, v);
                        }
                      }}
                      className="text-xs border rounded px-1 py-0.5 flex-1 min-w-0 outline-none focus:border-orange-400 bg-white"
                    >
                      <option value="">(사유 없음)</option>
                      {EXCLUSION_REASON_PRESETS.map(p => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                      <option value="__custom__">직접 입력...</option>
                    </select>
                  )}
                  {mapRef && (
                    <button onClick={() => mapRef.current?.removeExclusionZone(i)} className="text-gray-300 hover:text-red-500 text-xs leading-none flex-shrink-0 px-0.5" title="구역 삭제">✕</button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 배치 결과 */}
      {moduleConfig.enabled ? (
        <div className="bg-purple-50 border border-purple-200 rounded-lg p-4">
          <p className="text-xs font-semibold text-gray-600 mb-3">배치 결과</p>
          {totalRawModules > 0 ? (
            <div className="space-y-2">
              <ResultRow label="배치 모듈 수" value={`${totalRawModules.toLocaleString("ko")} 개` + (isAtLimit ? " ⚠️" : "")} />
              {modulesPerString > 1 && (
                <>
                  <ResultRow label="결선 수량" value={`${modulesPerString} 개/스트링`} />
                  <ResultRow label="확정 모듈 수" value={`${totalModules.toLocaleString("ko")} 개 (${totalStrings}스트링)`} highlight />
                </>
              )}
              <ResultRow label="패널 면적" value={`${(totalModules * moduleConfig.moduleWidth * moduleConfig.moduleHeight / 1_000_000).toFixed(1)} m²`} />
              <ResultRow label="설치 용량" value={capacityKw >= 1000 ? (capacityKw / 1000).toFixed(2) + " MW" : capacityKw.toFixed(2) + " kW"} highlight />
              <ResultRow label="연간 예상 발전량" value={`${annualMwh.toFixed(1)} MWh`} />
              <ResultRow label="연간 CO₂ 절감" value={`${(annualMwh * 1000 * 0.4581 / 1000).toFixed(1)} 톤`} />
            </div>
          ) : inclusions.length > 0 ? (
            <p className="text-xs text-gray-400">배치 계산 중...</p>
          ) : (
            <p className="text-xs text-gray-400">영역을 그리면 자동 배치됩니다</p>
          )}

          {/* 구역별 내역 + 줄 조정 */}
          {inclusions.length > 0 && totalRawModules > 0 && (
            <div className="mt-3 pt-3 border-t space-y-2">
              <p className="text-xs font-semibold text-gray-500">영역별 내역 / 줄 조정</p>
              {inclusions.map((_, i) => {
                const rawCnt = rawCounts[i] ?? 0;
                const cnt = adjustedCounts[i] ?? 0;
                const kw = (cnt * moduleConfig.moduleWattage) / 1000;
                const color = POLYGON_COLORS[i % POLYGON_COLORS.length];
                const polyAngle = inclusions[i]?.angle;
                const adj = getZoneAdjust(i);
                return (
                  <div key={i} className="bg-white rounded p-2 border">
                    {/* 구역 헤더 */}
                    <div className="flex items-center gap-1.5 mb-1.5">
                      <span style={{ background: color }} className="inline-block w-2 h-2 rounded-full" />
                      <span className="text-xs font-medium text-gray-600">
                        {zoneLabels?.[i] ?? String.fromCharCode(65 + i) + "구역"}
                      </span>
                      {polyAngle !== undefined && onZoneAngleChange ? (
                        <div className="flex items-center gap-0.5 ml-1">
                          <input type="number" value={polyAngle.toFixed(1)} min={0} max={360} step={0.5}
                            onChange={e => onZoneAngleChange(i, parseFloat(e.target.value) || 0)}
                            className="text-xs border rounded px-1 py-0 w-16 text-center outline-none focus:border-blue-400" />
                          <span className="text-xs text-gray-400">°</span>
                        </div>
                      ) : polyAngle !== undefined ? (
                        <span className="text-xs text-gray-400 ml-1">{polyAngle.toFixed(1)}°</span>
                      ) : null}
                      <div className="ml-auto text-right">
                        {modulesPerString > 1 && rawCnt !== cnt && (
                          <span className="text-xs text-gray-400 line-through mr-1">{rawCnt.toLocaleString("ko")}</span>
                        )}
                        <span className="text-xs text-purple-600 font-semibold">{cnt.toLocaleString("ko")} 개</span>
                      </div>
                    </div>
                    <div className="flex justify-between mb-2">
                      <span className="text-xs text-gray-500">설치 용량</span>
                      <span className="text-xs font-bold" style={{ color }}>
                        {kw >= 1000 ? (kw / 1000).toFixed(2) + " MW" : kw.toFixed(2) + " kW"}
                      </span>
                    </div>
                    {/* 줄 조정 컨트롤 */}
                    <div className="grid grid-cols-2 gap-1 pt-1.5 border-t">
                      <AdjustControl label="상(북)" value={adj.top} onChange={v => setZoneAdjust(i, { ...adj, top: v })} />
                      <AdjustControl label="하(남)" value={adj.bottom} onChange={v => setZoneAdjust(i, { ...adj, bottom: v })} />
                      <AdjustControl label="좌(서)" value={adj.left} onChange={v => setZoneAdjust(i, { ...adj, left: v })} />
                      <AdjustControl label="우(동)" value={adj.right} onChange={v => setZoneAdjust(i, { ...adj, right: v })} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {isAtLimit && (
            <p className="text-xs text-orange-500 mt-2">
              ⚠️ 최대 {MODULE_LAYOUT_LIMIT.toLocaleString()}개 제한 — 실제 배치 수가 더 많을 수 있습니다
            </p>
          )}
        </div>
      ) : (
        inclusions.length > 0 && (
          <div className="bg-gray-50 border rounded-lg p-4 text-center">
            <p className="text-xs text-gray-400">모듈 배치가 꺼져 있습니다</p>
            <button onClick={() => set({ enabled: true })} className="mt-2 text-xs px-3 py-1.5 bg-purple-500 text-white rounded hover:bg-purple-600">
              배치 켜기
            </button>
          </div>
        )
      )}

      {/* 발전량 파라미터 (최하단) */}
      <div className="bg-white border rounded-lg p-4">
        <p className="text-xs font-semibold text-gray-600 mb-3">발전량 파라미터</p>
        <div className="space-y-3">
          <SliderParam label={`일평균 일조시간 ${peakSunHours}h`} min={2.5} max={5} step={0.1} value={peakSunHours} onChange={setPeakSunHours} />
          <SliderParam label={`시스템 효율 ${systemEfficiency}%`} min={70} max={95} step={1} value={systemEfficiency} onChange={setSystemEfficiency} />
        </div>
      </div>

      {inclusions.length === 0 && (
        <div className="flex-1 flex items-center justify-center text-gray-400 text-sm text-center px-4">
          지도에서 <strong className="text-teal-600 mx-1">영역추가(사각)</strong> 버튼으로<br />
          영역을 그리면 모듈이<br />자동으로 배치됩니다
        </div>
      )}
    </div>
  );
}

function AdjustControl({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <div className="flex items-center gap-1">
      <span className="text-xs text-gray-400 w-10 flex-shrink-0">{label}</span>
      <button onClick={() => onChange(Math.max(0, value - 1))} className="w-5 h-5 flex items-center justify-center bg-gray-100 hover:bg-gray-200 rounded text-xs font-bold leading-none">-</button>
      <span className="text-xs font-semibold w-4 text-center">{value}</span>
      <button onClick={() => onChange(Math.min(10, value + 1))} className="w-5 h-5 flex items-center justify-center bg-gray-100 hover:bg-gray-200 rounded text-xs font-bold leading-none">+</button>
    </div>
  );
}

function NumInput({ value, min, max, step = 1, onChange }: { value: number; min: number; max: number; step?: number; onChange: (v: number) => void }) {
  return (
    <input type="number" value={value} min={min} max={max} step={step}
      onChange={(e) => onChange(+e.target.value)}
      className="w-16 border rounded px-1 py-0.5 text-xs text-center outline-none focus:border-purple-400" />
  );
}

function LabelRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-xs text-gray-500 flex-shrink-0">{label}</span>
      {children}
    </div>
  );
}

function SliderParam({ label, min, max, step, value, onChange }: { label: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void }) {
  return (
    <div>
      <span className="text-xs text-gray-500">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-blue-500 mt-0.5" />
    </div>
  );
}

function ResultRow({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className="flex justify-between items-center">
      <span className="text-xs text-gray-500">{label}</span>
      <span className={`text-sm font-semibold ${highlight ? "text-purple-600 text-base" : "text-gray-700"}`}>{value}</span>
    </div>
  );
}
