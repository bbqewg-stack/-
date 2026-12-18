"use client";

import { useState } from "react";
import AppHeader from "@/components/AppHeader";
import KakaoMap from "@/components/KakaoMap";
import ResultPanel from "@/components/ResultPanel";

interface Coord {
  lat: number;
  lng: number;
}

export default function CapacityPage() {
  const [polygons, setPolygons] = useState<{ area: number; coords: Coord[]; type: 'inclusion' | 'exclusion' }[]>([]);

  return (
    <div className="h-screen flex flex-col">
      <AppHeader title="태양광 용량 분석" subtitle="Capacity Simulation" active="/capacity" />

      <main className="flex-1 flex overflow-hidden" style={{ minHeight: 0 }}>
        <div className="flex-1 relative" style={{ minHeight: 0 }}>
          <div className="absolute inset-0">
            <KakaoMap onAreasChange={setPolygons} />
          </div>
        </div>
        <div className="w-72 border-l bg-gray-50 flex-shrink-0 overflow-y-auto">
          <ResultPanel polygons={polygons} />
        </div>
      </main>
    </div>
  );
}
