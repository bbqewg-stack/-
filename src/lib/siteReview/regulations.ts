// 토지이용계획(지역·지구) + 토지특성 → 태양광 입지 1차 스크리닝
// 공부(公簿) 자료 기반 사전 검토용이며, 인허가 확정 판단이 아님.

export type Level = "block" | "caution" | "info" | "ok";
export type Verdict = "가능" | "검토필요" | "불가";

export interface LandUseItem {
  name: string;
  code: string;
  relation: string; // 포함 | 저촉 | 접함
}

export interface LandChar {
  year: string;
  jimok: string; // 지목
  area: number; // 공부면적 ㎡
  zone1: string; // 용도지역1
  zone2: string; // 용도지역2
  price: number; // 개별공시지가 원/㎡
  terrainHeight: string; // 지형높이 (평지/완경사/급경사…)
  terrainShape: string; // 지형형상
  road: string; // 도로접면
  landUse: string; // 토지이용상황
}

export interface Finding {
  level: Exclude<Level, "ok">;
  label: string;
  note: string;
  source: "지역지구" | "용도지역" | "지목" | "지형";
}

interface Rule {
  match: RegExp;
  level: Exclude<Level, "ok">;
  note: string;
}

// 순서 중요: 먼저 매칭되는 규칙 적용
const LAND_USE_RULES: Rule[] = [
  // 준보전산지는 "보전산지" 패턴보다 먼저 판정
  { match: /준보전산지/, level: "info", note: "준보전산지 — 산지일시사용허가 대상(평균경사도 15° 이하)" },

  // ── 원칙적 불가 ──
  { match: /개발제한구역/, level: "block", note: "개발제한구역 — 지상 태양광 원칙적 불가(주민지원·축사 지붕 등 예외 제한적)" },
  { match: /(국립|도립|군립)공원|공원구역|공원자연(보존|환경)지구|공원마을지구/, level: "block", note: "자연공원 구역 — 발전시설 설치 불가" },
  { match: /상수원보호구역/, level: "block", note: "상수원보호구역 — 행위제한으로 설치 불가" },
  { match: /생태.?경관보전지역|습지보호지역|백두대간/, level: "block", note: "자연환경 보전 지정 구역 — 개발행위 불가" },
  { match: /산림보호구역|산림유전자원보호|채종림|시험림|요존국유림|사방지/, level: "block", note: "산림 보호 지정 — 산지전용 불가" },
  { match: /공익용산지/, level: "block", note: "공익용산지(보전산지) — 태양광 산지전용 불가" },
  { match: /농업진흥구역/, level: "block", note: "농업진흥구역 — 지상 태양광 불가(염해 간척지 등 예외)" },
  { match: /통제보호구역/, level: "block", note: "군사시설 통제보호구역 — 신축 행위 원칙적 금지" },
  { match: /하천구역|소하천구역/, level: "block", note: "하천구역 — 점용허가 대상, 발전시설 사실상 불가" },
  { match: /(문화재|국가유산)보호구역|보호구역\(국가유산\)/, level: "block", note: "국가유산(문화재) 보호구역 — 현상변경 불가 수준" },
  { match: /보전녹지지역/, level: "block", note: "보전녹지지역 — 발전시설 불허" },
  { match: /자연환경보전지역/, level: "block", note: "자연환경보전지역 — 발전시설 원칙적 불가" },

  // ── 조건부 / 협의 필요 ──
  { match: /농업보호구역/, level: "caution", note: "농업보호구역 — 농지전용 가능하나 면적·조례 제한 확인" },
  { match: /임업용산지|보전산지/, level: "caution", note: "보전산지(임업용) — 산지일시사용허가, 평균경사도·표고 기준 확인" },
  { match: /제한보호구역|군사기지|군사시설|비행안전구역|대공방어협조구역|전술항공/, level: "caution", note: "군 협의 대상 — 높이·반사광 관련 관할 부대 협의 필요" },
  { match: /역사문화환경|현상변경|문화재|국가유산/, level: "caution", note: "국가유산 영향 검토 구역 — 현상변경 허용기준 확인" },
  { match: /접도구역/, level: "caution", note: "접도구역 — 도로 경계부 구조물 설치 제한, 배치 시 이격 반영" },
  { match: /수변구역|수질보전특별대책|배출시설설치제한/, level: "info", note: "수질 관련 지정 — 발전시설은 통상 제한 대상 아님(조례 확인)" },
  { match: /야생생물|야생동식물/, level: "caution", note: "야생생물 보호 지정 — 환경청 협의 가능성" },
  { match: /급경사지|붕괴위험/, level: "caution", note: "급경사지 재해위험 — 안정성 검토 필수" },
  { match: /자연취락지구|경관지구|고도지구|특정용도제한지구|보호지구/, level: "caution", note: "용도지구 행위제한 — 조례상 발전시설 허용 여부 확인" },
  { match: /보전관리지역/, level: "caution", note: "보전관리지역 — 발전시설 조례 허용 여부 확인" },
  { match: /생산관리지역/, level: "caution", note: "생산관리지역 — 발전시설 허용(조례·농지 요건 확인)" },
  { match: /농림지역/, level: "caution", note: "농림지역 — 농지·산지 관련 개별법 제한 확인" },
  { match: /(자연|생산)녹지지역/, level: "caution", note: "녹지지역 — 발전시설 허용 범위 조례 확인" },
  { match: /(주거|상업)지역/, level: "caution", note: "주거·상업지역 — 지상형 발전시설 제한, 지붕형 위주" },
  { match: /가축사육제한/, level: "info", note: "가축사육제한구역 — 태양광과 무관(참고)" },
  { match: /토지거래.*허가|토지거래계약/, level: "info", note: "토지거래허가구역 — 매입·임대 시 허가 필요" },
  { match: /계획관리지역/, level: "info", note: "계획관리지역 — 태양광 입지 양호" },
];

