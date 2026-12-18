// 자동 배치 결과 → 회사 도각(TNE-TITLE, A1 841×599.5mm)에 맞춘 모듈 배치도 한 장
// 모든 요소를 "A1 용지 mm 좌표(왼쪽 아래 원점, y 위쪽)"의 기본 도형으로 만들고
// PDF(캔버스 → A3)와 DXF(도면 영역이 실제 TM 좌표에 오도록 축척 배율)가 같은 구성을 그린다.

import titleBlock from "./titleBlock.json";
import { toTm, zoneForLon, type TmZone } from "./tm";
import { clipRing } from "./dxf";
import { blockGeometry, layoutModules, TERRAIN_MODE_LABEL, type LayoutResult } from "./autoLayout";
import { inverterMix } from "@/lib/inverters";
import type { GeoGeometry, NeighborParcel, ReviewParcel } from "./types";

export type Pt = [number, number];

export type Prim =
  | { k: "line"; pts: Pt[]; closed?: boolean; w: number; color: string; dash?: number[]; layer: string; aci?: number }
  | { k: "fill"; rings: Pt[][]; tris?: number[][]; color: string; layer: string; aci?: number }
  | {
      k: "text";
      x: number;
      y: number;
      h: number;
      t: string;
      ha: "left" | "center" | "right";
      va: "baseline" | "bottom" | "middle" | "top";
      color: string;
      font: "korean" | "romans";
      bold?: boolean;
      rot?: number;
      layer: string;
      aci?: number;
      /** 흰 테두리 (모듈 위 글자 가독성) */
      halo?: boolean;
    };

export interface Sheet {
  w: number;
  h: number;
  prims: Prim[];
  /** 축척 분모 (A1 기준) */
  scale: number;
  zone: TmZone;
  /** 용지 mm → TM m: X = ox + x·scale/1000 */
  ox: number;
  oy: number;
  stationName: string;
}

export interface SheetInput {
  parcels: ReviewParcel[];
  neighbors: NeighborParcel[];
  layout: LayoutResult;
  stationName: string;
  location: string;
  date?: Date;
}

// ── 용지 구성 (회사 도각 기준, mm) ──
const W = 841, H = 599.5;
const AREA = { x0: 10.4, y0: 46.1, x1: 830.6, y1: 589.1 };
const PANEL_X = 636;
const MAP = { x0: AREA.x0 + 14, y0: AREA.y0 + 14, x1: PANEL_X - 14, y1: AREA.y1 - 14 };
const SCALES = [100, 150, 200, 250, 300, 400, 500, 600, 700, 800, 1000, 1200, 1500, 2000, 2500, 3000, 4000, 5000];

const NAVY = "#0b1b33";
const BLUE = "#1e3a8a";
const INK = "#111827";
const SUB = "#475569";
const RULE = "#94a3b8";
const LIGHT = "#eef2f7";

const fmt = (n: number, d = 0) => n.toLocaleString("ko-KR", { maximumFractionDigits: d, minimumFractionDigits: d });

/** 주소지 리·동 기준 발전소 이름: "경남 거창군 웅양면 신촌리" → "신촌리 태양광발전소" */
export function defaultStationName(region: string): string {
  const parts = region.trim().split(/\s+/);
  const ri = [...parts].reverse().find(p => /(리|동|가)$/.test(p) && !/(시|군|구)$/.test(p));
  return `${ri ?? parts[parts.length - 1] ?? ""} 태양광발전소`.trim();
}

