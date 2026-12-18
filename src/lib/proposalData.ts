export const PROPOSAL_LS_KEY = "solar_proposal_draft";

export interface ProposalZone {
  label: string;
  color: string;
  moduleCount: number;
  capacityKw: number;
  angle: number;
}

export type SiteType = "roof" | "land";
export type SunHoursMode = "review" | "manual";
export type LoanMethod = "equalPayment" | "equalPrincipal" | "bullet";

export const LOAN_METHOD_LABEL: Record<LoanMethod, string> = {
  equalPayment: "원리금 균등분할상환",
  equalPrincipal: "원금 균등분할상환",
  bullet: "만기 일시상환",
};

export const SITE_TYPE_LABEL: Record<SiteType, { kind: string; scale: string; structure: string[] }> = {
  roof: {
    kind: "건물 지붕·옥상 태양광",
    scale: "지붕·옥상형",
    structure: ["지붕 하중 구조 검토", "앵커 볼트 시공", "철골 구조물 제작·설치", "모듈 고정 프레임 설치"],
  },
  land: {
    kind: "토지(지상) 태양광",
    scale: "지상 고정식",
    structure: ["부지 정지 및 토목 공사", "배수·법면 보호 시설", "기초(파일) 시공 및 구조물 설치", "모듈 고정 프레임 설치"],
  },
};

export interface ProposalData {
  projectName: string;
  location: string;
  totalCapacityKw: number;
  totalModules: number;
  moduleWattage: number;
  moduleMaker: string;
  moduleWidth: number;
  moduleHeight: number;
  modulesPerString: number;
  totalStrings: number;
  peakSunHours: number;
  systemEfficiency: number;
  zones: ProposalZone[];
  mapImageDataUrl: string;
  /** 설치 유형 — 없으면 지붕형(기존 모듈 배치도 연동) */
  siteType?: SiteType;
  // ── 일조시간 기준 ──
  /** review: 부지 검토(위성 일사량·지형 음영) 계산값, manual: 기본값/직접 입력 */
  sunHoursMode?: SunHoursMode;
  /** 부지 검토 계산값 (h/일) */
  reviewSunHours?: number;
  /** 계산 근거 설명 */
  reviewSunNote?: string;
  /** 직접 입력 값 (모드를 바꿔도 보관) */
  manualSunHours?: number;
  // ── 금융 조건 ──
  loanOn?: boolean;
  /** 대출 비율 (% of 공사비) */
  loanRatio?: number;
  /** 연 금리 (%) */
  loanRate?: number;
  /** 거치 기간 (년, 이자만 납입) */
  loanGraceYears?: number;
  /** 상환 기간 (년, 거치 후) */
  loanYears?: number;
  loanMethod?: LoanMethod;
  // editable
  clientName: string;
  smpRate: number;              // SMP 단가 (원/kWh)
  recRate: number;              // REC 단가 (원/kWh)
  recWeight: number;            // REC 가중치 (recRate에만 적용)
  constructionUnitPriceWan: number; // 공사 단가 (만원/kW)
  proposalDate: string;
  // company
  companyName: string;
  companyTel: string;
  companyFax: string;
  companyEmail: string;
  companyWeb: string;
  companyAddress: string;
  companyLicense: string;
}

export const BLANK_PROPOSAL: ProposalData = {
  projectName: "태양광 발전소",
  location: "",
  totalCapacityKw: 0,
  totalModules: 0,
  moduleWattage: 500,
  moduleMaker: "",
  moduleWidth: 1.134,
  moduleHeight: 2.278,
  modulesPerString: 15,
  totalStrings: 0,
  peakSunHours: 3.6,
  systemEfficiency: 1.0,
  zones: [],
  mapImageDataUrl: "",
  clientName: "",
  smpRate: 126,
  recRate: 72,
  recWeight: 1,
  constructionUnitPriceWan: 95,
  proposalDate: "",
  companyName: "주식회사 티앤이",
  companyTel: "055-291-5567",
  companyFax: "055-291-5568",
  companyEmail: "tnekbt1041@naver.com",
  companyWeb: "www.tneepc.com",
  companyAddress: "경남 창원시 의창구 동읍 신촌본포로426",
  companyLicense: "제 경남-02113 호",
};

