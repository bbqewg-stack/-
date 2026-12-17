"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import AppHeader from "@/components/AppHeader";
import KakaoMap, { KakaoMapHandle } from "@/components/KakaoMap";
import ModuleLayoutPanel from "@/components/ModuleLayoutPanel";
import { ModuleConfig, DEFAULT_MODULE_CONFIG } from "@/lib/moduleLayout";

interface Coord {
  lat: number;
  lng: number;
}

export default function LayoutPage() {
  const [polygons, setPolygons] = useState<{ area: number; coords: Coord[]; type: 'inclusion' | 'exclusion'; angle?: number }[]>([]);
  const [moduleConfig, setModuleConfig] = useState<ModuleConfig>({
    ...DEFAULT_MODULE_CONFIG,
    enabled: true,
  });
  const [moduleCounts, setModuleCounts] = useState<number[]>([]);
  const [zoneLabels, setZoneLabels] = useState<string[]>([]);
  const mapRef = useRef<KakaoMapHandle>(null);
  const prevInclusionCountRef = useRef(0);

  useEffect(() => {
    const inclusions = polygons.filter(p => p.type === 'inclusion');
    if (inclusions.length > prevInclusionCountRef.current) {
      setZoneLabels(prev => {
        const next = [...prev];
        while (next.length < inclusions.length) {
          next.push(String.fromCharCode(65 + next.length) + "구역");
        }
        return next;
      });
    }
    prevInclusionCountRef.current = inclusions.length;
  }, [polygons]);

  const handleZoneLabelChange = useCallback((index: number, label: string) => {
    setZoneLabels(prev => {
      const next = [...prev];
      next[index] = label;
      return next;
    });
    mapRef.current?.renameZone(index, label);
  }, []);

  const handleZoneAngleChange = useCallback((index: number, angle: number) => {
    mapRef.current?.setZoneAngle(index, angle);
  }, []);

  const handleZoneRemove = useCallback((index: number) => {
    mapRef.current?.removeZone(index);
    setZoneLabels(prev => prev.filter((_, i) => i !== index));
    prevInclusionCountRef.current = Math.max(0, prevInclusionCountRef.current - 1);
  }, []);

  const [detectedLocation, setDetectedLocation] = useState<string>("");

  const handleLoadProject = useCallback(({ moduleConfig: mc, zoneLabels: zl }: { moduleConfig: ModuleConfig; zoneLabels: string[] }) => {
    setModuleConfig(mc);
    setZoneLabels(zl);
    prevInclusionCountRef.current = zl.length;
  }, []);


  return (
    <div className="h-screen flex flex-col">
      <AppHeader
        title="모듈 배치도"
        subtitle="Panel Layout Planner"
        active="/panel-layout"
        right={
          <div className="flex items-center gap-3">
            <span className="text-[11px] text-slate-400">영역 선택 → 자동 배치</span>
            <button
              onClick={() => setModuleConfig(c => ({ ...c, enabled: !c.enabled }))}
              className={`h-7 px-3 rounded-md text-[12px] font-medium ring-1 transition-colors ${
                moduleConfig.enabled ? "bg-sky-500/15 text-sky-200 ring-sky-400/40 hover:bg-sky-500/25" : "bg-white/5 text-slate-400 ring-white/15 hover:text-white"
              }`}
            >
              {moduleConfig.enabled ? "배치 표시 중" : "배치 숨김"}
            </button>
          </div>
        }
      />

      <main className="flex-1 flex overflow-hidden" style={{ minHeight: 0 }}>
        <div className="flex-1 relative" style={{ minHeight: 0 }}>
          <div className="absolute inset-0">
            <KakaoMap
              ref={mapRef}
              onAreasChange={setPolygons}
              moduleConfig={moduleConfig}
              onModuleCountsChange={setModuleCounts}
              onLocationDetected={setDetectedLocation}
            />
          </div>
        </div>
        <div className="w-72 border-l bg-gray-50 flex-shrink-0 overflow-y-auto">
          <ModuleLayoutPanel
            polygons={polygons}
            moduleConfig={moduleConfig}
            onModuleConfigChange={setModuleConfig}
            moduleCounts={moduleCounts}
            mapRef={mapRef}
            zoneLabels={zoneLabels}
            onZoneLabelChange={handleZoneLabelChange}
            onZoneAngleChange={handleZoneAngleChange}
            onZoneRemove={handleZoneRemove}
            onLoadProject={handleLoadProject}
            externalLocation={detectedLocation}
          />
        </div>
      </main>
    </div>
  );
}
