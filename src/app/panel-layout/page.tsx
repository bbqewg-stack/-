"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import Link from "next/link";
import UserMenu from "@/components/UserMenu";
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
      <header className="bg-purple-700 text-white px-4 py-3 flex items-center justify-between shadow-md flex-shrink-0">
        <div className="flex items-center gap-3">
          <h1 className="text-base font-bold tracking-tight flex items-center gap-2">
            <img src="/company-logo.png" alt="TNE" className="h-6 w-auto bg-white rounded px-1 py-0.5" />
            (주)티앤이 태양광 발전소 모듈 배치 프로그램
          </h1>
          <span className="text-xs bg-purple-500 px-2 py-0.5 rounded-full">
            영역 선택 → 자동 배치
          </span>
        </div>
        <div className="flex items-center gap-2">
          {/* 배치 on/off 토글 */}
          <button
            onClick={() => setModuleConfig(c => ({ ...c, enabled: !c.enabled }))}
            className={`text-xs px-3 py-1.5 rounded font-medium transition-colors ${
              moduleConfig.enabled
                ? "bg-white text-purple-700 hover:bg-purple-50"
                : "bg-purple-500 text-white hover:bg-purple-400"
            }`}
          >
            {moduleConfig.enabled ? "배치 표시 중" : "배치 숨김"}
          </button>
          <Link
            href="/"
            className="text-xs bg-purple-500 text-white px-3 py-1.5 rounded font-medium hover:bg-purple-600 transition-colors"
          >
            용량 분석
          </Link>
          <Link
            href="/site-review"
            className="text-xs bg-emerald-400 text-slate-900 px-3 py-1.5 rounded font-medium hover:bg-emerald-300 transition-colors"
          >
            부지 검토
          </Link>
          <Link
            href="/history"
            className="text-xs bg-white text-purple-700 px-3 py-1.5 rounded font-medium hover:bg-purple-50 transition-colors"
          >
            분석 이력
          </Link>
          <UserMenu />
        </div>
      </header>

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