// ── 회사 기본값 (관리자 화면에서 설정, 전 직원 공통) ──
// 제안서를 새로 만들 때 이 값으로 채우고, 현장별 금액은 제안서 화면 편집에서 그 제안서에만 바꾼다.
export interface ProposalDefaults {
  smpRate: number;
  recRate: number;
  recWeight: number;
  constructionUnitPriceWan: number;
  peakSunHours: number;
  /** 0~1 */
  systemEfficiency: number;
  loanOn: boolean;
  loanRatio: number;
  loanRate: number;
  loanGraceYears: number;
  loanYears: number;
  loanMethod: LoanMethod;
  companyName: string;
  companyTel: string;
  companyFax: string;
  companyEmail: string;
  companyWeb: string;
  companyAddress: string;
  companyLicense: string;
}

export const FACTORY_PROPOSAL_DEFAULTS: ProposalDefaults = {
  smpRate: 126,
  recRate: 72,
  recWeight: 1,
  constructionUnitPriceWan: 95,
  peakSunHours: 3.6,
  systemEfficiency: 1,
  loanOn: false,
  loanRatio: 70,
  loanRate: 5,
  loanGraceYears: 1,
  loanYears: 15,
  loanMethod: "equalPayment",
  companyName: "주식회사 티앤이",
  companyTel: "055-291-5567",
  companyFax: "055-291-5568",
  companyEmail: "tnekbt1041@naver.com",
  companyWeb: "www.tneepc.com",
  companyAddress: "경남 창원시 의창구 동읍 신촌본포로426",
  companyLicense: "제 경남-02113 호",
};

const NUM_RANGE: Record<
  "smpRate" | "recRate" | "recWeight" | "constructionUnitPriceWan" | "peakSunHours" | "systemEfficiency" | "loanRatio" | "loanRate" | "loanGraceYears" | "loanYears",
  [number, number]
> = {
  smpRate: [0, 1000],
  recRate: [0, 1000],
  recWeight: [0, 10],
  constructionUnitPriceWan: [0, 1000],
  peakSunHours: [0.5, 8],
  systemEfficiency: [0.3, 1.2],
  loanRatio: [0, 100],
  loanRate: [0, 30],
  loanGraceYears: [0, 10],
  loanYears: [1, 30],
};
const TEXT_KEYS = ["companyName", "companyTel", "companyFax", "companyEmail", "companyWeb", "companyAddress", "companyLicense"] as const;

/** 저장값·입력값 정리: 빠지거나 범위를 벗어난 값은 공장 기본값으로 */
export function normalizeProposalDefaults(raw: unknown): ProposalDefaults {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out = { ...FACTORY_PROPOSAL_DEFAULTS };
  for (const [k, [lo, hi]] of Object.entries(NUM_RANGE) as [keyof typeof NUM_RANGE, [number, number]][]) {
    const v = Number(r[k]);
    if (r[k] !== undefined && r[k] !== "" && Number.isFinite(v) && v >= lo && v <= hi) out[k] = v;
  }
  for (const k of TEXT_KEYS) {
    if (typeof r[k] === "string") out[k] = (r[k] as string).trim().slice(0, 120);
  }
  if (typeof r.loanOn === "boolean") out.loanOn = r.loanOn;
  else if (r.loanOn === "true" || r.loanOn === "false") out.loanOn = r.loanOn === "true";
  if (typeof r.loanMethod === "string" && r.loanMethod in LOAN_METHOD_LABEL) out.loanMethod = r.loanMethod as LoanMethod;
  out.loanGraceYears = Math.round(out.loanGraceYears);
  out.loanYears = Math.round(out.loanYears);
  return out;
}

/** 제안서 데이터에 회사 기본값 적용 (금액·발전 조건·회사 정보) */
export function withProposalDefaults<T extends Partial<ProposalData>>(data: T, d: ProposalDefaults): T {
  return { ...data, ...d };
}

export function calcBlendedRate(data: Pick<ProposalData, "smpRate" | "recRate" | "recWeight">): number {
  return data.smpRate + data.recRate * data.recWeight;
}

export function calcConstructionCostWan(data: Pick<ProposalData, "constructionUnitPriceWan" | "totalCapacityKw">): number {
  return Math.round(data.constructionUnitPriceWan * data.totalCapacityKw);
}

