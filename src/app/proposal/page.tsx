"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { fetchProposalDefaults } from "@/lib/proposalDefaultsClient";
import {
  ProposalData,
  loadProposalData,
  PROPOSAL_LS_KEY,
  SITE_TYPE_LABEL,
  type SiteType,
  LOAN_METHOD_LABEL,
  type LoanMethod,
  calcLoanPlan,
  sunHoursSourceLabel,
  saveProposalData,
  calcAnnualGenerationKwh,
  calcAnnualRevenueWan,
  calcBlendedRate,
  calcConstructionCostWan,
} from "@/lib/proposalData";

// ── helpers ──────────────────────────────────────────────────────────────────

function fmtKw(kw: number) {
  return kw >= 1000 ? (kw / 1000).toFixed(2) + " MW" : kw.toFixed(2) + " kW";
}
function fmtWan(n: number) {
  return n >= 10000
    ? (n / 10000).toFixed(2) + "억원"
    : n.toLocaleString("ko") + "만원";
}
function fmtKwh(kwh: number) {
  return kwh >= 1000000
    ? (kwh / 1000000).toFixed(2) + " GWh"
    : kwh >= 1000
    ? (kwh / 1000).toFixed(1) + " MWh"
    : kwh.toFixed(0) + " kWh";
}

// ── Edit sidebar ──────────────────────────────────────────────────────────────

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mb-3">
      <label className="block text-xs text-slate-400 mb-1">{label}</label>
      {children}
    </div>
  );
}

const inputCls = "w-full bg-slate-700 text-white text-sm rounded px-2 py-1.5 outline-none focus:ring-1 focus:ring-blue-400 border border-slate-600";

