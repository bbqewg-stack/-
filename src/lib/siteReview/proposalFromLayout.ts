// 부지 검토 자동 배치 결과 → 사업제안서(/proposal) 데이터
// 제안서 화면은 새 탭에서 localStorage(PROPOSAL_LS_KEY)를 읽으므로, 데이터와 배치도 이미지를 먼저 저장한 뒤 연다.

import { BLANK_PROPOSAL, loadProposalData, saveProposalData, type ProposalData, type ProposalDefaults } from "@/lib/proposalData";
import type { LayoutResult } from "./autoLayout";
import { buildSheet } from "./sheet";
import { sheetMapImage } from "./sheetOutput";
import type { NeighborParcel, ReviewParcel } from "./types";

/** 제안서 구역 범례 색 (배치도 모듈색과 어울리는 남색 계열부터) */
const ZONE_COLORS = ["#1e3a8a", "#0e7490", "#047857", "#b45309", "#6d28d9", "#be185d", "#334155"];

export interface ProposalSource {
  parcels: ReviewParcel[];
  neighbors: NeighborParcel[];
  layout: LayoutResult;
  stationName: string;
  location: string;
  /** 회사 기본값 (관리자 설정) */
  defaults: ProposalDefaults;
  /** 일조시간 기준: 부지 검토 계산값(있으면) 또는 기준값 */
  sun: { mode: "review" | "manual"; review: { hours: number; note: string } | null };
}

export function proposalFromLayout({ parcels, neighbors, layout, stationName, location, defaults, sun }: ProposalSource): ProposalData {
  const o = layout.options;
  const perBlock = o.rows * o.cols;
  // 같은 부지로 다시 만들 때는 그 현장에서 직전에 고친 단가·고객명 등을 이어받는다 (그 외에는 회사 기본값)
  const prev = loadProposalData();
  const keep =
    prev && prev.siteType === "land" && prev.location === location
      ? {
          clientName: prev.clientName,
          smpRate: prev.smpRate,
          recRate: prev.recRate,
          recWeight: prev.recWeight,
          constructionUnitPriceWan: prev.constructionUnitPriceWan,
          systemEfficiency: prev.systemEfficiency,
          loanOn: prev.loanOn,
          loanRatio: prev.loanRatio,
          loanRate: prev.loanRate,
          loanGraceYears: prev.loanGraceYears,
          loanYears: prev.loanYears,
          loanMethod: prev.loanMethod,
        }
      : {};
  const manualSunHours = (prev && prev.siteType === "land" && prev.location === location ? prev.manualSunHours : undefined) ?? defaults.peakSunHours;
  const useReview = sun.mode === "review" && !!sun.review;

  let mapImageDataUrl = "";
  try {
    mapImageDataUrl = sheetMapImage(buildSheet({ parcels, neighbors, layout, stationName, location }));
  } catch {
    // 이미지가 없어도 제안서는 열리게 (편집 화면에서 직접 올릴 수 있음)
  }

  return {
    ...BLANK_PROPOSAL,
    ...defaults,
    proposalDate: new Date().toLocaleDateString("ko-KR", { year: "numeric", month: "long" }),
    projectName: stationName,
    location,
    siteType: "land",
    totalCapacityKw: Math.round(layout.kw * 100) / 100,
    totalModules: layout.modules,
    moduleWattage: o.module.watt,
    moduleMaker: o.module.label,
    moduleWidth: o.module.width / 1000,
    moduleHeight: o.module.length / 1000,
    modulesPerString: perBlock,
    totalStrings: layout.blocks.length,
    zones: layout.zones
      .filter(z => z.blocks > 0)
      .map((z, i) => {
        const n = z.blocks * perBlock;
        return {
          label: `${String.fromCharCode(65 + z.index)}구역`,
          color: ZONE_COLORS[i % ZONE_COLORS.length],
          moduleCount: n,
          capacityKw: (n * o.module.watt) / 1000,
          angle: 0, // 정남향 배치
        };
      }),
    mapImageDataUrl,
    ...keep,
    sunHoursMode: useReview ? "review" : "manual",
    reviewSunHours: sun.review?.hours,
    reviewSunNote: sun.review?.note,
    manualSunHours,
    peakSunHours: useReview ? sun.review!.hours : manualSunHours,
  };
}

/** 제안서 데이터를 저장하고 새 탭으로 연다 — 클릭 이벤트 안에서 동기로 호출해야 팝업 차단을 피한다 */
export function openProposal(data: ProposalData): boolean {
  saveProposalData(data);
  // 이미지가 커서 저장에 실패했다면 이미지 없이라도 연다
  if (data.mapImageDataUrl && loadProposalData()?.mapImageDataUrl !== data.mapImageDataUrl) {
    saveProposalData({ ...data, mapImageDataUrl: "" });
  }
  return !!window.open("/proposal", "_blank");
}