export function calcAnnualGenerationKwh(data: Pick<ProposalData, "totalCapacityKw" | "peakSunHours" | "systemEfficiency">): number {
  return data.totalCapacityKw * data.peakSunHours * 365 * data.systemEfficiency;
}

export function calcAnnualRevenueWan(data: Pick<ProposalData, "totalCapacityKw" | "peakSunHours" | "systemEfficiency" | "smpRate" | "recRate" | "recWeight">): number {
  const kwh = calcAnnualGenerationKwh(data);
  return Math.round((kwh * calcBlendedRate(data)) / 10000);
}

export function calcBreakevenYear(data: Pick<ProposalData, "totalCapacityKw" | "peakSunHours" | "systemEfficiency" | "smpRate" | "recRate" | "recWeight" | "constructionUnitPriceWan">): number {
  const annualWan = calcAnnualRevenueWan(data);
  if (annualWan <= 0) return 0;
  return Math.ceil(calcConstructionCostWan(data) / annualWan);
}

export function saveProposalData(data: ProposalData): void {
  try { localStorage.setItem(PROPOSAL_LS_KEY, JSON.stringify(data)); } catch {}
}

export function loadProposalData(): ProposalData | null {
  try {
    const raw = localStorage.getItem(PROPOSAL_LS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

// ── 대출 상환 스케줄 (월 단위 계산 → 연도별 합계) ──
export interface LoanYear {
  year: number;
  principal: number; // 만원
  interest: number; // 만원
  balance: number; // 연말 잔액 (만원)
}

export interface LoanPlan {
  amount: number; // 대출금 (만원)
  equity: number; // 자기자본 (만원)
  years: LoanYear[];
  totalInterest: number;
  /** 거치 후 첫 해 연 상환액 (원금+이자) */
  firstRepayYear: number;
  firstRepayAmount: number;
}

export function calcLoanPlan(data: Pick<ProposalData, "constructionUnitPriceWan" | "totalCapacityKw" | "loanOn" | "loanRatio" | "loanRate" | "loanGraceYears" | "loanYears" | "loanMethod">): LoanPlan | null {
  if (!data.loanOn) return null;
  const cost = calcConstructionCostWan(data);
  const amount = Math.round((cost * Math.min(100, Math.max(0, data.loanRatio ?? 0))) / 100);
  if (amount <= 0) return null;
  const r = Math.max(0, data.loanRate ?? 0) / 100 / 12;
  const G = Math.max(0, Math.round(data.loanGraceYears ?? 0)) * 12;
  const N = Math.max(1, Math.round(data.loanYears ?? 1)) * 12;
  const method = data.loanMethod ?? "equalPayment";
  const pay = method === "equalPayment" ? (r > 0 ? (amount * r) / (1 - Math.pow(1 + r, -N)) : amount / N) : 0;

  const years: LoanYear[] = [];
  let bal = amount;
  let totalInterest = 0;
  for (let m = 1; m <= G + N; m++) {
    const y = Math.ceil(m / 12);
    if (!years[y - 1]) years[y - 1] = { year: y, principal: 0, interest: 0, balance: 0 };
    const it = bal * r;
    let pr = 0;
    if (m > G) {
      const k = m - G; // 상환 회차
      if (method === "equalPayment") pr = pay - it;
      else if (method === "equalPrincipal") pr = amount / N;
      else pr = k === N ? bal : 0;
      if (k === N) pr = bal; // 끝전 정리
    }
    bal = Math.max(0, bal - pr);
    years[y - 1].principal += pr;
    years[y - 1].interest += it;
    years[y - 1].balance = bal;
    totalInterest += it;
  }
  const firstRepayYear = Math.floor(G / 12) + 1;
  const fr = years[firstRepayYear - 1];
  return {
    amount,
    equity: cost - amount,
    years,
    totalInterest,
    firstRepayYear,
    firstRepayAmount: fr ? fr.principal + fr.interest : 0,
  };
}

/** 일조시간 기준 표시 */
export function sunHoursSourceLabel(data: Pick<ProposalData, "sunHoursMode">): string {
  return data.sunHoursMode === "review" ? "부지 검토 계산값" : "기준값";
}