function EditSidebar({ data, onChange }: { data: ProposalData; onChange: (d: ProposalData) => void }) {
  const set = (patch: Partial<ProposalData>) => onChange({ ...data, ...patch });
  const [applying, setApplying] = useState(false);
  const applyCompanyDefaults = async () => {
    if (!confirm("단가·발전 조건·회사 정보를 회사 기본값으로 되돌릴까요?")) return;
    setApplying(true);
    try {
      set(await fetchProposalDefaults(true));
    } finally {
      setApplying(false);
    }
  };
  const blended = calcBlendedRate(data);
  const totalCost = calcConstructionCostWan(data);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const result = ev.target?.result as string;
      if (result) set({ mapImageDataUrl: result });
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  return (
    <div className="no-print fixed top-12 right-0 bottom-0 w-72 bg-slate-800 text-white overflow-y-auto p-4 z-40 border-l border-slate-700 shadow-2xl">
      <p className="text-xs font-bold text-slate-300 mb-4 uppercase tracking-widest">제안서 편집</p>

      <Field label="고객사명 (제안 받는 회사)">
        <input className={inputCls} value={data.clientName} onChange={e => set({ clientName: e.target.value })} placeholder="예) 대성정밀 주식회사" />
      </Field>
      <Field label="프로젝트명">
        <input className={inputCls} value={data.projectName} onChange={e => set({ projectName: e.target.value })} />
      </Field>
      <Field label="설치 위치">
        <input className={inputCls} value={data.location} onChange={e => set({ location: e.target.value })} />
      </Field>
      <Field label="설치 유형">
        <select className={inputCls} value={data.siteType ?? "roof"} onChange={e => set({ siteType: e.target.value as SiteType })}>
          <option value="land">토지(지상) 태양광</option>
          <option value="roof">건물 지붕·옥상 태양광</option>
        </select>
      </Field>
      <Field label="제안서 날짜">
        <input className={inputCls} value={data.proposalDate} onChange={e => set({ proposalDate: e.target.value })} />
      </Field>

      <hr className="border-slate-600 my-4" />
      <div className="flex items-center justify-between mb-2">
        <p className="text-xs font-bold text-slate-300 uppercase tracking-widest">수익 분석</p>
        <button
          onClick={applyCompanyDefaults}
          disabled={applying}
          className="text-[11px] px-2 py-1 rounded bg-slate-700 hover:bg-slate-600 text-slate-200 disabled:opacity-50"
          title="관리자 화면에서 정한 회사 기본 단가·조건·회사 정보로 되돌립니다"
        >
          {applying ? "불러오는 중…" : "회사 기본값으로"}
        </button>
      </div>
      <p className="mb-3 text-[11px] leading-relaxed text-slate-400">
        여기서 바꾼 값은 <b className="text-slate-200">이 제안서에만</b> 적용됩니다. 전 직원 공통 기본값은 관리자 화면에서 바꿉니다.
      </p>

      <Field label="SMP 단가 (원/kWh)">
        <input className={inputCls} type="number" value={data.smpRate} onChange={e => set({ smpRate: +e.target.value })} />
      </Field>
      <Field label="REC 단가 (원/kWh)">
        <input className={inputCls} type="number" value={data.recRate} onChange={e => set({ recRate: +e.target.value })} />
      </Field>
      <Field label="REC 가중치">
        <input className={inputCls} type="number" step="0.1" value={data.recWeight} onChange={e => set({ recWeight: +e.target.value })} />
      </Field>
      <div className="mb-3 p-2 bg-slate-700 rounded text-xs text-slate-300">
        적용 단가: {data.smpRate} + {data.recRate} × {data.recWeight} = <span className="text-white font-bold">{blended.toFixed(1)}원/kWh</span>
      </div>

      <Field label={`공사 단가 (만원/kW) → 총 ${totalCost.toLocaleString("ko")}만원`}>
        <input className={inputCls} type="number" value={data.constructionUnitPriceWan}
          onChange={e => set({ constructionUnitPriceWan: +e.target.value })} />
      </Field>
      <Field label="일평균 일조시간 기준">
        {data.reviewSunHours ? (
          <div className="grid grid-cols-2 gap-1 mb-2 rounded bg-slate-700 p-1">
            {(["review", "manual"] as const).map(m => (
              <button
                key={m}
                onClick={() =>
                  set(
                    m === "review"
                      ? { sunHoursMode: "review", peakSunHours: data.reviewSunHours!, manualSunHours: data.sunHoursMode === "review" ? data.manualSunHours : data.peakSunHours }
                      : { sunHoursMode: "manual", peakSunHours: data.manualSunHours ?? data.peakSunHours },
                  )
                }
                className={`text-[11px] py-1.5 rounded font-semibold ${
                  (data.sunHoursMode ?? "manual") === m ? "bg-blue-500 text-white" : "text-slate-300 hover:bg-slate-600"
                }`}
              >
                {m === "review" ? `부지 검토값 ${(data.reviewSunHours ?? 0).toFixed(2)}h` : "직접 입력"}
              </button>
            ))}
          </div>
        ) : null}
        {data.sunHoursMode === "review" && data.reviewSunHours ? (
          <p className="text-[11px] leading-relaxed text-slate-400">{data.reviewSunNote}</p>
        ) : (
          <input
            className={inputCls}
            type="number"
            step="0.01"
            value={data.peakSunHours}
            onChange={e => set({ peakSunHours: +e.target.value, manualSunHours: +e.target.value, sunHoursMode: "manual" })}
          />
        )}
      </Field>
      <Field label="시스템 효율 (%)">
        <input className={inputCls} type="number" value={Math.round(data.systemEfficiency * 100)}
          onChange={e => set({ systemEfficiency: +e.target.value / 100 })} />
      </Field>

      <hr className="border-slate-600 my-4" />
      <div className="flex items-center justify-between mb-3">
        <p className="text-xs font-bold text-slate-300 uppercase tracking-widest">금융 조건</p>
        <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
          <input type="checkbox" checked={!!data.loanOn} onChange={e => set({ loanOn: e.target.checked })} className="accent-blue-500" />
          대출 적용
        </label>
      </div>
      {data.loanOn && (
        <>
          <Field label={`대출 비율 (%) → 대출금 ${Math.round((totalCost * (data.loanRatio ?? 0)) / 100).toLocaleString("ko")}만원`}>
            <input className={inputCls} type="number" min={0} max={100} value={data.loanRatio ?? 0} onChange={e => set({ loanRatio: +e.target.value })} />
          </Field>
          <Field label="연 금리 (%)">
            <input className={inputCls} type="number" step="0.01" min={0} value={data.loanRate ?? 0} onChange={e => set({ loanRate: +e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="거치 기간 (년)">
              <input className={inputCls} type="number" min={0} max={10} value={data.loanGraceYears ?? 0} onChange={e => set({ loanGraceYears: Math.max(0, Math.round(+e.target.value)) })} />
            </Field>
            <Field label="상환 기간 (년)">
              <input className={inputCls} type="number" min={1} max={30} value={data.loanYears ?? 1} onChange={e => set({ loanYears: Math.max(1, Math.round(+e.target.value)) })} />
            </Field>
          </div>
          <Field label="상환 방식">
            <select className={inputCls} value={data.loanMethod ?? "equalPayment"} onChange={e => set({ loanMethod: e.target.value as LoanMethod })}>
              {(Object.keys(LOAN_METHOD_LABEL) as LoanMethod[]).map(m => (
                <option key={m} value={m}>{LOAN_METHOD_LABEL[m]}</option>
              ))}
            </select>
          </Field>
          <p className="text-[11px] leading-relaxed text-slate-400 -mt-1 mb-2">거치 기간에는 이자만 내고, 이후 상환 기간 동안 선택한 방식으로 갚습니다. 월 단위로 계산합니다.</p>
        </>
      )}

      <hr className="border-slate-600 my-4" />
      <p className="text-xs font-bold text-slate-300 mb-3 uppercase tracking-widest">배치도 이미지</p>

      {data.mapImageDataUrl ? (
        <div className="mb-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={data.mapImageDataUrl} alt="배치도 미리보기" className="w-full rounded border border-slate-600 object-contain mb-2" style={{ maxHeight: "120px" }} />
          <div className="flex gap-2">
            <label className="flex-1 text-center text-xs py-1.5 bg-slate-600 hover:bg-slate-500 rounded cursor-pointer">
              교체
              <input type="file" accept="image/*" className="hidden" onChange={handleImageUpload} />
            </label>
            <button onClick={() => set({ mapImageDataUrl: "" })} className="flex-1 text-xs py-1.5 bg-red-800 hover:bg-red-700 rounded">
              삭제
            </button>
          </div>
        </div>
      ) : (
        <label className="flex flex-col items-center justify-center w-full h-20 border-2 border-dashed border-slate-600 rounded-lg cursor-pointer hover:border-blue-400 hover:bg-slate-700 transition-colors mb-3">
          <span className="text-slate-400 text-xs text-center leading-relaxed">클릭하여 배치도 이미지 첨부<br />(CAD 캡처, JPG/PNG)</span>
          <input type="file" accept="image/*" className="hidden" onChange={handleImageUpload} />
        </label>
      )}

      <hr className="border-slate-600 my-4" />
      <p className="text-xs font-bold text-slate-300 mb-3 uppercase tracking-widest">시공사 정보</p>

      <Field label="회사명"><input className={inputCls} value={data.companyName} onChange={e => set({ companyName: e.target.value })} /></Field>
      <Field label="전화"><input className={inputCls} value={data.companyTel} onChange={e => set({ companyTel: e.target.value })} /></Field>
      <Field label="팩스"><input className={inputCls} value={data.companyFax} onChange={e => set({ companyFax: e.target.value })} /></Field>
      <Field label="이메일"><input className={inputCls} value={data.companyEmail} onChange={e => set({ companyEmail: e.target.value })} /></Field>
      <Field label="홈페이지"><input className={inputCls} value={data.companyWeb} onChange={e => set({ companyWeb: e.target.value })} /></Field>
      <Field label="주소"><input className={inputCls} value={data.companyAddress} onChange={e => set({ companyAddress: e.target.value })} /></Field>
      <Field label="면허번호"><input className={inputCls} value={data.companyLicense} onChange={e => set({ companyLicense: e.target.value })} /></Field>

      <button
        onClick={() => saveProposalData(data)}
        className="w-full mt-2 py-2 bg-emerald-600 hover:bg-emerald-700 rounded text-sm font-semibold"
      >
        변경사항 저장
      </button>
    </div>
  );
}

// ── Page section wrapper ──────────────────────────────────────────────────────

function Page({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`proposal-page ${className}`}>
      {children}
      <div className="page-logo-footer">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/company-logo.png" alt="TNE" style={{ height: "22px", width: "auto", objectFit: "contain" }} />
      </div>
    </div>
  );
}

// ── Section divider title ─────────────────────────────────────────────────────

function SectionTitle({ num, title, sub }: { num: string; title: string; sub?: string }) {
  return (
    <div className="flex items-start gap-4 mb-6">
      <div className="flex-shrink-0 w-10 h-10 bg-navy rounded-lg flex items-center justify-center text-white font-black text-sm">
        {num}
      </div>
      <div>
        <h2 className="text-xl font-bold text-navy">{title}</h2>
        {sub && <p className="text-xs text-slate-400 mt-0.5">{sub}</p>}
      </div>
    </div>
  );
}

// ── 01. Cover ────────────────────────────────────────────────────────────────

function CoverPage({ data }: { data: ProposalData }) {
  return (
    <Page className="cover-page flex">
      {/* Left blue panel */}
      <div className="w-56 bg-navy flex-shrink-0 flex flex-col justify-between p-8">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/company-logo.png" alt="TNE" className="h-10 w-auto object-contain bg-white rounded px-2 py-1" />
        <div>
          <div className="w-8 h-0.5 bg-blue-300 mb-4" />
          <p className="text-blue-200 text-sm leading-relaxed">
            태양광발전소<br />시공 전문기업
          </p>
          <p className="text-blue-300 text-sm mt-2">Tech &amp; Engineering Corp.</p>
        </div>
      </div>

      {/* Right content */}
      <div className="flex-1 flex flex-col justify-between p-10">
        <div>
          {data.clientName && (
            <p className="text-slate-400 text-sm font-medium mb-2">
              {data.clientName} 귀중
            </p>
          )}
          <div className="w-12 h-0.5 bg-navy mb-5" />
          <h1 className="text-3xl font-black text-navy leading-tight mb-2">
            {data.projectName || "태양광 발전 사업"}
          </h1>
          <h2 className="text-lg font-bold text-slate-500 mb-6">
            Solar Power Project Proposal
          </h2>
          {data.location && (
            <p className="text-base font-bold text-slate-700 mt-2 mb-1">
              {data.location}
            </p>
          )}
          <div className="flex gap-6 mt-6">
            <div className="text-center">
              <p className="text-3xl font-black text-blue-600">{fmtKw(data.totalCapacityKw)}</p>
            </div>
          </div>
        </div>

        <div className="flex items-end justify-between">
          <ul className="text-sm text-slate-500 space-y-1">
            <li>• 태양광 모듈 배치도 / Solar Modules Site Plan</li>
            <li>• 예상 용량 및 발전 수익 분석 / Revenue Analysis</li>
            <li>• 사업 진행 절차 / Project Process</li>
          </ul>
          <div className="text-right text-xs text-slate-400 flex flex-col items-end gap-1">
            <p className="font-semibold text-slate-600 text-sm">{data.proposalDate}</p>
            <div className="flex items-center gap-2">
              <p className="text-sm text-slate-500">{data.companyName}</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/company-logo.png" alt="TNE" style={{ height: "20px", width: "auto", objectFit: "contain", opacity: 0.65 }} />
            </div>
          </div>
        </div>
      </div>
    </Page>
  );
}

// ── 02. Executive Summary ────────────────────────────────────────────────────

function KpiCard({ label, value, sub, accent = false }: { label: string; value: string; sub?: string; accent?: boolean }) {
  return (
    <div className={`rounded-xl p-5 ${accent ? "bg-navy text-white" : "bg-slate-50 border border-slate-200"}`}>
      <p className={`text-xs font-medium mb-1 ${accent ? "text-blue-200" : "text-slate-400"}`}>{label}</p>
      <p className={`text-2xl font-black ${accent ? "text-white" : "text-navy"}`}>{value}</p>
      {sub && <p className={`text-xs mt-1 ${accent ? "text-blue-200" : "text-slate-400"}`}>{sub}</p>}
    </div>
  );
}

function ExecutiveSummaryPage({ data }: { data: ProposalData }) {
  const annualKwh = calcAnnualGenerationKwh(data);
  const annualWan = calcAnnualRevenueWan(data);
  const cost = calcConstructionCostWan(data);
  const breakevenYr = degradedBreakeven(annualWan, cost);
  const twentyYrWan = Math.round(degradedCumWan(annualWan, 20));
  const roi20 = cost > 0 ? Math.round((twentyYrWan / cost) * 100) : 0;
  const chartYears = [1, 2, 3, 5, 7, 10, 13, 15, 17, 20];

  return (
    <Page>
      <SectionTitle num="01" title="사업 핵심 요약" sub="Executive Summary" />

      {/* print에서 flex-1로 나머지 높이를 채워 내용을 균등 배분 */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
        <div>
          <div className="grid grid-cols-4 gap-4 mb-5">
            <KpiCard label="예상 설치 용량" value={fmtKw(data.totalCapacityKw)} sub={`모듈 ${data.totalModules.toLocaleString("ko")}장`} accent />
            <KpiCard label="연간 예상 발전량" value={fmtKwh(annualKwh)} sub={`일조 ${data.peakSunHours}h/일 기준 (${sunHoursSourceLabel(data)})`} />
            <KpiCard label="연평균 예상 수익" value={fmtWan(annualWan)} sub={`단가 ${calcBlendedRate(data).toFixed(1)}원/kWh`} />
            <KpiCard label="예상 투자 회수 기간" value={`${breakevenYr}년`} sub={`20년 예상 누적 ${fmtWan(twentyYrWan)}`} accent />
          </div>

          <div className="grid grid-cols-2 gap-5">
            <table className="w-full text-sm border-collapse">
              <tbody>
                {[
                  ["사업명", data.projectName || "태양광 발전소"],
                  ["설치 위치", data.location || "-"],
                  ["사업 구분", SITE_TYPE_LABEL[data.siteType ?? "roof"].kind],
                  ["계통 연계", data.totalCapacityKw >= 1000 ? "22.9kV 특고압 연계" : "380V 저압 연계"],
                  ["모듈 방위각", data.zones.length > 0 ? (() => {
                    const angles = data.zones.map(z => z.angle);
                    return angles.every(a => a === angles[0]) ? `${angles[0].toFixed(1)}°` : `최소 ${Math.min(...angles).toFixed(1)}° / 최대 ${Math.max(...angles).toFixed(1)}°`;
                  })() : "-"],
                ].map(([k, v], i) => (
                  <tr key={i} className={i % 2 === 0 ? "bg-slate-50" : "bg-white"}>
                    <td className="py-2 px-3 text-slate-500 font-medium text-xs border border-slate-200 w-32">{k}</td>
                    <td className="py-2 px-3 text-slate-700 border border-slate-200">{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <table className="w-full text-sm border-collapse">
              <tbody>
                {[
                  ["모듈 사양", data.moduleMaker || `${data.moduleWattage}W`],
                  ["총 모듈 수", `${data.totalModules.toLocaleString("ko")} 장`],
                  ["예상 공사금액", fmtWan(cost)],
                  ["20년 예상 누적 수익", fmtWan(twentyYrWan)],
                  ["20년 예상 투자수익률", `${roi20}%`],
                ].map(([k, v], i) => (
                  <tr key={i} className={i % 2 === 0 ? "bg-slate-50" : "bg-white"}>
                    <td className="py-2 px-3 text-slate-500 font-medium text-xs border border-slate-200 w-36">{k}</td>
                    <td className="py-2 px-3 text-slate-700 border border-slate-200 font-semibold">{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* 20년 누적 수익 미니 바 차트 */}
        <div className="border border-slate-200 rounded-xl p-4 bg-slate-50">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs font-semibold text-slate-500">20년 누적 예상 수익 추이 (연간 0.6% 발전량 감소 반영)</p>
            <p className="text-xs font-black text-navy">20년 합계: {fmtWan(twentyYrWan)} · ROI {roi20}%</p>
          </div>
          <div className="flex items-end gap-1" style={{ height: "72px" }}>
            {chartYears.map(yr => {
              const cum = degradedCumWan(annualWan, yr);
              const pct = twentyYrWan > 0 ? (cum / twentyYrWan) * 100 : 0;
              const isBreakeven = yr === breakevenYr;
              const recovered = cum >= cost;
              return (
                <div key={yr} className="flex-1 flex flex-col items-center justify-end" style={{ height: "100%" }}>
                  <div style={{
                    width: "100%",
                    height: `${Math.max(3, pct * 0.72)}px`,
                    backgroundColor: isBreakeven ? "#10b981" : recovered ? "#3b82f6" : "#93c5fd",
                    borderRadius: "2px 2px 0 0",
                  }} />
                  <span style={{ fontSize: "9px", color: "#94a3b8", marginTop: "2px" }}>{yr}년</span>
                </div>
              );
            })}
          </div>
          <div className="mt-2 pt-2 border-t border-slate-200 flex items-center gap-4 text-xs text-slate-400">
            <span className="flex items-center gap-1">
              <span style={{ display: "inline-block", width: 10, height: 10, backgroundColor: "#10b981", borderRadius: 2 }} />투자 회수
            </span>
            <span className="flex items-center gap-1">
              <span style={{ display: "inline-block", width: 10, height: 10, backgroundColor: "#3b82f6", borderRadius: 2 }} />수익 달성
            </span>
            <span className="flex items-center gap-1">
              <span style={{ display: "inline-block", width: 10, height: 10, backgroundColor: "#93c5fd", borderRadius: 2 }} />누적 중
            </span>
          </div>
        </div>

        <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-700">
          ※ 수익 분석은 전력거래소 현물시세 기준이며, SMP·REC 가격 변동에 따라 실제 수익은 달라질 수 있습니다.<br />
          ※ 태양광 예상 설치 용량은 현장 실사 후 변동 가능성 있음.
        </div>
      </div>
    </Page>
  );
}

// ── 03. System Layout ────────────────────────────────────────────────────────

function SystemLayoutPage({ data }: { data: ProposalData }) {
  const selectedPresetLabel = data.moduleMaker || `${data.moduleWattage}W 모듈`;

  return (
    <Page>
      <SectionTitle num="02" title="시스템 배치" sub="Solar Module Site Plan" />
      <div className="flex gap-6">
        {/* Map */}
        <div className="flex-1 min-w-0">
          {data.mapImageDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={data.mapImageDataUrl} alt="배치도" className="w-full rounded-lg border border-slate-200 object-contain"
              style={{ maxHeight: "420px" }} />
          ) : (
            <div className="w-full h-64 bg-slate-100 rounded-lg flex items-center justify-center text-slate-400 text-sm">
              배치도 이미지
            </div>
          )}
          {/* Zone legend */}
          {data.zones.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {data.zones.map((z, i) => (
                <div key={i} className="flex items-center gap-1.5 text-xs text-slate-600">
                  <span className="inline-block w-3 h-3 rounded-sm flex-shrink-0" style={{ background: z.color }} />
                  <span className="font-medium">{z.label}</span>
                  <span className="text-slate-400">{z.moduleCount}장 / {fmtKw(z.capacityKw)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Spec table */}
        <div className="w-64 flex-shrink-0">
          <div className="bg-navy text-white text-xs font-bold px-3 py-2 rounded-t-lg">설계 사양 / Design Spec</div>
          <table className="w-full text-sm border-collapse">
            <tbody>
              {[
                ["총 발전용량", fmtKw(data.totalCapacityKw)],
                ["사용 모듈", selectedPresetLabel],
                ["모듈 규격", `${data.moduleWidth.toLocaleString("ko")}×${data.moduleHeight.toLocaleString("ko")} mm`],
                ["모듈 총 수량", `${data.totalModules.toLocaleString("ko")} 장`],
                ...(data.modulesPerString > 0 ? [
                  ["모듈 구성", `${data.modulesPerString}직렬 × ${data.totalStrings}병렬`],
                ] : []),
                ["계통 연계", data.totalCapacityKw >= 1000 ? "22.9kV 특고압" : "380V 저압"],
                ["일조 시간", `${data.peakSunHours} h/일 (${sunHoursSourceLabel(data)})`],
                ["시스템 효율", `${Math.round(data.systemEfficiency * 100)} %`],
              ].map(([k, v], i) => (
                <tr key={i} className={i % 2 === 0 ? "bg-slate-50" : "bg-white"}>
                  <td className="py-2 px-3 text-xs text-slate-500 font-medium border border-slate-200">{k}</td>
                  <td className="py-2 px-3 text-xs text-slate-800 font-semibold border border-slate-200">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Per-zone table */}
          {data.zones.length > 1 && (
            <div className="mt-4">
              <div className="bg-slate-600 text-white text-xs font-bold px-3 py-2 rounded-t">구역별 현황</div>
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100">
                    <th className="py-1.5 px-2 border border-slate-200 text-left font-semibold text-slate-600">구역</th>
                    <th className="py-1.5 px-2 border border-slate-200 text-right font-semibold text-slate-600">모듈</th>
                    <th className="py-1.5 px-2 border border-slate-200 text-right font-semibold text-slate-600">용량</th>
                  </tr>
                </thead>
                <tbody>
                  {data.zones.map((z, i) => (
                    <tr key={i} className={i % 2 === 0 ? "bg-white" : "bg-slate-50"}>
                      <td className="py-1.5 px-2 border border-slate-200">
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2.5 h-2.5 rounded-sm flex-shrink-0" style={{ background: z.color, display: "inline-block" }} />
                          {z.label}
                        </span>
                      </td>
                      <td className="py-1.5 px-2 border border-slate-200 text-right">{z.moduleCount.toLocaleString("ko")}</td>
                      <td className="py-1.5 px-2 border border-slate-200 text-right font-semibold">{fmtKw(z.capacityKw)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* 설계 기준 및 주의사항 */}
      <div className="mt-4 p-4 bg-slate-50 border border-slate-200 rounded-xl">
        <p className="text-xs font-bold text-navy mb-3">설계 기준 및 주의사항</p>
        <div className="grid grid-cols-3 gap-4 text-xs text-slate-600">
          <div>
            <p className="font-semibold text-slate-700 mb-1.5">발전 조건</p>
            <ul className="space-y-1">
              <li>· 일평균 일조시간 {data.peakSunHours}h 기준 ({sunHoursSourceLabel(data)})</li>
              <li>· 기상 조건에 따라 실제 발전량 변동 가능</li>
              <li>· 발전량 분석은 연간 0.6% 출력 저하 반영</li>
            </ul>
          </div>
          <div>
            <p className="font-semibold text-slate-700 mb-1.5">설치 조건</p>
            <ul className="space-y-1">
              <li>· 태양광 구조(기존 건축물 등) 구조 안정성 검토 진행</li>
              <li>· 방수층 보호 및 관통부 실링 처리</li>
              <li>· 예상 설치 용량은 현장 실사 후 변동 가능</li>
              <li>· 부식에 강한 구조물 사용 (POSMAC 등)</li>
            </ul>
          </div>
          <div>
            <p className="font-semibold text-slate-700 mb-1.5">관계 법령 및 안전</p>
            <ul className="space-y-1">
              <li>· 전기사업법 및 전기안전관리법 준수</li>
              <li>· 신재생에너지 설비 KS 규격 적용</li>
              <li>· 사용전 안전검사 필수 이행</li>
              <li>· 기자재 KC 인증 제품 사용</li>
            </ul>
          </div>
        </div>
      </div>
    </Page>
  );
}

// ── 04. Revenue Analysis ─────────────────────────────────────────────────────

function RevenueBar({ year, cumWan, targetWan, breakevenYr }: { year: number; cumWan: number; targetWan: number; breakevenYr: number }) {
  const pct = Math.min((cumWan / targetWan) * 100, 100);
  const isBreakeven = year === breakevenYr;
  return (
    <div className="flex items-center gap-2 mb-1">
      <span className="text-xs text-slate-500 w-8 flex-shrink-0 text-right">{year}년</span>
      <div className="flex-1 bg-slate-100 rounded h-4 relative overflow-hidden">
        <div
          className={`h-full rounded transition-all ${isBreakeven ? "bg-emerald-500" : cumWan >= targetWan ? "bg-blue-500" : "bg-blue-300"}`}
          style={{ width: `${pct}%` }}
        />
        {isBreakeven && (
          <span className="absolute inset-y-0 right-1 flex items-center text-xs font-bold text-white">회수</span>
        )}
      </div>
      <span className={`text-xs w-24 flex-shrink-0 text-right font-semibold ${isBreakeven ? "text-emerald-600" : "text-slate-600"}`}>
        {fmtWan(cumWan)}
      </span>
    </div>
  );
}

const DEGRADATION = 0.006; // 0.6% per year

function degradedYearlyKwh(baseKwh: number, year: number) {
  return baseKwh * Math.pow(1 - DEGRADATION, year - 1);
}
function degradedYearlyWan(baseWan: number, year: number) {
  return baseWan * Math.pow(1 - DEGRADATION, year - 1);
}
function degradedCumWan(baseWan: number, years: number) {
  // geometric series sum
  return baseWan * (1 - Math.pow(1 - DEGRADATION, years)) / DEGRADATION;
}
function degradedCumKwh(baseKwh: number, years: number) {
  return baseKwh * (1 - Math.pow(1 - DEGRADATION, years)) / DEGRADATION;
}
function degradedBreakeven(baseWan: number, cost: number) {
  if (baseWan <= 0) return 0;
  for (let yr = 1; yr <= 30; yr++) {
    if (degradedCumWan(baseWan, yr) >= cost) return yr;
  }
  return 30;
}

function RevenuePage({ data }: { data: ProposalData }) {
  const annualWan = calcAnnualRevenueWan(data);
  const annualKwh = calcAnnualGenerationKwh(data);
  const cost = calcConstructionCostWan(data);
  const blended = calcBlendedRate(data);
  const breakevenYr = degradedBreakeven(annualWan, cost);
  const totalWan20 = degradedCumWan(annualWan, 20);
  const roi20 = cost > 0 ? Math.round((totalWan20 / cost) * 100) : 0;

  const rows = [1, 2, 3, 5, 7, 10, 15, 20];
  // 표시 행 중 공사금액을 처음 초과하는 연차 (breakevenYr가 표시 행에 없을 수 있음)
  const breakevenDisplayYr = rows.find(yr => degradedCumWan(annualWan, yr) >= cost) ?? 0;

  return (
    <Page>
      <SectionTitle num="03" title="수익 분석" sub="Revenue Analysis · 연간 0.6% 발전량 감소 반영" />

      {/* Summary row */}
      <div className="grid grid-cols-4 gap-3 mb-6">
        {[
          { k: "SMP+REC 적용 단가", v: `${blended.toFixed(1)}원/kWh`, sub: `SMP ${data.smpRate} + REC ${data.recRate}×${data.recWeight}` },
          { k: "1년차 예상 발전량", v: fmtKwh(annualKwh), sub: `${data.peakSunHours}h × 365일 · ${sunHoursSourceLabel(data)}` },
          { k: "1년차 예상 수익", v: fmtWan(annualWan), sub: "순수익 (세전)" },
          { k: "예상 공사금액", v: fmtWan(cost), sub: "VAT 별도" },
        ].map(({ k, v, sub }) => (
          <div key={k} className="bg-slate-50 border border-slate-200 rounded-lg p-3">
            <p className="text-xs text-slate-400">{k}</p>
            <p className="text-lg font-black text-navy mt-0.5">{v}</p>
            <p className="text-xs text-slate-400 mt-0.5">{sub}</p>
          </div>
        ))}
      </div>

      <div className="flex gap-6">
        {/* Table */}
        <div className="flex-1">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-navy text-white">
                <th className="py-2 px-3 text-left font-semibold text-xs">연차</th>
                <th className="py-2 px-3 text-right font-semibold text-xs">연간 발전량</th>
                <th className="py-2 px-3 text-right font-semibold text-xs">연간 수익</th>
                <th className="py-2 px-3 text-right font-semibold text-xs">누적 수익</th>
                <th className="py-2 px-3 text-right font-semibold text-xs">비고</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((yr, i) => {
                const yrKwh = degradedYearlyKwh(annualKwh, yr);
                const yrWan = degradedYearlyWan(annualWan, yr);
                const cumWan = degradedCumWan(annualWan, yr);
                const isBreakeven = yr === breakevenYr;
                const recovered = cumWan >= cost;
                return (
                  <tr key={yr} className={
                    isBreakeven
                      ? "bg-emerald-50 border-l-4 border-l-emerald-500"
                      : i % 2 === 0 ? "bg-white" : "bg-slate-50"
                  }>
                    <td className="py-2 px-3 font-semibold border border-slate-200 text-navy">{yr}년</td>
                    <td className="py-2 px-3 text-right border border-slate-200 text-slate-600">{fmtKwh(yrKwh)}</td>
                    <td className="py-2 px-3 text-right border border-slate-200 text-slate-700 font-medium">{fmtWan(Math.round(yrWan))}</td>
                    <td className={`py-2 px-3 text-right border border-slate-200 font-bold ${isBreakeven ? "text-emerald-600" : recovered ? "text-blue-600" : "text-slate-700"}`}>
                      {fmtWan(Math.round(cumWan))}
                    </td>
                    <td className="py-2 px-3 text-right border border-slate-200 text-xs">
                      {isBreakeven && <span className="bg-emerald-500 text-white px-2 py-0.5 rounded-full font-bold">손익분기</span>}
                      {!isBreakeven && yr === 20 && <span className="text-blue-500 font-semibold">최종</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Bar chart */}
        <div className="w-64 flex-shrink-0">
          <p className="text-xs font-semibold text-slate-500 mb-3">누적 수익 vs 공사금액</p>
          {rows.map(yr => (
            <RevenueBar key={yr} year={yr} cumWan={Math.round(degradedCumWan(annualWan, yr))} targetWan={cost} breakevenYr={breakevenDisplayYr} />
          ))}
          <div className="mt-3 pt-3 border-t border-slate-200 flex items-center gap-2">
            <div className="w-3 h-3 rounded bg-slate-200 border border-slate-300" />
            <span className="text-xs text-slate-500">공사금액 기준선 ({fmtWan(cost)})</span>
          </div>
          <div className="flex items-center gap-2 mt-1">
            <div className="w-3 h-3 rounded bg-emerald-500" />
            <span className="text-xs text-slate-500">예상 손익 분기점</span>
          </div>
          <div className="mt-4 p-3 bg-navy rounded-lg text-white text-center">
            <p className="text-xs text-blue-200">20년 예상 누적 수익</p>
            <p className="text-xl font-black mt-1">{fmtWan(Math.round(totalWan20))}</p>
            <p className="text-xs text-blue-200 mt-1">20년 예상 투자수익률 {roi20}%</p>
          </div>
        </div>
      </div>

      <p className="text-xs text-slate-400 mt-3">
        ※ 발전량 및 수익은 매년 0.6% 감소 반영(모듈 출력 저하). 전력거래소 현물시세 기준이며 SMP·REC 변동 시 실제 수익은 달라질 수 있습니다.
        구조물 보강·한전 인입·부가세 별도. 제품보증: 모듈·인버터 (제조사 보증기간 적용) / 구조·전기 3년
      </p>
    </Page>
  );
}

// ── 04. Financing & Cash Flow (대출 적용 시) ─────────────────────────────────

function FinancePage({ data }: { data: ProposalData }) {
  const plan = calcLoanPlan(data)!;
  const annualWan = calcAnnualRevenueWan(data);
  const cost = calcConstructionCostWan(data);
  // 인쇄 한 장에 들어가도록 최대 25년까지 표시 (대출 기간이 더 길면 안내)
  const horizon = Math.min(25, Math.max(20, plan.years.length));
  const rows = Array.from({ length: horizon }, (_, i) => {
    const y = i + 1;
    const rev = degradedYearlyWan(annualWan, y);
    const ly = plan.years[i];
    const principal = ly?.principal ?? 0;
    const interest = ly?.interest ?? 0;
    return { y, rev, principal, interest, debt: principal + interest, net: rev - principal - interest, balance: ly?.balance ?? 0 };
  });
  let cum = 0;
  const withCum = rows.map(r => ({ ...r, cum: (cum += r.net) }));
  const payback = plan.equity > 0 ? withCum.find(r => r.cum >= plan.equity)?.y ?? 0 : 0;
  const net20 = withCum.slice(0, 20).reduce((a, r) => a + r.net, 0);
  const roe = plan.equity > 0 ? Math.round(((net20 - plan.equity) / plan.equity) * 100) : 0;
  const minDscr = Math.min(...withCum.filter(r => r.debt > 0).map(r => r.rev / r.debt));
  const w = (n: number) => fmtWan(Math.round(n));

  return (
    <Page>
      <SectionTitle num="04" title="금융 조건 및 현금흐름" sub={`Financing & Cash Flow · ${LOAN_METHOD_LABEL[data.loanMethod ?? "equalPayment"]}`} />

      <div className="grid grid-cols-6 gap-2.5 mb-4">
        {[
          { k: "총 사업비", v: w(cost), sub: "VAT 별도" },
          { k: "대출금", v: w(plan.amount), sub: `사업비의 ${data.loanRatio}%` },
          { k: "자기자본", v: w(plan.equity), sub: `사업비의 ${100 - (data.loanRatio ?? 0)}%` },
          { k: "대출 조건", v: `연 ${data.loanRate}%`, sub: `거치 ${data.loanGraceYears}년 · 상환 ${data.loanYears}년` },
          { k: `첫 상환 연도(${plan.firstRepayYear}년차) 상환액`, v: w(plan.firstRepayAmount), sub: `총 이자 ${w(plan.totalInterest)}` },
          { k: "자기자본 회수", v: payback ? `${payback}년차` : "20년 내 미회수", sub: `20년 자기자본 수익률 ${roe}%` },
        ].map(({ k, v, sub }) => (
          <div key={k} className="bg-slate-50 border border-slate-200 rounded-lg p-2.5">
            <p className="text-[10.5px] text-slate-400 leading-tight">{k}</p>
            <p className="text-[15px] font-black text-navy mt-0.5">{v}</p>
            <p className="text-[10.5px] text-slate-400 mt-0.5">{sub}</p>
          </div>
        ))}
      </div>

      <table className="w-full text-[11px] border-collapse tabular-nums">
        <thead>
          <tr className="bg-navy text-white">
            {["연차", "발전 수익", "원금 상환", "이자", "상환 합계", "순현금흐름", "누적 순현금", "대출 잔액"].map((h, i) => (
              <th key={h} className={`py-1.5 px-2 font-semibold ${i ? "text-right" : "text-left"}`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {withCum.slice(0, horizon).map((r, i) => {
            const isPayback = r.y === payback;
            return (
              <tr key={r.y} className={isPayback ? "bg-emerald-50" : i % 2 ? "bg-slate-50" : "bg-white"}>
                <td className="py-[3px] px-2 border border-slate-200 font-semibold text-navy">
                  {r.y}년{r.y <= (data.loanGraceYears ?? 0) && <span className="ml-1 text-[9.5px] text-slate-400 font-normal">거치</span>}
                </td>
                <td className="py-[3px] px-2 border border-slate-200 text-right">{w(r.rev)}</td>
                <td className="py-[3px] px-2 border border-slate-200 text-right text-slate-600">{r.principal ? w(r.principal) : "-"}</td>
                <td className="py-[3px] px-2 border border-slate-200 text-right text-slate-600">{r.interest ? w(r.interest) : "-"}</td>
                <td className="py-[3px] px-2 border border-slate-200 text-right font-medium">{r.debt ? w(r.debt) : "-"}</td>
                <td className={`py-[3px] px-2 border border-slate-200 text-right font-semibold ${r.net < 0 ? "text-rose-600" : "text-slate-800"}`}>{w(r.net)}</td>
                <td className={`py-[3px] px-2 border border-slate-200 text-right font-bold ${isPayback ? "text-emerald-600" : r.cum >= plan.equity ? "text-blue-600" : "text-slate-700"}`}>
                  {w(r.cum)}
                  {isPayback && <span className="ml-1 bg-emerald-500 text-white px-1.5 rounded-full text-[9.5px]">회수</span>}
                </td>
                <td className="py-[3px] px-2 border border-slate-200 text-right text-slate-500">{r.balance > 0.5 ? w(r.balance) : "-"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <p className="text-[10.5px] text-slate-400 mt-2 leading-relaxed">
        ※ 순현금흐름 = 발전 수익(연 0.6% 감소 반영) − 대출 원리금. 운영·유지비, 보험료, 법인세·부가세는 포함하지 않은 세전 기준입니다.
        {Number.isFinite(minDscr) && ` 상환 기간 최저 원리금 상환 여력(수익 ÷ 원리금) ${minDscr.toFixed(2)}배.`} 금리·대출 조건은 금융기관 심사에 따라 달라질 수 있습니다.
        {plan.years.length > horizon && ` 표는 ${horizon}년까지 표시(대출 기간 ${plan.years.length}년).`}
      </p>
    </Page>
  );
}

// ── 05. Business Overview (SMP/REC) ─────────────────────────────────────────

function BusinessOverviewPage({ data, num }: { data: ProposalData; num: string }) {
  return (
    <Page>
      <SectionTitle num={num} title="태양광 수익구조" sub="SMP & REC Revenue Structure" />

      <div className="grid grid-cols-2 gap-6 mb-6">
        <div className="border border-slate-200 rounded-xl p-5">
          <h3 className="font-bold text-navy text-base mb-3">SMP (계통한계가격)</h3>
          <p className="text-sm text-slate-600 leading-relaxed">
            한국전력공사에서 발전사업자에게 지급하는 전력 단가입니다.
            발전량(kWh)에 SMP 단가를 곱하여 월 매출을 산출하며,
            실시간 전력시장의 수요·공급에 따라 변동됩니다.
          </p>
          <div className="mt-4 bg-blue-50 rounded-lg p-3">
            <p className="text-xs text-slate-500">적용 SMP 단가</p>
            <p className="text-2xl font-black text-blue-600">{data.smpRate}원<span className="text-sm font-normal text-slate-400">/kWh</span></p>
            <p className="text-xs text-slate-400 mt-1">SMP + REC({data.recRate}원 × {data.recWeight}) = {calcBlendedRate(data).toFixed(1)}원/kWh</p>
          </div>
        </div>
        <div className="border border-slate-200 rounded-xl p-5">
          <h3 className="font-bold text-navy text-base mb-3">REC (신재생에너지 공급인증서)</h3>
          <p className="text-sm text-slate-600 leading-relaxed">
            신재생에너지 발전량에 가중치를 곱한 값으로 에너지관리공단이 발급합니다.
            18개 공급의무자가 의무공급량을 신재생에너지 공급인증서 구매로 충당합니다.
          </p>
          <div className="mt-4 bg-slate-50 rounded-lg p-3">
            <p className="text-xs text-slate-500">적용 REC 단가</p>
            <p className="text-2xl font-black text-navy mt-1">{data.recRate}원<span className="text-sm font-normal text-slate-400">/kWh</span></p>
            <p className="text-xs text-slate-400 mt-1">가중치 {data.recWeight} 적용 · SMP + REC = {calcBlendedRate(data).toFixed(1)}원/kWh</p>
          </div>
        </div>
      </div>

      <div className="border border-slate-200 rounded-xl p-5">
        <h3 className="font-bold text-navy text-base mb-4">사업 진행 절차</h3>
        <div className="flex gap-4">
          {[
            { step: "1단계", title: "사업 검토", items: ["사업 신청", "사업 검토 (금융)", "현장 검증 (공사)"] },
            { step: "2단계", title: "사업 준비", items: ["발전사업허가신청", "구조검토·전기설계", "개발행위신청, PPA접수", "자재발주 및 준비"] },
            { step: "3단계", title: "공사·검사", items: ["착공신고", "구조물·전기공사", "사용전안전검사", "준공검사"] },
            { step: "4단계", title: "사업 완료", items: ["한전 PPA 계약", "상업운전개시", "에너지관리공단 등록", "사업개시신고"] },
          ].map(({ step, title, items }, i) => (
            <div key={i} className={`flex-1 rounded-lg p-4 ${i === 1 ? "bg-navy text-white" : "bg-slate-50"}`}>
              <p className={`text-xs font-bold mb-1 ${i === 1 ? "text-blue-200" : "text-slate-400"}`}>{step}</p>
              <p className={`font-bold text-sm mb-3 ${i === 1 ? "text-white" : "text-navy"}`}>{title}</p>
              <ul className={`text-xs space-y-1 ${i === 1 ? "text-blue-100" : "text-slate-500"}`}>
                {items.map((item, j) => <li key={j}>· {item}</li>)}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </Page>
  );
}

// ── 06. Construction Overview ────────────────────────────────────────────────

function ConstructionPage({ data, num }: { data: ProposalData; num: string }) {
  const inverterStr = (() => {
    const kw = data.totalCapacityKw;
    if (kw <= 0) return "-";
    let best: { n125: number; n60: number; n50: number } | null = null;
    let bestScore = Infinity;
    for (let n125 = 0; n125 <= Math.ceil(kw / 125) + 2; n125++) {
      const rem1 = kw - n125 * 125;
      for (let n60 = 0; n60 <= Math.ceil(Math.max(0, rem1) / 60) + 2; n60++) {
        const rem2 = rem1 - n60 * 60;
        const n50 = rem2 > 0 ? Math.ceil(rem2 / 50) : 0;
        const total = n125 * 125 + n60 * 60 + n50 * 50;
        if (total < kw) continue;
        const score = (total - kw) * 3 + n60 * 30 + n50 * 20 - n125 * 50;
        if (score < bestScore) { bestScore = score; best = { n125, n60, n50 }; }
      }
    }
    if (!best) return "-";
    const parts = [];
    if (best.n125 > 0) parts.push(`125kW × ${best.n125}대`);
    if (best.n60 > 0) parts.push(`60kW × ${best.n60}대`);
    if (best.n50 > 0) parts.push(`50kW × ${best.n50}대`);
    return parts.join(" / ") || "-";
  })();

  return (
    <Page>
      <SectionTitle num={num} title="공사 개요" sub="Construction Overview" />

      <div className="grid grid-cols-2 gap-4 mb-3">
        {/* 공사 기본사항 */}
        <div>
          <div className="bg-navy text-white rounded-t-lg px-4 py-2 font-bold text-sm">공사 기본사항</div>
          <table className="w-full text-sm border-collapse">
            <tbody>
              {[
                ["사업 구분", "태양광 발전사업 (신재생에너지)"],
                ["공사명", data.projectName || "태양광발전소"],
                ["설치 위치", data.location || "-"],
                ["사업자명", data.clientName || "-"],
                ["시설 규모", `${SITE_TYPE_LABEL[data.siteType ?? "roof"].scale} / ${fmtKw(data.totalCapacityKw)}`],
                ["계통 연계", data.totalCapacityKw >= 1000 ? "22.9kV 특고압 연계" : "380V 저압 연계"],
                ["예상 공사금액", fmtWan(calcConstructionCostWan(data)) + " (VAT 별도)"],
              ].map(([k, v], i) => (
                <tr key={i} className={i % 2 === 0 ? "bg-slate-50" : "bg-white"}>
                  <td className="py-2 px-3 text-xs text-slate-500 font-semibold border border-slate-200 w-32 align-top">{k}</td>
                  <td className="py-2 px-3 text-sm text-slate-800 border border-slate-200">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* 주요 설비 사양 */}
        <div>
          <div className="bg-slate-600 text-white rounded-t-lg px-4 py-2 font-bold text-sm">주요 설비 사양</div>
          <table className="w-full text-sm border-collapse">
            <tbody>
              {[
                ["태양광 모듈", data.moduleMaker || `${data.moduleWattage}W`],
                ["모듈 총 수량", `${data.totalModules.toLocaleString("ko")} 장`],
                ["인버터 구성", inverterStr],
                ["모듈 구성 (직·병렬)", data.modulesPerString > 0 ? `${data.modulesPerString}직렬 × ${data.totalStrings}병렬` : "-"],
                ["구조물", "POSMAC 3.0 / 용융아연도금 / 알루미늄 합금"],
                ["전기 공사", "DC 배선, 접속함, 분전반, 계통연계반"],
                ["모니터링", "웹·앱 실시간 발전량 모니터링 시스템"],
              ].map(([k, v], i) => (
                <tr key={i} className={i % 2 === 0 ? "bg-slate-50" : "bg-white"}>
                  <td className="py-2 px-3 text-xs text-slate-500 font-semibold border border-slate-200 w-36 align-top">{k}</td>
                  <td className="py-2 px-3 text-sm text-slate-800 border border-slate-200">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 공사 범위 */}
      <div className="mb-3">
        <div className="bg-slate-700 text-white rounded-t-lg px-4 py-2 font-bold text-sm">공사 범위 및 주요 공정</div>
        <div className="border border-slate-200 rounded-b-lg p-3">
          <div className="grid grid-cols-3 gap-3">
            {[
              { title: "구조물 공사", items: SITE_TYPE_LABEL[data.siteType ?? "roof"].structure },
              { title: "전기 공사", items: ["모듈 직·병렬 배선 (DC)", "접속함·인버터 설치", "AC 배선·분전반 공사", "계통연계 및 한전 협의"] },
              { title: "인허가 및 준공", items: ["발전사업허가 취득", "사용전 안전검사", "준공검사 및 에너지관리공단 등록", "PPA 계약 및 상업운전"] },
            ].map(({ title, items }, i) => (
              <div key={i} className="bg-slate-50 rounded-lg p-2">
                <p className="text-xs font-bold text-navy mb-1.5">{title}</p>
                <ul className="text-xs text-slate-600 space-y-0.5">
                  {items.map((item, j) => <li key={j}>· {item}</li>)}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 예상 착공 일정 */}
      <div>
        <div className="bg-slate-600 text-white rounded-t-lg px-4 py-2 font-bold text-sm">예상 추진 일정 (계약 후 기준)</div>
        <div className="border border-slate-200 rounded-b-lg overflow-hidden">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-100">
                <th className="py-2 px-3 border border-slate-200 text-left text-slate-600 font-semibold w-20">단계</th>
                <th className="py-2 px-3 border border-slate-200 text-left text-slate-600 font-semibold">주요 업무</th>
                <th className="py-2 px-3 border border-slate-200 text-left text-slate-600 font-semibold w-32">세부 내용</th>
                <th className="py-2 px-3 border border-slate-200 text-center text-slate-600 font-semibold w-28">소요 기간</th>
              </tr>
            </thead>
            <tbody>
              {[
                { phase: "1단계", label: "사업 검토·계약", detail: "현장조사, 구조검토, 계약 체결", range: "계약 후 1개월", accent: false },
                { phase: "2단계", label: "인허가 준비", detail: "발전사업허가, 개발행위 신청, PPA 접수", range: "1~3개월", accent: false },
                { phase: "3단계", label: "설계·자재 발주", detail: "구조설계, 전기설계, 자재 발주·반입", range: "3~5개월", accent: false },
                { phase: "4단계", label: "착공·시공", detail: "구조물 시공, 모듈 설치, 전기 공사", range: "5~7개월", accent: true },
                { phase: "5단계", label: "준공·상업운전", detail: "사용전검사, 준공, PPA 체결, 에너지관리공단 등록", range: "7~8개월", accent: false },
              ].map(({ phase, label, detail, range, accent }, i) => (
                <tr key={i} className={accent ? "bg-navy text-white" : i % 2 === 0 ? "bg-white" : "bg-slate-50"}>
                  <td className={`py-2 px-3 border border-slate-200 font-bold ${accent ? "text-blue-200 border-slate-600" : "text-navy"}`}>{phase}</td>
                  <td className={`py-2 px-3 border border-slate-200 font-semibold ${accent ? "text-white border-slate-600" : "text-slate-700"}`}>{label}</td>
                  <td className={`py-2 px-3 border border-slate-200 ${accent ? "text-blue-100 border-slate-600" : "text-slate-500"}`}>{detail}</td>
                  <td className={`py-2 px-3 border border-slate-200 text-center font-semibold ${accent ? "text-yellow-300 border-slate-600" : "text-slate-600"}`}>{range}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Page>
  );
}

// ── 07. Company Info ──────────────────────────────────────────────────────────

function CompanyInfoPage({ data, num }: { data: ProposalData; num: string }) {
  return (
    <Page>
      <SectionTitle num={num} title="시공사 정보" sub="Company Profile" />

      <div className="grid grid-cols-2 gap-6">
        {/* 회사 기본정보 */}
        <div>
          <div className="bg-navy text-white rounded-t-lg px-4 py-2.5 font-bold text-sm">회사 기본정보</div>
          <table className="w-full text-sm border-collapse">
            <tbody>
              {[
                ["상호", data.companyName],
                ["주소", data.companyAddress],
                ["대표전화", data.companyTel],
                ["팩스", data.companyFax],
                ["이메일", data.companyEmail],
                ["홈페이지", data.companyWeb],
                ["면허번호", data.companyLicense],
              ].map(([k, v], i) => (
                <tr key={i} className={i % 2 === 0 ? "bg-slate-50" : "bg-white"}>
                  <td className="py-2.5 px-3 text-xs text-slate-500 font-semibold border border-slate-200 w-28">{k}</td>
                  <td className="py-2.5 px-3 text-sm text-slate-700 border border-slate-200">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* 보유 면허 및 보증 */}
        <div className="space-y-4">
          <div>
            <div className="bg-slate-600 text-white rounded-t-lg px-4 py-2.5 font-bold text-sm">보유 면허 및 인증</div>
            <table className="w-full text-sm border-collapse">
              <tbody>
                {[
                  ["전기공사업", "전기공사업 면허 보유"],
                  ["신재생에너지", "태양광발전 시공 전문업체"],
                  ["품질보증", "모듈·인버터 (제조사 보증기간 적용) / 구조·전기 3년"],
                ].map(([k, v], i) => (
                  <tr key={i} className={i % 2 === 0 ? "bg-slate-50" : "bg-white"}>
                    <td className="py-2 px-3 text-xs text-slate-500 font-semibold border border-slate-200 w-28">{k}</td>
                    <td className="py-2 px-3 text-sm text-slate-700 border border-slate-200">{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg">
            <p className="text-xs font-bold text-navy mb-2">시공 역량 및 강점</p>
            <ul className="text-xs text-slate-600 space-y-1.5">
              <li>· 자체 설계·시공 일괄 수행으로 공기 단축 및 비용 절감</li>
              <li>· 구조물 제작부터 전기공사·준공검사·에너지관리공단 등록까지 원스톱 처리</li>
              <li>· 발전사업허가·개발행위 등 인허가 업무 직접 대행</li>
              <li>· LS ELECTRIC, KT 협력업체 및<br />&nbsp;&nbsp;&nbsp;볼보그룹코리아, 에이스침대, 한독약품 등 대기업 공사 다수 시공</li>
            </ul>
          </div>
        </div>
      </div>

      <div className="mt-6 p-4 bg-navy text-white rounded-xl text-center">
        <p className="text-sm font-bold mb-1">{data.companyName}</p>
        <p className="text-xs text-blue-200">{data.companyAddress}</p>
        <p className="text-xs text-blue-200 mt-1">TEL: {data.companyTel} · FAX: {data.companyFax} · {data.companyWeb}</p>
      </div>
    </Page>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function ProposalPage() {
  const [data, setData] = useState<ProposalData | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    // 저장된 초안을 읽고, 없으면 여는 쪽 탭이 저장할 때까지 잠시(3초) 기다린다
    const first = setTimeout(() => {
      const initial = loadProposalData();
      if (initial) setData(initial);
    }, 0);
    const wait = setTimeout(() => {
      const saved = loadProposalData();
      if (saved) setData(prev => prev ?? saved);
      else setNotFound(true);
    }, 3000);

    // 여는 쪽 탭에서 배치도 이미지 등을 나중에 갱신하면 반영
    const onStorage = (e: StorageEvent) => {
      if (e.key === PROPOSAL_LS_KEY && e.newValue) {
        try {
          setData(JSON.parse(e.newValue));
          setNotFound(false);
        } catch {}
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      clearTimeout(first);
      clearTimeout(wait);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const handleChange = useCallback((updated: ProposalData) => {
    setData(updated);
    saveProposalData(updated);
  }, []);

  if (notFound) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100">
        <div className="text-center">
          <p className="text-slate-500 mb-2 font-semibold">제안서 데이터가 없습니다.</p>
          <p className="text-sm text-slate-400 mb-6">아래 중 하나를 선택해주세요.</p>
          <div className="flex flex-col gap-3 items-center">
            <Link href="/proposal/new" className="px-6 py-2.5 bg-blue-600 text-white rounded-lg font-semibold hover:bg-blue-700 text-sm">
              직접 입력해서 제안서 만들기
            </Link>
            <Link href="/panel-layout" className="px-6 py-2.5 bg-slate-600 text-white rounded-lg font-semibold hover:bg-slate-700 text-sm">
              모듈 배치 후 자동 생성
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100">
        <div className="text-center">
          <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-slate-500 text-sm">데이터 불러오는 중...</p>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* ── Toolbar (screen only) ── */}
      <div className="no-print fixed top-0 left-0 right-0 z-50 h-12 bg-slate-900 flex items-center px-4 gap-3 shadow-lg">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/company-logo.png" alt="TNE" className="h-6 w-auto object-contain bg-white rounded px-1.5" />
        <span className="text-white text-sm font-semibold flex-1">사업제안서</span>
        <Link
          href={data.siteType === "land" ? "/site-review" : "/panel-layout"}
          className="text-xs text-slate-300 hover:text-white px-3 py-1.5 rounded hover:bg-slate-700"
        >
          {data.siteType === "land" ? "← 부지 검토로" : "← 배치도로"}
        </Link>
        <button
          onClick={() => setEditMode(v => !v)}
          className={`text-xs px-3 py-1.5 rounded font-medium transition-colors ${editMode ? "bg-blue-500 text-white" : "bg-slate-700 text-slate-200 hover:bg-slate-600"}`}
        >
          {editMode ? "✓ 편집 중" : "✏️ 편집"}
        </button>
        <button
          onClick={() => window.print()}
          className="text-xs px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded font-semibold"
        >
          PDF 인쇄
        </button>
      </div>

      {/* Edit sidebar */}
      {editMode && <EditSidebar data={data} onChange={handleChange} />}

      {/* Proposal content */}
      <div className={`proposal-wrap pt-12 ${editMode ? "mr-72" : ""}`}>
        <CoverPage data={data} />
        <ExecutiveSummaryPage data={data} />
        <SystemLayoutPage data={data} />
        <RevenuePage data={data} />
        {calcLoanPlan(data) && <FinancePage data={data} />}
        <BusinessOverviewPage data={data} num={calcLoanPlan(data) ? "05" : "04"} />
        <ConstructionPage data={data} num={calcLoanPlan(data) ? "06" : "05"} />
        <CompanyInfoPage data={data} num={calcLoanPlan(data) ? "07" : "06"} />
      </div>

      <style>{`
        :root { --navy: #1c2f4f; }
        .bg-navy { background-color: var(--navy); }
        .text-navy { color: var(--navy); }
        .border-l-navy { border-left-color: var(--navy); }

        .proposal-page {
          width: 100%;
          max-width: 1100px;
          margin: 0 auto 0;
          padding: 40px 48px;
          background: white;
          min-height: 700px;
          box-shadow: 0 2px 16px rgba(0,0,0,0.08);
          position: relative;
        }
        .proposal-page + .proposal-page {
          border-top: 8px solid #f1f5f9;
        }
        .cover-page {
          min-height: 620px;
          padding: 0;
          overflow: hidden;
          border-radius: 0;
        }
        .proposal-wrap {
          background: #f1f5f9;
          padding-bottom: 40px;
        }
        .page-logo-footer {
          position: absolute;
          bottom: 10px;
          right: 14px;
          opacity: 0.65;
          pointer-events: none;
        }
        .cover-page .page-logo-footer {
          display: none;
        }

        @media print {
          @page { size: A4 landscape; margin: 8mm; }
          * {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            color-adjust: exact !important;
          }
          .no-print { display: none !important; }
          .proposal-wrap { background: white; padding: 0; margin: 0; }
          .proposal-page {
            max-width: none;
            width: 100%;
            /* A4 landscape 210mm - 상하 8mm margin×2 = 194mm 정확히 채움 */
            height: 194mm;
            box-sizing: border-box;
            overflow: hidden;
            padding: 7mm 11mm;
            box-shadow: none;
            page-break-after: always;
            break-after: page;
            display: flex;
            flex-direction: column;
          }
          /* 커버는 수평 flex 유지 + 패딩 없음 */
          .cover-page {
            flex-direction: row !important;
            padding: 0 !important;
          }
          /* 테이블 셀 패딩 압축 */
          .proposal-page table td,
          .proposal-page table th {
            padding-top: 3px !important;
            padding-bottom: 3px !important;
          }
          .proposal-page + .proposal-page { border-top: none; }
          body { margin: 0; }
        }
      `}</style>
    </>
  );
}
