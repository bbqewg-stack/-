"use client";

import { useEffect, useState } from "react";
import { FACTORY_PROPOSAL_DEFAULTS, LOAN_METHOD_LABEL, type LoanMethod, type ProposalDefaults } from "@/lib/proposalData";

type Form = Record<keyof ProposalDefaults, string>;

const toForm = (d: ProposalDefaults): Form =>
  Object.fromEntries(
    Object.entries(d).map(([k, v]) => [k, k === "systemEfficiency" ? String(Math.round((v as number) * 1000) / 10) : String(v)]),
  ) as Form;

const fromForm = (f: Form) => ({ ...f, systemEfficiency: Number(f.systemEfficiency) / 100 });

function fmtDate(s: string | null) {
  if (!s) return "";
  const d = new Date(s);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 관리자 — 사업제안서 회사 기본값 (전 직원 공통) */
export default function ProposalDefaultsForm() {
  const [form, setForm] = useState<Form | null>(null);
  const [saved, setSaved] = useState<Form | null>(null);
  const [meta, setMeta] = useState<{ by: string | null; at: string | null; fallback?: boolean }>({ by: null, at: null });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/settings/proposal", { cache: "no-store" })
      .then(r => r.json())
      .then(d => {
        if (!alive) return;
        const f = toForm(d.defaults ?? FACTORY_PROPOSAL_DEFAULTS);
        setForm(f);
        setSaved(f);
        setMeta({ by: d.updatedBy, at: d.updatedAt, fallback: d.fallback });
      })
      .catch(() => {
        if (!alive) return;
        const f = toForm(FACTORY_PROPOSAL_DEFAULTS);
        setForm(f);
        setSaved(f);
        setMsg({ type: "err", text: "기본값을 불러오지 못했습니다. 공장 기본값을 표시합니다." });
      });
    return () => {
      alive = false;
    };
  }, []);

  if (!form) {
    return <div className="mt-6 rounded-lg bg-white ring-1 ring-slate-200 p-5 text-[13px] text-slate-400">사업제안서 기본값 불러오는 중…</div>;
  }

  const set = (k: keyof ProposalDefaults, v: string) => setForm({ ...form, [k]: v });
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const num = (k: keyof ProposalDefaults) => Number(form[k]);
  const blended = num("smpRate") + num("recRate") * num("recWeight");

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/settings/proposal", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(fromForm(form)),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error ?? "저장하지 못했습니다");
      const f = toForm(d.defaults);
      setForm(f);
      setSaved(f);
      setMeta({ by: d.updatedBy, at: d.updatedAt });
      setMsg({ type: "ok", text: "저장했습니다. 이제부터 모든 직원이 새로 만드는 제안서에 적용됩니다. (범위를 벗어난 값은 기본값으로 바뀝니다)" });
    } catch (e) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "저장하지 못했습니다" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-10">
      <div className="flex items-end justify-between">
        <div>
          <h2 className="text-[18px] font-bold tracking-tight">사업제안서 기본값</h2>
          <p className="mt-1 text-[13px] text-slate-500">
            모든 직원의 새 제안서에 공통으로 들어가는 값입니다. 현장별 금액은 제안서 화면의 &lsquo;편집&rsquo;에서 그 제안서에만 바꿀 수 있습니다.
          </p>
        </div>
        <div className="text-right text-[12px] text-slate-400 shrink-0">
          {meta.at ? `최근 변경 ${fmtDate(meta.at)}${meta.by ? ` · ${meta.by}` : ""}` : "아직 변경 기록 없음 (공장 기본값)"}
        </div>
      </div>

      {msg && (
        <div
          className={`mt-4 rounded-md px-4 py-3 text-[13px] ring-1 ${
            msg.type === "ok" ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-rose-50 text-rose-700 ring-rose-200"
          }`}
        >
          {msg.text}
        </div>
      )}
      {meta.fallback && (
        <div className="mt-4 rounded-md px-4 py-3 text-[13px] ring-1 bg-amber-50 text-amber-800 ring-amber-200">
          데이터베이스에 연결하지 못해 공장 기본값을 표시하고 있습니다. 잠시 뒤 다시 열어주세요.
        </div>
      )}

      <div className="mt-4 rounded-lg bg-white ring-1 ring-slate-200 divide-y divide-slate-100">
        <Group title="수익 · 공사비" note={`적용 단가 ${num("smpRate")} + ${num("recRate")} × ${num("recWeight")} = ${Number.isFinite(blended) ? blended.toFixed(1) : "-"}원/kWh`}>
          <NumField label="SMP 단가" unit="원/kWh" value={form.smpRate} onChange={v => set("smpRate", v)} step="0.1" />
          <NumField label="REC 단가" unit="원/kWh" value={form.recRate} onChange={v => set("recRate", v)} step="0.1" />
          <NumField label="REC 가중치" unit="배" value={form.recWeight} onChange={v => set("recWeight", v)} step="0.1" />
          <NumField label="공사 단가" unit="만원/kW" value={form.constructionUnitPriceWan} onChange={v => set("constructionUnitPriceWan", v)} step="1" />
        </Group>
        <Group title="발전 조건">
          <NumField label="일평균 일조시간 (기준값)" unit="h/일" value={form.peakSunHours} onChange={v => set("peakSunHours", v)} step="0.1" />
          <NumField label="시스템 효율" unit="%" value={form.systemEfficiency} onChange={v => set("systemEfficiency", v)} step="1" />
        </Group>
        <Group title="금융 조건" note="'대출 적용'을 켜면 새 제안서에 금융 조건·현금흐름 장이 들어갑니다">
          <label className="block col-span-2">
            <span className="flex items-center gap-2 text-[13px] text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={form.loanOn === "true"}
                onChange={e => set("loanOn", String(e.target.checked))}
                className="w-4 h-4 accent-[#0b1b33]"
              />
              새 제안서에 대출 조건 기본 적용
            </span>
          </label>
          <NumField label="대출 비율" unit="% (사업비)" value={form.loanRatio} onChange={v => set("loanRatio", v)} step="1" />
          <NumField label="연 금리" unit="%" value={form.loanRate} onChange={v => set("loanRate", v)} step="0.01" />
          <NumField label="거치 기간" unit="년" value={form.loanGraceYears} onChange={v => set("loanGraceYears", v)} step="1" />
          <NumField label="상환 기간" unit="년" value={form.loanYears} onChange={v => set("loanYears", v)} step="1" />
          <label className="block">
            <span className="block text-[12px] text-slate-500 mb-1.5">상환 방식</span>
            <select value={form.loanMethod} onChange={e => set("loanMethod", e.target.value)} className="input">
              {(Object.keys(LOAN_METHOD_LABEL) as LoanMethod[]).map(m => (
                <option key={m} value={m}>
                  {LOAN_METHOD_LABEL[m]}
                </option>
              ))}
            </select>
          </label>
        </Group>
        <Group title="회사 정보" note="제안서 표지·마지막 장에 표시">
          <TextField label="회사명" value={form.companyName} onChange={v => set("companyName", v)} />
          <TextField label="면허 번호" value={form.companyLicense} onChange={v => set("companyLicense", v)} />
          <TextField label="전화" value={form.companyTel} onChange={v => set("companyTel", v)} />
          <TextField label="팩스" value={form.companyFax} onChange={v => set("companyFax", v)} />
          <TextField label="이메일" value={form.companyEmail} onChange={v => set("companyEmail", v)} />
          <TextField label="홈페이지" value={form.companyWeb} onChange={v => set("companyWeb", v)} />
          <div className="col-span-2">
            <TextField label="주소" value={form.companyAddress} onChange={v => set("companyAddress", v)} />
          </div>
        </Group>
        <div className="px-5 py-3.5 flex items-center justify-between bg-slate-50/60 rounded-b-lg">
          <button
            onClick={() => {
              if (confirm("입력칸을 공장 기본값으로 되돌릴까요? (저장을 눌러야 반영됩니다)")) setForm(toForm(FACTORY_PROPOSAL_DEFAULTS));
            }}
            disabled={busy}
            className="h-9 px-3 rounded-md ring-1 ring-slate-300 text-[12.5px] text-slate-600 hover:bg-white disabled:opacity-50"
          >
            공장 기본값 불러오기
          </button>
          <div className="flex items-center gap-2">
            {dirty && <span className="text-[12px] text-amber-700">저장하지 않은 변경이 있습니다</span>}
            <button
              onClick={() => saved && setForm(saved)}
              disabled={busy || !dirty}
              className="h-9 px-3 rounded-md ring-1 ring-slate-300 text-[12.5px] text-slate-600 hover:bg-white disabled:opacity-40"
            >
              취소
            </button>
            <button
              onClick={save}
              disabled={busy || !dirty}
              className="h-9 px-5 rounded-md bg-[#0b1b33] text-white text-[13px] font-semibold hover:bg-[#13294b] disabled:bg-slate-300"
            >
              {busy ? "저장 중…" : "저장"}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

function Group({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="px-5 py-4 grid grid-cols-[160px_1fr] gap-5">
      <div>
        <div className="text-[13px] font-semibold text-slate-800">{title}</div>
        {note && <div className="mt-1 text-[11.5px] text-slate-500 leading-relaxed tabular-nums">{note}</div>}
      </div>
      <div className="grid grid-cols-2 gap-x-5 gap-y-3">{children}</div>
    </div>
  );
}

function NumField({ label, unit, value, onChange, step }: { label: string; unit: string; value: string; onChange: (v: string) => void; step: string }) {
  return (
    <label className="block">
      <span className="block text-[12px] text-slate-500 mb-1.5">{label}</span>
      <span className="flex items-center gap-2">
        <input type="number" step={step} value={value} onChange={e => onChange(e.target.value)} className="input text-right tabular-nums" />
        <span className="w-16 shrink-0 text-[12px] text-slate-500">{unit}</span>
      </span>
    </label>
  );
}

function TextField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block">
      <span className="block text-[12px] text-slate-500 mb-1.5">{label}</span>
      <input value={value} onChange={e => onChange(e.target.value)} maxLength={120} className="input" />
    </label>
  );
}
