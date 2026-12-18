// 일조·음영 분석 보고서 (PowerPoint, 16:9) — 발표·인쇄용
// 1. 결과 요약 (3D 태양 광선 화면 + 분석 조건 + 핵심 지표 + 종합 의견)
// 2. 태양 궤적도 · 월별 음영 손실 (편집 가능한 차트·표)
// 3. 시간대별 태양 위치 · 모듈 입사각 + 산정 기준
// 4. 부지 음영 분포 (음영 지도를 만든 경우)
import type { AnnualResult, DayResult, HourlyRow, MonthlyWeather } from "./solar";
import { fmtClock, fmtDuration, lossGradeOf, PERFORMANCE_RATIO } from "./solar";
import { LOSS_CLASSES, WINTER_CLASSES, type ShadeMetric, type ShadeStats } from "./shadeMap";

export interface SolarReportData {
  pointLabel: string;
  lat: number;
  lng: number;
  h0: number;
  precise: boolean;
  svf: number;
  dateLabel: string;
  tilt: number;
  azimuth: number;
  azimuthLabel: string;
  treeOn: boolean;
  treeH: number;
  /** 수목 적용 범위 설명 */
  treeBasis: string;
  annual: AnnualResult;
  annualTerrain: AnnualResult | null;
  day: DayResult;
  hourly: HourlyRow[];
  remarks: string[];
  /** 3D 화면 (data URL) */
  mapImage: { data: string; w: number; h: number } | null;
  /** 태양 궤적도 (data URL) */
  sunPathImage: { data: string; w: number; h: number } | null;
  /** 위성 기상자료 (없으면 맑은 날 기준) */
  weather: MonthlyWeather | null;
  /** 부지 음영 지도 결과 */
  shade: { stats: ShadeStats; cellM: number; cells: number; metric: ShadeMetric } | null;
}

const FONT = "Malgun Gothic";
const NAVY = "0B1B33";
const SKY = "0EA5E9";
const INK = "1E293B";
const SUB = "64748B";
const LINE = "E2E8F0";
const SOFT = "F1F5F9";
const W = 13.333;
const H = 7.5;
const M = 0.5; // 좌우 여백

const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;

async function loadImage(url: string) {
  const res = await fetch(url);
  const blob = await res.blob();
  const data = await new Promise<string>(r => {
    const fr = new FileReader();
    fr.onload = () => r(fr.result as string);
    fr.readAsDataURL(blob);
  });
  const img = new Image();
  img.src = data;
  await img.decode();
  return { data, w: img.naturalWidth, h: img.naturalHeight };
}

/** 이미지를 상자 안에 비율 유지로 배치 */
function fit(img: { w: number; h: number }, x: number, y: number, bw: number, bh: number) {
  const s = Math.min(bw / img.w, bh / img.h);
  const w = img.w * s, h = img.h * s;
  return { x: x + (bw - w) / 2, y: y + (bh - h) / 2, w, h };
}