const LEVEL_RANK: Record<Level, number> = { block: 3, caution: 2, info: 1, ok: 0 };

function matchRule(name: string): Rule | null {
  for (const r of LAND_USE_RULES) if (r.match.test(name)) return r;
  return null;
}

export function evaluate(landUses: LandUseItem[], ch: LandChar | null): { verdict: Verdict; findings: Finding[] } {
  const findings: Finding[] = [];
  const seen = new Set<string>();

  const push = (f: Finding) => {
    const key = `${f.label}|${f.level}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push(f);
  };

  for (const u of landUses) {
    const rule = matchRule(u.name);
    if (!rule) continue;
    // "접함"은 경계만 맞닿은 상태(필지 자체는 미지정) → 한 단계 완화하고 인접 사실만 안내
    const adjacent = /접(함|합)/.test(u.relation);
    const level: Finding["level"] = adjacent ? (rule.level === "block" ? "caution" : "info") : rule.level;
    push({
      level,
      label: adjacent ? `${u.name}(접함)` : u.name,
      note: adjacent ? `인접 지정 — ${rule.note.split(" — ")[0]} 경계와 맞닿음, 배치 시 경계 이격 확인` : rule.note,
      source: /지역$/.test(u.name) ? "용도지역" : "지역지구",
    });
  }

  if (ch) {
    for (const z of [ch.zone1, ch.zone2]) {
      if (!z || z === "지정되지않음") continue;
      const rule = matchRule(z);
      if (rule) push({ level: rule.level, label: z, note: rule.note, source: "용도지역" });
    }
    if (/임야/.test(ch.jimok)) {
      push({ level: "caution", label: "지목 임야", note: "산지전용·일시사용허가 필요, 평균경사도 15° 이하 요건", source: "지목" });
    } else if (/^(전|답|과수원)$/.test(ch.jimok)) {
      push({ level: "info", label: `지목 ${ch.jimok}`, note: "농지 — 농지전용(일시사용)허가 및 농지보전부담금", source: "지목" });
    } else if (/하천|구거|유지|제방/.test(ch.jimok)) {
      push({ level: "caution", label: `지목 ${ch.jimok}`, note: "공공 수리용 지목 — 점용·용도폐지 검토", source: "지목" });
    }
    if (/급경사|고지/.test(ch.terrainHeight)) {
      push({ level: "caution", label: `지형 ${ch.terrainHeight}`, note: "공시지가 조사상 지형 — 경사도 실측 검토 필요", source: "지형" });
    }
  }

  // 같은 지정이 "포함"으로도 잡혔으면 "(접함)" 항목은 중복이므로 제거
  const direct = new Set(findings.filter(f => !f.label.endsWith("(접함)")).map(f => f.label));
  const deduped = findings.filter(f => !(f.label.endsWith("(접함)") && direct.has(f.label.replace("(접함)", ""))));
  findings.length = 0;
  findings.push(...deduped);

  findings.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level]);
  const top = findings[0]?.level ?? "ok";
  const verdict: Verdict = top === "block" ? "불가" : top === "caution" ? "검토필요" : "가능";
  return { verdict, findings };
}

export const VERDICT_STYLE: Record<Verdict, { fill: string; stroke: string; chip: string; dot: string }> = {
  가능: { fill: "#10b981", stroke: "#047857", chip: "bg-emerald-50 text-emerald-700 ring-emerald-600/20", dot: "bg-emerald-500" },
  검토필요: { fill: "#f59e0b", stroke: "#b45309", chip: "bg-amber-50 text-amber-700 ring-amber-600/20", dot: "bg-amber-500" },
  불가: { fill: "#ef4444", stroke: "#b91c1c", chip: "bg-rose-50 text-rose-700 ring-rose-600/20", dot: "bg-rose-500" },
};

export const LEVEL_STYLE: Record<Exclude<Level, "ok">, string> = {
  block: "bg-rose-50 text-rose-700 ring-rose-600/20",
  caution: "bg-amber-50 text-amber-700 ring-amber-600/20",
  info: "bg-slate-50 text-slate-600 ring-slate-500/20",
};