export function buildSheet(input: SheetInput): Sheet {
  const { layout, parcels, neighbors } = input;
  const o = layout.options;
  const prims: Prim[] = [];
  const date = input.date ?? new Date();
  const dateStr = `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, "0")}.${String(date.getDate()).padStart(2, "0")}`;

  const line = (pts: Pt[], w: number, color: string, layer: string, closed = false, dash?: number[]) =>
    prims.push({ k: "line", pts, w, color, layer, closed, dash });
  const rect = (x0: number, y0: number, x1: number, y1: number, color: string, layer: string) =>
    prims.push({ k: "fill", rings: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]], color, layer });
  const text = (x: number, y: number, h: number, t: string, opt: Partial<Extract<Prim, { k: "text" }>> = {}) =>
    prims.push({ k: "text", x, y, h, t, ha: "left", va: "middle", color: INK, font: "korean", layer: "SHEET_TEXT", ...opt });

  // ── 1) 도면 영역: TM 투영 + 축척 자동 ──
  const site = parcels.filter(p => p.status === "done" && p.geometry);
  const rings = (g: GeoGeometry): [number, number][][] =>
    (g.type === "Polygon" ? (g.coordinates as [number, number][][]) : (g.coordinates as [number, number][][][]).flat());
  const lons = site.flatMap(p => rings(p.geometry!).flatMap(r => r.map(c => c[0])));
  const zone = zoneForLon(lons.reduce((s, v) => s + v, 0) / Math.max(1, lons.length));
  const tm = (c: [number, number]) => toTm(c[0], c[1], zone);

  const siteRings = site.map(p => ({ p, rs: rings(p.geometry!).map(r => r.map(tm)) }));
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (const { rs } of siteRings) for (const r of rs) for (const [x, y] of r) {
    bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y);
  }
  const pad = 8; // m
  const spanX = bx1 - bx0 + pad * 2, spanY = by1 - by0 + pad * 2;
  const mapW = MAP.x1 - MAP.x0, mapH = MAP.y1 - MAP.y0 - 30; // 아래쪽은 축척 막대·제목
  const need = Math.max((spanX * 1000) / mapW, (spanY * 1000) / mapH);
  const scale = SCALES.find(s => s >= need) ?? Math.ceil(need / 500) * 500;
  const k = 1000 / scale; // m → 용지 mm
  const cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;
  const mcx = (MAP.x0 + MAP.x1) / 2, mcy = (MAP.y0 + 30 + MAP.y1) / 2;
  const P = ([x, y]: [number, number]): Pt => [mcx + (x - cx) * k, mcy + (y - cy) * k];
  const ox = cx - mcx / k, oy = cy - mcy / k;

  // 주변 필지 (도면 영역으로 잘라서)
  const clipBox = { minx: MAP.x0, miny: MAP.y0, maxx: MAP.x1, maxy: MAP.y1 };
  for (const n of neighbors) {
    for (const r of rings(n.geometry)) {
      const pr = clipRing(r.map(c => P(tm(c))), clipBox) as Pt[];
      if (pr.length < 3) continue;
      line(pr, 0.13, "#9ca3af", "NEIGHBOR", true);
    }
    const r0 = rings(n.geometry)[0];
    if (r0) {
      const c = centroidOf(r0.map(c2 => P(tm(c2))));
      if (c && inBox(c, MAP, 6)) text(c[0], c[1], 2.4, n.jibun.replace(/\s+/g, ""), { ha: "center", color: "#9ca3af", layer: "NEIGHBOR_LABEL" });
    }
  }

  // 대상 필지
  for (const { p, rs } of siteRings) {
    for (const r of rs) line(r.map(P), 0.5, INK, "PARCEL", true);
    const main = rs.reduce((a, b) => (ringAreaPts(b) > ringAreaPts(a) ? b : a));
    const c = centroidOf(main.map(P));
    if (c) text(c[0], c[1], 3.6, `${p.jibun} ${p.landChar?.jimok ?? ""}`.trim(), { ha: "center", bold: true, color: "#334155", layer: "PARCEL_LABEL", halo: true });
  }

  // 배치 한계선
  if (layout.insetArea) {
    for (const r of rings(layout.insetArea.geometry as GeoGeometry)) line(r.map(c => P(tm(c))), 0.3, "#dc2626", "PV_INSET", true, [3, 1.5]);
  }

  // 모듈
  for (const b of layout.blocks) {
    for (const m of layoutModules(b, o)) {
      const pts = m.map(c => P(tm(c)));
      prims.push({ k: "fill", rings: [pts], color: BLUE, layer: "PV_MODULE_FILL" });
      line(pts, 0.05, "#c7d2fe", "PV_MODULE", true);
    }
  }

  // 구역 이름 + 앞뒤 간격 치수 (구역마다 한 곳)
  for (const z of layout.zones) {
    const bs = layout.blocks.filter(b => b.zone === z.index);
    if (!bs.length) continue;
    const rowsMap = new Map<number, typeof bs>();
    for (const b of bs) rowsMap.set(b.row, [...(rowsMap.get(b.row) ?? []), b]);
    const top = bs.reduce((a, b) => (b.row > a.row || (b.row === a.row && b.ring[0][0] < a.ring[0][0]) ? b : a));
    const [tx, ty] = P(tm(top.ring[3]));
    if (layout.zones.length > 1) text(tx, ty + 4, 5, `${String.fromCharCode(65 + z.index)}구역`, { bold: true, color: NAVY, va: "bottom", layer: "PV_NOTE" });

    // 치수: 이웃한 두 줄에서 x 가 겹치는 블록 쌍 (가운데 줄 근처)
    const rowIds = [...rowsMap.keys()].sort((a, b) => a - b);
    const mid = Math.floor(rowIds.length / 2);
    const order = rowIds.map((_, i) => i).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
    for (const i of order) {
      const r0 = rowsMap.get(rowIds[i]), r1 = rowsMap.get(rowIds[i + 1]);
      if (!r0 || !r1 || rowIds[i + 1] !== rowIds[i] + 1) continue;
      const a = r0.find(b0 => r1.some(b1 => Math.abs(b1.ring[0][0] - b0.ring[0][0]) < (b0.ring[1][0] - b0.ring[0][0]) * 0.5));
      if (!a) continue;
      const b = r1.find(b1 => Math.abs(b1.ring[0][0] - a.ring[0][0]) < (a.ring[1][0] - a.ring[0][0]) * 0.5)!;
      const pa = P(tm(a.ring[0])), pb = P(tm(b.ring[0]));
      const x = Math.min(pa[0], pb[0]) - 3;
      const pitchMm = Math.round(((pb[1] - pa[1]) / k) * 1000 / 10) * 10;
      dimension(x, pa[1], pb[1], fmt(pitchMm));
      break;
    }
  }

  function dimension(x: number, y0: number, y1: number, label: string) {
    const c = "#b45309";
    line([[x, y0], [x, y1]], 0.18, c, "PV_DIM");
    for (const y of [y0, y1]) {
      line([[x - 1.4, y - 1.4], [x + 1.4, y + 1.4]], 0.25, c, "PV_DIM");
      line([[x - 2, y], [x + 4, y]], 0.13, c, "PV_DIM");
    }
    text(x - 1.6, (y0 + y1) / 2, 2.6, label, { ha: "center", va: "bottom", rot: 90, color: c, bold: true, layer: "PV_DIM", halo: true });
  }

  // 방위표 (도면 영역 왼쪽 위)
  {
    const nx = MAP.x0 + 14, ny = MAP.y1 - 20, r = 9;
    line(circlePts(nx, ny, r), 0.25, INK, "SHEET_NORTH", true);
    prims.push({ k: "fill", rings: [[[nx, ny + r + 3], [nx - 4.2, ny - r * 0.55], [nx, ny - r * 0.15]]], color: "#dc2626", layer: "SHEET_NORTH" });
    prims.push({ k: "fill", rings: [[[nx, ny + r + 3], [nx, ny - r * 0.15], [nx + 4.2, ny - r * 0.55]]], color: INK, layer: "SHEET_NORTH" });
    text(nx, ny + r + 5, 5, "N", { ha: "center", va: "bottom", bold: true, font: "romans", layer: "SHEET_NORTH" });
  }

  // 축척 막대 + 도면 제목 (도면 영역 아래)
  {
    const nice = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
    const segM = nice.find(m => m * k * 5 >= 60) ?? 1000;
    const sx = MAP.x0 + 4, sy = MAP.y0 + 8, seg = segM * k;
    for (let i = 0; i < 5; i++) {
      const x0 = sx + i * seg;
      if (i % 2 === 0) rect(x0, sy, x0 + seg, sy + 2.2, INK, "SHEET_SCALE");
      line([[x0, sy], [x0 + seg, sy], [x0 + seg, sy + 2.2], [x0, sy + 2.2]], 0.15, INK, "SHEET_SCALE", true);
      text(x0, sy + 3.6, 2.6, `${i * segM}`, { ha: "center", va: "bottom", font: "romans", layer: "SHEET_SCALE" });
    }
    text(sx + 5 * seg, sy + 3.6, 2.6, `${5 * segM}m`, { ha: "center", va: "bottom", font: "romans", layer: "SHEET_SCALE" });
    const tx = (MAP.x0 + MAP.x1) / 2;
    text(tx, MAP.y0 + 10, 7, "모듈 배치도", { ha: "center", bold: true, layer: "SHEET_TITLE" });
    line([[tx - 30, MAP.y0 + 5.2], [tx + 30, MAP.y0 + 5.2]], 0.5, INK, "SHEET_TITLE");
    line([[tx - 30, MAP.y0 + 4.2], [tx + 30, MAP.y0 + 4.2]], 0.15, INK, "SHEET_TITLE");
    text(tx, MAP.y0 + 1.2, 3, `SCALE  A1 1/${fmt(scale)}  ·  A3 1/${fmt(scale * 2)}`, { ha: "center", va: "middle", color: SUB, font: "romans", layer: "SHEET_TITLE" });
  }

  // ── 2) 오른쪽 정보 패널 ──
  line([[PANEL_X, AREA.y0], [PANEL_X, AREA.y1]], 0.35, INK, "SHEET_TABLE");
  const px0 = PANEL_X + 8, px1 = AREA.x1 - 8, pw = px1 - px0;
  let y = AREA.y1 - 8;

  // 머리말 (남색 띠)
  const headH = 44;
  rect(px0, y - headH, px1, y, NAVY, "SHEET_HEAD");
  text(px0 + 7, y - 9, 3, "PV MODULE ARRAY LAYOUT", { color: "#7dd3fc", font: "romans", layer: "SHEET_HEAD" });
  text(px0 + 7, y - 21, 9, input.stationName, { color: "#ffffff", bold: true, layer: "SHEET_HEAD" });
  text(px0 + 7, y - 34, 4, `모듈 배치도  ·  ${dateStr}`, { color: "#cbd5e1", layer: "SHEET_HEAD" });
  y -= headH;

  // 총 발전용량 강조
  const capH = 30;
  rect(px0, y - capH, px1, y, LIGHT, "SHEET_HEAD");
  line([[px0, y - capH], [px1, y - capH]], 0.35, NAVY, "SHEET_HEAD");
  text(px0 + 7, y - 9, 3.6, "총 발전용량 (DC)", { color: SUB, layer: "SHEET_HEAD" });
  text(px1 - 7, y - 19.5, 12, `${fmt(layout.kw, 2)} kW`, { ha: "right", bold: true, color: NAVY, layer: "SHEET_HEAD" });
  y -= capH + 9;

  const inv = inverterMix(layout.kw);
  const invText = inv
    ? [inv.n125 && `125kW × ${inv.n125}대`, inv.n60 && `60kW × ${inv.n60}대`, inv.n50 && `50kW × ${inv.n50}대`].filter(Boolean).join(" + ")
    : "-";
  const perBlock = o.rows * o.cols;
  const pitches = layout.zones.flatMap(z => [z.pitchMin, z.pitchMax]).filter(Boolean);
  const pitchText = pitches.length
    ? Math.min(...pitches) === Math.max(...pitches)
      ? `${fmt(pitches[0])} mm`
      : `${fmt(Math.min(...pitches))} ~ ${fmt(Math.max(...pitches))} mm`
    : "-";

  const section = (title: string) => {
    text(px0, y, 4.4, title, { bold: true, color: NAVY, layer: "SHEET_TABLE" });
    y -= 4;
    line([[px0, y], [px1, y]], 0.5, NAVY, "SHEET_TABLE");
  };

  section("발전소 개요");
  const rowH = 9.2, labW = 40;
  const rows: [string, string][] = [
    ["설치 위치", input.location],
    ["모듈 규격", `${o.module.label}  (${fmt(o.module.length)} × ${fmt(o.module.width)} mm)`],
    ["모듈 총 수량", `${fmt(layout.modules)} 장`],
    ["모듈 구성", `${perBlock}직렬 × ${fmt(layout.blocks.length)}병렬 = ${fmt(layout.modules)}장`],
    ["인버터 구성", inv ? `${invText}  (${fmt(inv.total)}kW)` : "-"],
    ["어레이 구성", `${o.rows}단 × ${o.cols}열 = ${perBlock}장 / 블록 (세로 배치)`],
    ["모듈 각도 · 방위", `${o.tilt}° · 정남향 (방위각 180°)`],
    ["앞뒤 간격", `${pitchText}  (남측 끝 기준)`],
    ["블록 좌우 간격", `${fmt(o.blockGap)} mm`],
  ];
  for (const [lab, val] of rows) {
    rect(px0, y - rowH, px0 + labW, y, LIGHT, "SHEET_TABLE");
    text(px0 + 3, y - rowH / 2, 3.5, lab, { color: SUB, layer: "SHEET_TABLE" });
    text(px0 + labW + 3, y - rowH / 2, 3.6, val, { layer: "SHEET_TABLE", bold: lab === "모듈 구성" });
    y -= rowH;
    line([[px0, y], [px1, y]], 0.12, RULE, "SHEET_TABLE");
  }
  y -= 10;

  // 구역별 수량
  section("구역별 수량");
  const cols = [
    { t: "구역", w: 0.14 },
    { t: "블록", w: 0.16 },
    { t: "모듈(장)", w: 0.2 },
    { t: "용량(kW)", w: 0.24 },
    { t: "앞뒤 간격(mm)", w: 0.26 },
  ];
  const th = 8;
  rect(px0, y - th, px1, y, LIGHT, "SHEET_TABLE");
  let cx0 = px0;
  for (const c of cols) {
    text(cx0 + (c.w * pw) / 2, y - th / 2, 3.2, c.t, { ha: "center", color: SUB, layer: "SHEET_TABLE" });
    cx0 += c.w * pw;
  }
  y -= th;
  const zoneRows = layout.zones.filter(z => z.blocks > 0);
  for (const z of [...zoneRows, null]) {
    const isTotal = z === null;
    const vals = isTotal
      ? ["합계", fmt(layout.blocks.length), fmt(layout.modules), fmt(layout.kw, 2), ""]
      : [
          String.fromCharCode(65 + z.index),
          fmt(z.blocks),
          fmt(z.blocks * perBlock),
          fmt((z.blocks * perBlock * o.module.watt) / 1000, 2),
          z.pitchMin === z.pitchMax ? fmt(z.pitchMin) : `${fmt(z.pitchMin)}~${fmt(z.pitchMax)}`,
        ];
    if (isTotal) line([[px0, y], [px1, y]], 0.35, INK, "SHEET_TABLE");
    let x0 = px0;
    vals.forEach((v, i) => {
      text(x0 + (cols[i].w * pw) / 2, y - 4, 3.4, v, { ha: "center", bold: isTotal, layer: "SHEET_TABLE" });
      x0 += cols[i].w * pw;
    });
    y -= 8;
    line([[px0, y], [px1, y]], 0.12, RULE, "SHEET_TABLE");
  }
  y -= 10;

  // 어레이 상세 (평면 1블록 + 두 줄 단면)
  section("어레이 상세");
  {
    const g = blockGeometry(o);
    const DIM = "#b45309";
    const hdim = (x0: number, x1: number, yy: number, label: string) => {
      line([[x0, yy], [x1, yy]], 0.15, DIM, "SHEET_DETAIL");
      for (const x of [x0, x1]) {
        line([[x - 1, yy - 1], [x + 1, yy + 1]], 0.22, DIM, "SHEET_DETAIL");
        line([[x, yy - 2], [x, yy + 2]], 0.12, DIM, "SHEET_DETAIL");
      }
      text((x0 + x1) / 2, yy + 1, 2.8, label, { ha: "center", va: "bottom", color: DIM, layer: "SHEET_DETAIL" });
    };
    const vdim = (xx: number, y0: number, y1: number, label: string) => {
      line([[xx, y0], [xx, y1]], 0.15, DIM, "SHEET_DETAIL");
      for (const yy of [y0, y1]) {
        line([[xx - 1, yy - 1], [xx + 1, yy + 1]], 0.22, DIM, "SHEET_DETAIL");
        line([[xx - 2, yy], [xx + 2, yy]], 0.12, DIM, "SHEET_DETAIL");
      }
      text(xx + 2, (y0 + y1) / 2, 2.8, label, { va: "middle", color: DIM, layer: "SHEET_DETAIL" });
    };

    // 평면
    y -= 8;
    text(px0, y, 3.2, `평면 — 1블록 ${perBlock}장 (${o.rows}단 × ${o.cols}열)`, { color: SUB, bold: true, layer: "SHEET_DETAIL" });
    const f = Math.min(118 / g.W, 60 / g.d);
    const bw = g.W * f, bd = g.d * f;
    const bx = px0 + 6, byTop = y - 6, by0 = byTop - bd;
    const gap = (o.innerGap / 1000) * f;
    const mw = (bw - gap * (o.cols - 1)) / o.cols, md = (bd - gap * (o.rows - 1)) / o.rows;
    for (let r = 0; r < o.rows; r++)
      for (let c = 0; c < o.cols; c++) {
        const x0 = bx + c * (mw + gap), y0 = by0 + r * (md + gap);
        rect(x0, y0, x0 + mw, y0 + md, BLUE, "SHEET_DETAIL");
        line([[x0, y0], [x0 + mw, y0], [x0 + mw, y0 + md], [x0, y0 + md]], 0.1, "#c7d2fe", "SHEET_DETAIL", true);
      }
    hdim(bx, bx + bw, by0 - 7, `${fmt(g.W * 1000)}`);
    vdim(bx + bw + 5, by0, byTop, `${fmt(g.d * 1000)}`);
    text(bx + bw + 5, by0 - 4, 2.4, `(경사길이 ${fmt(g.L * 1000)})`, { color: SUB, layer: "SHEET_DETAIL" });
    y = by0 - 16;

    // 단면: 남(왼쪽) → 북(오른쪽), 계획면 경사 반영
    const z0 = layout.zones.find(z => z.blocks > 0);
    const pitch = (z0?.pitchMin ?? 0) / 1000;
    const beta = o.terrain === "plane" ? z0?.planeNs ?? 0 : 0;
    text(px0, y, 3.2, `단면 — 앞뒤 간격 (남측 끝 기준)${beta ? `, 지반 ${beta >= 0 ? "역경사" : "남향"} ${Math.abs(beta).toFixed(1)}°` : ""}`, { color: SUB, bold: true, layer: "SHEET_DETAIL" });
    const clear = 1.0; // 앞쪽 지상고 (개념)
    const spanM = pitch + g.d + 1.2;
    const fs = Math.min(150 / spanM, 12);
    const sx0 = px0 + 10, groundY = y - 36;
    const gy = (xm: number) => groundY - Math.tan((beta * Math.PI) / 180) * xm * fs; // 북쪽으로 내려감 (+)
    line([[sx0 - 4, gy(-4 / fs)], [sx0 + spanM * fs, gy(spanM)]], 0.3, INK, "SHEET_DETAIL");
    for (let i = 0; i < Math.ceil(spanM * fs / 4); i++) {
      const xx = sx0 + i * 4;
      line([[xx, gy((xx - sx0) / fs)], [xx - 2, gy((xx - sx0) / fs) - 2]], 0.1, SUB, "SHEET_DETAIL");
    }
    const rows2: [number, number][][] = [];
    for (const off of [0, pitch]) {
      const fx = sx0 + off * fs, fy = gy(off) + clear * fs;
      const rx = fx + g.d * fs, ry = fy + g.h * fs;
      rows2.push([[fx, fy], [rx, ry]]);
      line([[fx, fy], [rx, ry]], 1.1, BLUE, "SHEET_DETAIL");
      line([[fx + 1, gy(off)], [fx + 1, fy]], 0.25, SUB, "SHEET_DETAIL");
      line([[rx - 1, gy(off + g.d)], [rx - 1, ry]], 0.25, SUB, "SHEET_DETAIL");
    }
    // 태양 광선: 앞줄 뒤쪽 끝 → 뒷줄 앞쪽 끝
    const [, top1] = rows2[0], [bot2] = rows2[1];
    const sun = (o.sunAlt * Math.PI) / 180;
    const rayLen = (top1[1] - bot2[1]) / Math.tan(sun);
    line([[top1[0] - 14, top1[1] + 14 * Math.tan(sun)], [top1[0] + rayLen, bot2[1]]], 0.2, "#f59e0b", "SHEET_DETAIL", false, [2, 1]);
    text(top1[0] + rayLen * 0.5 + 2, (top1[1] + bot2[1]) / 2 + 1.5, 2.6, `태양 고도 ${o.sunAlt}°`, { color: "#b45309", va: "bottom", layer: "SHEET_DETAIL" });
    text(rows2[0][0][0] + 3, rows2[0][0][1] + 4, 2.6, `${o.tilt}°`, { color: BLUE, bold: true, va: "bottom", layer: "SHEET_DETAIL" });
    hdim(rows2[0][0][0], rows2[1][0][0], gy(pitch + g.d) - 9, `${fmt(pitch * 1000)}`);
    text(sx0 - 6, gy(-6 / fs) - 4, 2.6, "남 S", { color: SUB, layer: "SHEET_DETAIL" });
    text(sx0 + spanM * fs, gy(spanM) + 3, 2.6, "북 N", { ha: "right", color: SUB, layer: "SHEET_DETAIL" });
    y = gy(pitch + g.d) - 20;
  }

  // 범례
  section("범  례");
  y -= 3;
  const legend: [string, (lx: number, ly: number) => void][] = [
    ["태양광 모듈", (lx, ly) => rect(lx, ly - 2, lx + 14, ly + 2, BLUE, "SHEET_LEGEND")],
    [`배치 한계선 (경계 안쪽 ${o.inset}m)`, (lx, ly) => line([[lx, ly], [lx + 14, ly]], 0.3, "#dc2626", "SHEET_LEGEND", false, [3, 1.5])],
    ["대상 필지 경계", (lx, ly) => line([[lx, ly], [lx + 14, ly]], 0.5, INK, "SHEET_LEGEND")],
    ["주변 필지", (lx, ly) => line([[lx, ly], [lx + 14, ly]], 0.13, "#9ca3af", "SHEET_LEGEND")],
  ];
  const colW = pw / 2;
  legend.forEach(([lab, draw], i) => {
    const lx = px0 + (i % 2) * colW, ly = y - Math.floor(i / 2) * 8;
    draw(lx, ly);
    text(lx + 18, ly, 3.3, lab, { layer: "SHEET_LEGEND" });
  });
  y -= Math.ceil(legend.length / 2) * 8 + 8;

  // 설계 조건 — 패널 아래쪽에 붙임
  {
    const lines = 5 + 2; // 대략 줄 수 (줄바꿈 여유)
    const need = 4 + 2 + lines * 6.4;
    y = Math.min(y, AREA.y0 + 8 + need);
  }
  section("설계 조건");
  y -= 2;
  const notes = [
    `그림자 기준: 설계 태양 고도 ${o.sunAlt}°에서 앞줄 그림자가 뒷줄에 닿지 않는 간격 (${fmt(o.pitchStep)}mm 단위 올림)`,
    `지형 처리: ${TERRAIN_MODE_LABEL[o.terrain]}` +
      (o.terrain === "plane"
        ? ` — ${layout.zones
            .filter(z => z.planeNs !== undefined)
            .map(z => `${layout.zones.length > 1 ? `${String.fromCharCode(65 + z.index)} ` : ""}남북 ${z.planeNs! >= 0 ? "역경사" : "남향"} ${Math.abs(z.planeNs!).toFixed(1)}°`)
            .join(", ")}`
        : ""),
    `원지형 남북 역경사 ${o.reverseLimit}° 이상 구간은 배치 제외 (약 10m 범위 평균)`,
    `표고 자료: ${layout.precise ? "국토지리정보원 1:5,000 등고선 기반 정밀 표고" : "30m 지형자료"}`,
    "본 도면은 사업 검토용 자동 배치도로, 실시설계 시 현황 측량 기준으로 재검토 필요",
  ];
  for (const nt of notes) {
    for (const ln of wrap(nt, 46)) {
      text(px0 + 2, y - 3, 3, ln, { color: SUB, layer: "SHEET_NOTE" });
      y -= 5.2;
    }
    y -= 1.2;
  }

  // ── 3) 회사 도각 + 표제란 채우기 ──
  const tb = titleBlock as unknown as TitleBlockJson;
  for (const l of tb.lines) prims.push({ k: "line", pts: [[l[0], l[1]], [l[2], l[3]]], w: l[4], color: l[5], aci: l[6], layer: "TITLE" });
  for (const p of tb.polys) prims.push({ k: "line", pts: p.pts as Pt[], w: p.w > 0 ? p.w : p.lw, color: p.color, aci: p.aci, closed: p.closed, layer: "TITLE" });
  for (const f of tb.fills) prims.push({ k: "fill", rings: f.rings as Pt[][], tris: f.tris, color: f.color, aci: f.aci, layer: "TITLE" });
  for (const t of tb.texts)
    prims.push({ k: "text", x: t.x, y: t.y, h: t.h, t: t.t, ha: t.ha, va: t.va, color: t.color, aci: t.aci, font: t.font, rot: t.rot, layer: "TITLE" });

  const cell = (x0: number, x1: number, y0: number, y1: number, t: string, h = 3.6, bold = false) =>
    text((x0 + x1) / 2, (y0 + y1) / 2, h, t, { ha: "center", bold, layer: "TITLE_TEXT" });
  cell(650.9, 753, 33.5, 45.1, input.stationName, 4, true);
  cell(650.9, 753, 21.9, 33.5, "모듈 배치도", 4, true);
  cell(650.9, 753, 10.4, 21.9, "0");
  cell(778.5, 830.6, 33.5, 45.1, `1/${fmt(scale)}`);
  cell(778.5, 830.6, 21.9, 33.5, "A-01", 4, true);
  cell(778.5, 830.6, 10.4, 21.9, dateStr);
  cell(301.6, 328.7, 19.5, 25.7, "0", 3.2);
  cell(328.7, 355.8, 19.5, 25.7, dateStr, 3);
  cell(355.8, 462.0, 19.5, 25.7, "최초 작성 (자동 배치)", 3.2);

  return { w: W, h: H, prims, scale, zone, ox, oy, stationName: input.stationName };
}