export async function exportSolarPptx(d: SolarReportData) {
  const { default: PptxGenJS } = await import("pptxgenjs");
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = "(주)티앤이";
  pptx.company = "(주)티앤이";
  pptx.title = `일조·음영 분석 보고서 — ${d.pointLabel}`;
  pptx.theme = { headFontFace: FONT, bodyFontFace: FONT };

  const logo = await loadImage("/company-logo.png").catch(() => null);
  const today = new Date();
  const stamp = `${today.getFullYear()}.${String(today.getMonth() + 1).padStart(2, "0")}.${String(today.getDate()).padStart(2, "0")}`;
  const total = d.shade ? 4 : 3;
  const irr = d.weather ? `${d.weather.source} 월평균 일사량(${d.weather.period})` : "맑은 날 모델 (기상자료 미반영)";

  type Slide = ReturnType<typeof pptx.addSlide>;
  const frame = (title: string, sub: string, page: number): Slide => {
    const s = pptx.addSlide();
    s.background = { color: "FFFFFF" };
    s.addShape("rect", { x: 0, y: 0, w: W, h: 0.09, fill: { color: NAVY }, line: { color: NAVY } });
    s.addShape("rect", { x: M, y: 0.42, w: 0.07, h: 0.62, fill: { color: SKY }, line: { color: SKY } });
    s.addText("SOLAR ACCESS ANALYSIS", { x: M + 0.18, y: 0.34, w: 6, h: 0.26, fontFace: FONT, fontSize: 9, bold: true, color: SKY, charSpacing: 2 });
    s.addText(title, { x: M + 0.18, y: 0.56, w: 9, h: 0.42, fontFace: FONT, fontSize: 22, bold: true, color: NAVY });
    s.addText(sub, { x: M + 0.18, y: 0.98, w: 10, h: 0.3, fontFace: FONT, fontSize: 11, color: SUB });
    if (logo) {
      const f = fit(logo, W - M - 1.7, 0.42, 1.7, 0.55);
      s.addImage({ data: logo.data, x: f.x + (1.7 - f.w) / 2, y: f.y, w: f.w, h: f.h });
    }
    s.addShape("line", { x: M, y: H - 0.48, w: W - 2 * M, h: 0, line: { color: LINE, width: 0.75 } });
    s.addText(`(주)티앤이 · 일조·음영 분석 보고서 · ${stamp}`, { x: M, y: H - 0.44, w: 8, h: 0.3, fontFace: FONT, fontSize: 9, color: SUB });
    s.addText(`${page} / ${total}`, { x: W - M - 1.5, y: H - 0.44, w: 1.5, h: 0.3, fontFace: FONT, fontSize: 9, color: SUB, align: "right" });
    return s;
  };

  const condition = `모듈 경사 ${d.tilt}° · 방위 ${d.azimuth}°(${d.azimuthLabel})${d.treeOn ? ` · 수목 ${d.treeH}m 가정` : " · 지형만 반영"}`;

  // ── 1. 결과 요약 ──
  {
    const s = frame("일조·음영 분석 결과 요약", `${d.pointLabel}  |  ${condition}`, 1);
    const top = 1.45, bottom = H - 0.62;
    const leftW = 7.55;
    if (d.mapImage) {
      const f = fit(d.mapImage, M, top, leftW, 3.6);
      s.addImage({ data: d.mapImage.data, x: f.x, y: f.y, w: f.w, h: f.h });
      s.addText(`3D 지형 위 ${d.dateLabel} 태양 광선 — 노란색: 일조 / 회청색: 지형·수목에 가림`, {
        x: M, y: f.y + f.h + 0.03, w: leftW, h: 0.26, fontFace: FONT, fontSize: 9, color: SUB,
      });
    } else {
      s.addShape("rect", { x: M, y: top, w: leftW, h: 3.6, fill: { color: SOFT }, line: { color: LINE } });
      s.addText("3D 화면을 불러오지 못했습니다", { x: M, y: top, w: leftW, h: 3.6, align: "center", fontFace: FONT, fontSize: 12, color: SUB });
    }

    // 종합 의견
    const remY = top + 4.0;
    s.addText("종합 의견", { x: M, y: remY, w: 3, h: 0.28, fontFace: FONT, fontSize: 12, bold: true, color: NAVY });
    s.addText(
      d.remarks.map(t => ({ text: t, options: { bullet: { code: "25AA", indent: 12 }, breakLine: true } })),
      { x: M, y: remY + 0.32, w: leftW, h: bottom - remY - 0.32, fontFace: FONT, fontSize: d.remarks.length > 5 ? 9 : 10, color: INK, valign: "top", paraSpaceAfter: 2, margin: 0 },
    );

    // 우측: 지표 + 개요
    const rx = M + leftW + 0.3, rw = W - M - rx;
    const grade = lossGradeOf(d.annual.totalLoss);
    const gradeColor = grade === "양호" ? "059669" : grade === "보통" ? "D97706" : "DC2626";
    const kpis = [
      { label: "연간 음영 손실", value: pct(d.annual.totalLoss), note: d.annualTerrain ? `지형만 ${pct(d.annualTerrain.totalLoss)}` : `판정: ${grade}`, color: gradeColor },
      {
        label: "예상 발전시간",
        value: `${(d.annual.specificYield / 365).toFixed(2)}h/일`,
        note: `1kW당 연 ${Math.round(d.annual.specificYield).toLocaleString()}kWh · PR ${PERFORMANCE_RATIO * 100}%${d.weather ? "" : " (맑은 날)"}`,
        color: NAVY,
      },
      { label: `${d.dateLabel} 일조`, value: fmtDuration(d.day.litMinutes), note: `${fmtClock(d.day.firstLit)} ~ ${fmtClock(d.day.lastLit)}`, color: NAVY },
      { label: "경사면 일사 이득", value: `${d.annual.tiltGain >= 1 ? "+" : ""}${pct(d.annual.tiltGain - 1)}`, note: "수평면 대비", color: NAVY },
    ];
    const kw = (rw - 0.15) / 2, kh = 1.05;
    kpis.forEach((k, i) => {
      const x = rx + (i % 2) * (kw + 0.15), y = top + Math.floor(i / 2) * (kh + 0.15);
      s.addShape("rect", { x, y, w: kw, h: kh, fill: { color: "FFFFFF" }, line: { color: LINE, width: 1 } });
      s.addShape("rect", { x, y, w: 0.05, h: kh, fill: { color: k.color }, line: { color: k.color } });
      s.addText(k.label, { x: x + 0.15, y: y + 0.08, w: kw - 0.2, h: 0.25, fontFace: FONT, fontSize: 9.5, color: SUB, bold: true });
      s.addText(k.value, { x: x + 0.15, y: y + 0.32, w: kw - 0.2, h: 0.42, fontFace: FONT, fontSize: 20, bold: true, color: k.color === NAVY ? INK : k.color });
      s.addText(k.note, { x: x + 0.15, y: y + 0.74, w: kw - 0.2, h: 0.24, fontFace: FONT, fontSize: 8.5, color: SUB });
    });

    const rows: [string, string][] = [
      ["분석 지점", d.pointLabel],
      ["좌표 (WGS84)", `${d.lat.toFixed(5)}, ${d.lng.toFixed(5)}`],
      ["지반고", `EL. ${d.h0.toFixed(1)} m`],
      ["지형 자료", d.precise ? "국토지리정보원 1:5,000 등고선 (정밀)" : "위성 지형 약 30m (참고)"],
      ["하늘 조망 계수", pct(d.svf, 0)],
      ["모듈 조건", `경사 ${d.tilt}° · 방위 ${d.azimuth}° (${d.azimuthLabel})`],
      ["수목 가정", d.treeOn ? `${d.treeH}m · ${d.treeBasis}` : "미적용 (지형만)"],
      ["일사 자료", d.weather ? `${d.weather.source} (${d.weather.period})` : "맑은 날 모델"],
      ["일출 / 일몰", `${fmtClock(d.day.rise)} / ${fmtClock(d.day.set)} (${d.dateLabel})`],
    ];
    s.addTable(
      rows.map(([k, v]) => [
        { text: k, options: { bold: true, color: SUB, fill: { color: SOFT } } },
        { text: v, options: { color: INK } },
      ]),
      { x: rx, y: top + 2 * (kh + 0.15) + 0.05, w: rw, colW: [1.35, rw - 1.35], fontFace: FONT, fontSize: 9, rowH: 0.3, border: { type: "solid", color: LINE, pt: 0.75 }, valign: "middle", margin: 0.05 },
    );
  }

  // ── 2. 태양 궤적 · 월별 ──
  {
    const s = frame("태양 궤적 및 월별 음영 손실", `주변 지평선(지형${d.treeOn ? "·수목" : ""})과 동지·춘추분·하지 태양 경로  |  ${condition}`, 2);
    const top = 1.45;
    const lw = 6.4;
    s.addText("태양 궤적도", { x: M, y: top, w: lw, h: 0.3, fontFace: FONT, fontSize: 12, bold: true, color: NAVY });
    if (d.sunPathImage) {
      const f = fit(d.sunPathImage, M, top + 0.35, lw, 3.3);
      s.addImage({ data: d.sunPathImage.data, x: f.x, y: f.y, w: f.w, h: f.h });
    }
    s.addText(
      `가로축: 방위(동→남→서) · 세로축: 태양 고도  |  실선(노랑) ${d.dateLabel} 일조 구간 · 점선(회청) 가림 구간 · 숫자는 시각 · 회색 영역: 지형${d.treeOn ? " · 초록 영역: 수목" : ""}`,
      { x: M, y: top + 3.7, w: lw, h: 0.45, fontFace: FONT, fontSize: 8.5, color: SUB, valign: "top" },
    );

    const rx = M + lw + 0.35, rw = W - M - rx;
    s.addText("월별 음영 손실률", { x: rx, y: top, w: rw, h: 0.3, fontFace: FONT, fontSize: 12, bold: true, color: NAVY });
    const labels = d.annual.months.map((_, i) => `${i + 1}월`);
    s.addChart(
      "bar",
      [
        { name: "전체 손실(%)", labels, values: d.annual.months.map(m => +(m.totalLoss * 100).toFixed(1)) },
        { name: "직달 손실(%)", labels, values: d.annual.months.map(m => +(m.beamLoss * 100).toFixed(1)) },
      ],
      {
        x: rx, y: top + 0.35, w: rw, h: 3.75,
        barDir: "col", barGapWidthPct: 55,
        chartColors: [SKY, "94A3B8"],
        catAxisLabelFontFace: FONT, catAxisLabelFontSize: 9, catAxisLabelColor: SUB,
        valAxisLabelFontFace: FONT, valAxisLabelFontSize: 9, valAxisLabelColor: SUB, valAxisLabelFormatCode: "0.0",
        valGridLine: { color: LINE, size: 0.5 }, catGridLine: { style: "none" },
        showLegend: true, legendPos: "t", legendFontFace: FONT, legendFontSize: 9,
        showValue: false,
      },
    );

    // 월별 표 (가로)
    const head = [{ text: "구분", options: { bold: true, fill: { color: NAVY }, color: "FFFFFF" } }, ...labels.map(l => ({ text: l, options: { bold: true, fill: { color: NAVY }, color: "FFFFFF" } }))];
    const row = (name: string, vals: string[]) => [{ text: name, options: { bold: true, fill: { color: SOFT }, color: INK } }, ...vals.map(v => ({ text: v, options: { color: INK } }))];
    s.addTable(
      [
        head,
        row("일조(h/일)", d.annual.months.map(m => m.litHours.toFixed(1))),
        row("가조(h/일)", d.annual.months.map(m => m.astroHours.toFixed(1))),
        row("전체 손실", d.annual.months.map(m => pct(m.totalLoss))),
        row("직달 손실", d.annual.months.map(m => pct(m.beamLoss))),
      ],
      { x: M, y: top + 4.18, w: W - 2 * M, colW: [1.3, ...Array(12).fill((W - 2 * M - 1.3) / 12)], fontFace: FONT, fontSize: 9, rowH: 0.25, align: "center", valign: "middle", border: { type: "solid", color: LINE, pt: 0.75 }, margin: 0.03 },
    );
  }

  // ── 3. 시간대별 ──
  {
    const s = frame(`시간대별 태양 위치 · 모듈 입사각`, `${d.dateLabel} 기준  |  ${condition}`, 3);
    const top = 1.45;
    const tw = 7.6;
    const hd = (t: string) => ({ text: t, options: { bold: true, fill: { color: NAVY }, color: "FFFFFF" } });
    const stateText = (r: HourlyRow) => (r.state === "lit" ? "● 일조" : r.state === "tree" ? "▲ 수목 가림" : "▲ 지형 가림");
    const stateColor = (r: HourlyRow) => (r.state === "lit" ? "D97706" : r.state === "tree" ? "047857" : SUB);
    s.addTable(
      [
        [hd("시각"), hd("태양 고도"), hd("태양 방위"), hd("지평선 고도"), hd("모듈 입사각"), hd("일조 상태")],
        ...d.hourly.map((r, i) => {
          const fill = i % 2 ? { color: "FAFBFC" } : { color: "FFFFFF" };
          const c = (t: string, extra: Record<string, unknown> = {}) => ({ text: t, options: { fill, color: INK, ...extra } });
          return [
            c(`${String(r.hour).padStart(2, "0")}:00`, { bold: true }),
            c(`${r.alt.toFixed(1)}°`),
            c(`${r.az.toFixed(0)}°`),
            c(`${r.horizon.toFixed(1)}°`, { color: SUB }),
            c(r.incidence >= 90 ? "후면" : `${r.incidence.toFixed(0)}°`),
            c(stateText(r), { color: stateColor(r), bold: true }),
          ];
        }),
      ],
      { x: M, y: top, w: tw, colW: [1.0, 1.25, 1.25, 1.35, 1.35, 1.4], fontFace: FONT, fontSize: 10, rowH: Math.min(0.36, (H - 0.75 - top) / (d.hourly.length + 1)), align: "center", valign: "middle", border: { type: "solid", color: LINE, pt: 0.75 } },
    );

    const rx = M + tw + 0.35, rw = W - M - rx;
    s.addShape("rect", { x: rx, y: top, w: rw, h: 2.15, fill: { color: SOFT }, line: { color: LINE } });
    s.addText("용어 설명", { x: rx + 0.18, y: top + 0.1, w: rw - 0.3, h: 0.28, fontFace: FONT, fontSize: 11, bold: true, color: NAVY });
    s.addText(
      [
        { text: "태양 방위: 북 0° · 동 90° · 남 180° · 서 270°", options: { breakLine: true } },
        { text: "지평선 고도: 해당 방위 주변 능선(수목)이 하늘을 가리는 각도", options: { breakLine: true } },
        { text: "모듈 입사각: 모듈 면의 수직선과 햇빛이 이루는 각 — 0°에 가까울수록 발전에 유리", options: { breakLine: true } },
        { text: "태양 고도가 지평선 고도보다 낮으면 그림자 구간", options: {} },
      ].map(t => ({ ...t, options: { ...t.options, bullet: true } })),
      { x: rx + 0.18, y: top + 0.42, w: rw - 0.3, h: 1.65, fontFace: FONT, fontSize: 9.5, color: INK, valign: "top", paraSpaceAfter: 4 },
    );

    const y2 = top + 2.35;
    s.addShape("rect", { x: rx, y: y2, w: rw, h: H - 0.65 - y2, fill: { color: "FFFFFF" }, line: { color: LINE } });
    s.addText("산정 기준 및 유의사항", { x: rx + 0.18, y: y2 + 0.1, w: rw - 0.3, h: 0.28, fontFace: FONT, fontSize: 11, bold: true, color: NAVY });
    s.addText(
      [
        "태양 위치: NOAA 천문 알고리즘 (대기 굴절 보정)",
        `지평선: 반경 3km ${d.precise ? "정밀 표고(1:5,000 등고선)" : "지형 자료"} + 10km 광역 지형, 지구 곡률 반영`,
        `일사량: ${irr}, 직달·산란 분리 · 10분 간격 연간 계산`,
        `발전량: 모듈면 일사량 × 성능비 ${PERFORMANCE_RATIO * 100}% (인버터·온도·배선 손실 포함, 음영 별도)`,
        d.treeOn ? `수목: ${d.treeBasis}에 ${d.treeH}m 가산, 대상 필지는 벌채 가정` : "수목: 미반영 (지형만)",
        "건물·구조물은 반영되지 않으며, 실제 발전량은 기상 조건에 따라 달라집니다.",
      ].map(t => ({ text: t, options: { bullet: true, breakLine: true } })),
      { x: rx + 0.18, y: y2 + 0.42, w: rw - 0.3, h: H - 0.65 - y2 - 0.5, fontFace: FONT, fontSize: 9.5, color: INK, valign: "top", paraSpaceAfter: 4 },
    );
  }

  // ── 4. 부지 음영 분포 ──
  if (d.shade) {
    const sh = d.shade, st = sh.stats;
    const s = frame("부지 음영 분포", `대상 필지 전체 · 약 ${sh.cellM.toFixed(0)}m 칸 ${sh.cells.toLocaleString()}개 개별 계산  |  ${condition}`, 4);
    const top = 1.45, leftW = 7.55;
    if (d.mapImage) {
      const f = fit(d.mapImage, M, top, leftW, 4.9);
      s.addImage({ data: d.mapImage.data, x: f.x, y: f.y, w: f.w, h: f.h });
      s.addText(`3D 지형 위 부지 음영 지도 — 색: ${sh.metric === "loss" ? "연간 음영 손실률" : "동지 일조시간"}`, {
        x: M, y: f.y + f.h + 0.03, w: leftW, h: 0.26, fontFace: FONT, fontSize: 9, color: SUB,
      });
    }
    const rx = M + leftW + 0.3, rw = W - M - rx;
    const kw = (rw - 0.15) / 2, kh = 1.05;
    const box = (i: number, label: string, value: string, note: string) => {
      const x = rx + (i % 2) * (kw + 0.15), y = top + Math.floor(i / 2) * (kh + 0.15);
      s.addShape("rect", { x, y, w: kw, h: kh, fill: { color: "FFFFFF" }, line: { color: LINE, width: 1 } });
      s.addShape("rect", { x, y, w: 0.05, h: kh, fill: { color: NAVY }, line: { color: NAVY } });
      s.addText(label, { x: x + 0.15, y: y + 0.08, w: kw - 0.2, h: 0.25, fontFace: FONT, fontSize: 9.5, color: SUB, bold: true });
      s.addText(value, { x: x + 0.15, y: y + 0.32, w: kw - 0.2, h: 0.42, fontFace: FONT, fontSize: 20, bold: true, color: INK });
      s.addText(note, { x: x + 0.15, y: y + 0.74, w: kw - 0.2, h: 0.24, fontFace: FONT, fontSize: 8.5, color: SUB });
    };
    box(0, "부지 평균 음영 손실", pct(st.mean), `범위 ${pct(st.min)} ~ ${pct(st.max)}`);
    box(1, "동지 일조시간 (평균)", `${st.winterMean.toFixed(1)}시간`, `범위 ${st.winterMin.toFixed(1)} ~ ${st.winterMax.toFixed(1)}시간`);

    const gy = top + kh + 0.4;
    s.addText("손실 등급별 면적 비율", { x: rx, y: gy, w: rw, h: 0.28, fontFace: FONT, fontSize: 11, bold: true, color: NAVY });
    const grades = [
      { label: "양호 (3% 미만)", v: st.grade[0], color: "15803D" },
      { label: "보통 (3~8%)", v: st.grade[1], color: "EAB308" },
      { label: "주의 (8% 이상)", v: st.grade[2], color: "DC2626" },
    ];
    let bx = rx;
    for (const g of grades) {
      if (g.v <= 0) continue;
      s.addShape("rect", { x: bx, y: gy + 0.34, w: rw * g.v, h: 0.26, fill: { color: g.color }, line: { color: "FFFFFF", width: 1 } });
      bx += rw * g.v;
    }
    s.addTable(
      grades.map(g => [
        { text: "■ ", options: { color: g.color, bold: true } },
        { text: g.label, options: { color: INK } },
        { text: pct(g.v, 1), options: { color: INK, bold: true, align: "right" as const } },
      ]),
      { x: rx, y: gy + 0.72, w: rw, colW: [0.3, rw - 1.3, 1.0], fontFace: FONT, fontSize: 10, rowH: 0.3, border: { type: "none" }, valign: "middle", margin: 0.03 },
    );

    const ly = gy + 1.75;
    const classes = sh.metric === "loss" ? LOSS_CLASSES : WINTER_CLASSES;
    s.addText(`지도 범례 — ${sh.metric === "loss" ? "연간 음영 손실률" : "동지 일조시간"}`, { x: rx, y: ly, w: rw, h: 0.28, fontFace: FONT, fontSize: 11, bold: true, color: NAVY });
    classes.forEach((c, i) => {
      const x = rx + (i % 3) * (rw / 3), y = ly + 0.36 + Math.floor(i / 3) * 0.3;
      s.addShape("rect", { x, y: y + 0.06, w: 0.28, h: 0.18, fill: { color: c.color.slice(1).toUpperCase() }, line: { color: c.color.slice(1).toUpperCase() } });
      s.addText(c.label, { x: x + 0.34, y, w: rw / 3 - 0.36, h: 0.3, fontFace: FONT, fontSize: 9.5, color: INK, valign: "middle" });
    });
    s.addText(
      [
        "칸마다 반경 400m는 정밀 표고로 직접 탐색하고, 그 밖(최대 10km)은 부지 중심의 원거리 지평선을 공유합니다.",
        d.treeOn ? `수목 ${d.treeH}m: ${d.treeBasis} · 부지 안은 벌채 가정` : "수목 미반영 (지형만)",
        "연간 손실이 큰 칸은 모듈 배치에서 제외하거나 이격을 검토하세요.",
      ].map(t => ({ text: t, options: { bullet: true, breakLine: true } })),
      { x: rx, y: ly + 1.05, w: rw, h: H - 0.65 - (ly + 1.05), fontFace: FONT, fontSize: 9, color: SUB, valign: "top", paraSpaceAfter: 3 },
    );
  }

  const safe = d.pointLabel.replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g, "_").slice(0, 40);
  await pptx.writeFile({ fileName: `일조음영분석_${safe}_${stamp.replace(/\./g, "")}.pptx` });
}

/** 화면의 SVG를 PNG로 (보고서 삽입용) */
export async function svgToPng(svg: SVGSVGElement, scale = 3) {
  const vb = svg.viewBox.baseVal;
  const w = vb?.width || svg.clientWidth, h = vb?.height || svg.clientHeight;
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(w));
  clone.setAttribute("height", String(h));
  clone.setAttribute("font-family", "Malgun Gothic, Pretendard, sans-serif");
  const bg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  bg.setAttribute("width", "100%");
  bg.setAttribute("height", "100%");
  bg.setAttribute("fill", "#ffffff");
  clone.insertBefore(bg, clone.firstChild);
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = w * scale;
    c.height = h * scale;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return { data: c.toDataURL("image/png"), w: c.width, h: c.height };
  } finally {
    URL.revokeObjectURL(url);
  }
}
