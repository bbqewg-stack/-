// 인버터 조합 계산 (125kW 위주, 60·50kW 보조) — 모듈 배치 도면·부지 검토 자동 배치 공용

export interface InverterMix {
  n125: number;
  n60: number;
  n50: number;
  /** 인버터 합계 용량(kW) */
  total: number;
}

export function inverterMix(totalKw: number): InverterMix | null {
  if (totalKw <= 0) return null;
  let best: InverterMix | null = null;
  let bestScore = Infinity;
  const max125 = Math.ceil(totalKw / 125) + 2;
  for (let n125 = 0; n125 <= max125; n125++) {
    const rem1 = totalKw - n125 * 125;
    const max60 = Math.ceil(Math.max(0, rem1) / 60) + 2;
    for (let n60 = 0; n60 <= max60; n60++) {
      const rem2 = rem1 - n60 * 60;
      const n50 = rem2 > 0 ? Math.ceil(rem2 / 50) : 0;
      const total = n125 * 125 + n60 * 60 + n50 * 50;
      const excess = total - totalKw;
      if (excess < 0) continue;
      // 125kW 많을수록 유리(-50/대), 초과량 최소화, 60/50은 패널티
      const score = excess * 3 + n60 * 30 + n50 * 20 - n125 * 50;
      if (score < bestScore) {
        bestScore = score;
        best = { n125, n60, n50, total };
      }
    }
  }
  return best;
}

export function calcInverters(totalKw: number): string {
  const best = inverterMix(totalKw);
  if (!best) return "-";
  const parts: string[] = [];
  if (best.n125 > 0) parts.push(`125kW = ${best.n125}대`);
  if (best.n60 > 0) parts.push(`60kW = ${best.n60}대`);
  if (best.n50 > 0) parts.push(`50kW = ${best.n50}대`);
  return parts.join(" / ") || "-";
}