interface TitleBlockJson {
  lines: [number, number, number, number, number, string, number][];
  polys: { pts: number[][]; closed: boolean; w: number; lw: number; color: string; aci: number }[];
  fills: { rings: number[][][]; tris: number[][]; color: string; aci: number }[];
  texts: { x: number; y: number; h: number; rot: number; ha: "left" | "center" | "right"; va: "baseline" | "bottom" | "middle" | "top"; t: string; font: "korean" | "romans"; color: string; aci: number }[];
}

function circlePts(cx: number, cy: number, r: number): Pt[] {
  return Array.from({ length: 48 }, (_, i) => [cx + r * Math.cos((i / 48) * Math.PI * 2), cy + r * Math.sin((i / 48) * Math.PI * 2)] as Pt);
}

function ringAreaPts(r: [number, number][]) {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return Math.abs(a / 2);
}

function centroidOf(r: Pt[]): Pt | null {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const f = r[j][0] * r[i][1] - r[i][0] * r[j][1];
    a += f;
    cx += (r[j][0] + r[i][0]) * f;
    cy += (r[j][1] + r[i][1]) * f;
  }
  if (Math.abs(a) < 1e-9) return null;
  return [cx / (3 * a), cy / (3 * a)];
}

function inBox(p: Pt, b: { x0: number; y0: number; x1: number; y1: number }, m: number) {
  return p[0] > b.x0 + m && p[0] < b.x1 - m && p[1] > b.y0 + m && p[1] < b.y1 - m;
}

/** 글자 수 기준 줄바꿈 (한글 1, 영숫자 0.55 폭) */
function wrap(s: string, max: number): string[] {
  const out: string[] = [];
  let cur = "", w = 0;
  for (const word of s.split(/(\s+)/)) {
    const ww = [...word].reduce((a, ch) => a + (/[ㄱ-힝]/.test(ch) ? 1 : 0.55), 0);
    if (w + ww > max && cur.trim()) {
      out.push(cur.trim());
      cur = "";
      w = 0;
    }
    cur += word;
    w += ww;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
