// 모듈 배치도(Sheet) 출력: PDF(A3, 캔버스 래스터) · DXF(R12, 도면 영역 = 실제 TM 좌표)

import { DxfWriter, dxfText } from "./dxf";
import { SHEET_MAP_REGION, type Prim, type Sheet } from "./sheet";

// ── 캔버스 ──
const KOREAN_FONT = '"Pretendard Variable", Pretendard, "Malgun Gothic", sans-serif';
const ROMAN_FONT = '"Segoe UI", Arial, sans-serif';

/** pxPerMm: A1 용지 1mm 당 픽셀 */
export function renderSheetCanvas(sheet: Sheet, pxPerMm: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.round(sheet.w * pxPerMm);
  c.height = Math.round(sheet.h * pxPerMm);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, c.width, c.height);
  const X = (x: number) => x * pxPerMm;
  const Y = (y: number) => (sheet.h - y) * pxPerMm;
  ctx.lineJoin = "round";
  ctx.lineCap = "butt";

  // 채움 → 선 → 글자 순서 (모듈 채움 위에 모듈 선이 보이도록 같은 층 안에서는 원래 순서 유지)
  const order = (p: Prim) => (p.k === "text" ? 2 : 0);
  const prims = [...sheet.prims].map((p, i) => ({ p, i })).sort((a, b) => order(a.p) - order(b.p) || a.i - b.i);

  for (const { p } of prims) {
    if (p.k === "module") {
      ctx.beginPath();
      p.pts.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
      ctx.closePath();
      ctx.fillStyle = "#1e3a8a";
      ctx.fill();
      ctx.strokeStyle = "#c7d2fe";
      ctx.lineWidth = Math.max(0.5, 0.05 * pxPerMm);
      ctx.setLineDash([]);
      ctx.stroke();
    } else if (p.k === "fill") {
      ctx.beginPath();
      for (const r of p.rings) {
        r.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
        ctx.closePath();
      }
      ctx.fillStyle = p.color;
      ctx.fill("evenodd");
    } else if (p.k === "line") {
      if (p.pts.length < 2) continue;
      ctx.beginPath();
      p.pts.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
      if (p.closed) ctx.closePath();
      ctx.strokeStyle = p.color;
      ctx.lineWidth = Math.max(0.5, p.w * pxPerMm);
      ctx.setLineDash(p.dash ? p.dash.map(d => d * pxPerMm) : []);
      ctx.stroke();
    } else {
      const size = p.h * pxPerMm * (p.font === "romans" ? 1.38 : 1.3);
      ctx.save();
      ctx.translate(X(p.x), Y(p.y));
      if (p.rot) ctx.rotate((-p.rot * Math.PI) / 180);
      ctx.font = `${p.bold ? 700 : 500} ${size}px ${p.font === "romans" ? ROMAN_FONT : KOREAN_FONT}`;
      ctx.textAlign = p.ha;
      ctx.textBaseline = p.va === "middle" ? "middle" : p.va === "top" ? "top" : "alphabetic";
      if (p.halo) {
        ctx.strokeStyle = "rgba(255,255,255,0.92)";
        ctx.lineWidth = size * 0.28;
        ctx.lineJoin = "round";
        ctx.strokeText(p.t, 0, 0);
      }
      ctx.fillStyle = p.color;
      ctx.fillText(p.t, 0, 0);
      ctx.restore();
    }
  }
  ctx.setLineDash([]);
  return c;
}

/** A3 가로 PDF로 저장 (도각 비율 유지, 가운데 정렬) */
export async function saveSheetPdf(sheet: Sheet, fileName: string, dpi = 300) {
  await Promise.all([
    document.fonts.load(`500 20px "Pretendard Variable"`),
    document.fonts.load(`700 20px "Pretendard Variable"`),
  ]).catch(() => {});
  const PW = 420, PH = 297;
  const fit = Math.min(PW / sheet.w, PH / sheet.h);
  const canvas = renderSheetCanvas(sheet, (fit * dpi) / 25.4);
  const { default: jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a3", compress: true });
  const w = sheet.w * fit, h = sheet.h * fit;
  pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", (PW - w) / 2, (PH - h) / 2, w, h, undefined, "FAST");
  pdf.setProperties({ title: `${sheet.stationName} 모듈 배치도` });
  pdf.save(fileName);
}

/** 도각 없이 배치도 영역만 (사업제안서 삽입용, JPEG data URL — localStorage 용량 고려) */
export function sheetMapImage(sheet: Sheet, widthPx = 1600, quality = 0.88): string {
  const r = SHEET_MAP_REGION;
  const k = widthPx / (r.x1 - r.x0);
  const full = renderSheetCanvas(sheet, k);
  const c = document.createElement("canvas");
  c.width = Math.round((r.x1 - r.x0) * k);
  c.height = Math.round((r.y1 - r.y0) * k);
  c.getContext("2d")!.drawImage(full, r.x0 * k, (sheet.h - r.y1) * k, c.width, c.height, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", quality);
}

/** 미리보기 이미지 (data URL) */
export function sheetPreview(sheet: Sheet, widthPx = 1400): string {
  return renderSheetCanvas(sheet, widthPx / sheet.w).toDataURL("image/png");
}

// ── DXF ──
// 색: 지정한 ACI(도각 원본) 우선, 없으면 대표색 대응
const HEX_ACI: Record<string, number> = {
  "#111827": 7, "#000000": 7, "#ffffff": 255, "#0b1b33": 176, "#1e3a8a": 176, "#dc2626": 1, "#9ca3af": 8,
  "#c7d2fe": 9, "#eef2f7": 254, "#475569": 8, "#334155": 8, "#b45309": 30, "#7dd3fc": 4, "#cbd5e1": 9, "#94a3b8": 9,
};
const aciOf = (p: Exclude<Prim, { k: "module" }>) => p.aci ?? HEX_ACI[p.color.toLowerCase()] ?? 7;

/** CAD에서 남기는 채움 (나머지 표 배경·범례·상세도 채움은 수정 편의상 생략) */
const DXF_FILL_LAYERS = new Set(["TITLE", "SHEET_HEAD", "SHEET_NORTH", "SHEET_SCALE"]);

export interface SheetDxfOptions {
  /** 모듈 블록 안에 색 채움 (기본: 외곽선만) */
  fillModules?: boolean;
}

export function buildSheetDxf(sheet: Sheet, opt: SheetDxfOptions = {}): string {
  const s = sheet.scale / 1000; // 용지 mm → m
  const tx = (x: number) => sheet.ox + x * s;
  const ty = (y: number) => sheet.oy + y * s;
  const layers = [...new Set(sheet.prims.map(p => p.layer))];
  const w = new DxfWriter();

  w.g(0, "SECTION"); w.g(2, "HEADER");
  w.g(9, "$ACADVER"); w.g(1, "AC1009");
  w.g(9, "$INSBASE"); w.g(10, 0); w.g(20, 0); w.g(30, 0);
  w.g(9, "$EXTMIN"); w.g(10, tx(0)); w.g(20, ty(0)); w.g(30, 0);
  w.g(9, "$EXTMAX"); w.g(10, tx(sheet.w)); w.g(20, ty(sheet.h)); w.g(30, 0);
  w.g(9, "$LIMMIN"); w.g(10, tx(0)); w.g(20, ty(0));
  w.g(9, "$LIMMAX"); w.g(10, tx(sheet.w)); w.g(20, ty(sheet.h));
  w.g(9, "$LTSCALE"); w.g(40, s);
  w.g(9, "$DWGCODEPAGE"); w.g(3, "ANSI_949");
  w.g(0, "ENDSEC");

  w.g(0, "SECTION"); w.g(2, "TABLES");
  w.g(0, "TABLE"); w.g(2, "LTYPE"); w.g(70, 2);
  w.g(0, "LTYPE"); w.g(2, "CONTINUOUS"); w.g(70, 0); w.g(3, "Solid line"); w.g(72, 65); w.g(73, 0); w.g(40, 0);
  w.g(0, "LTYPE"); w.g(2, "DASHED"); w.g(70, 0); w.g(3, "__ __ __"); w.g(72, 65); w.g(73, 2); w.g(40, 4.5); w.g(49, 3); w.g(49, -1.5);
  w.g(0, "ENDTAB");
  w.g(0, "TABLE"); w.g(2, "LAYER"); w.g(70, layers.length + 1);
  w.g(0, "LAYER"); w.g(2, "0"); w.g(70, 0); w.g(62, 7); w.g(6, "CONTINUOUS");
  for (const l of layers) { w.g(0, "LAYER"); w.g(2, l); w.g(70, 0); w.g(62, 7); w.g(6, "CONTINUOUS"); }
  w.g(0, "ENDTAB");
  w.g(0, "TABLE"); w.g(2, "STYLE"); w.g(70, 2);
  w.g(0, "STYLE"); w.g(2, "KOREAN"); w.g(70, 0); w.g(40, 0); w.g(41, 1); w.g(50, 0); w.g(71, 0); w.g(42, 2.5); w.g(3, "malgun.ttf"); w.g(4, "");
  w.g(0, "STYLE"); w.g(2, "ROMANS"); w.g(70, 0); w.g(40, 0); w.g(41, 1); w.g(50, 0); w.g(71, 0); w.g(42, 2.5); w.g(3, "romans.shx"); w.g(4, "");
  w.g(0, "ENDTAB");
  w.g(0, "ENDSEC");

  // 모듈 블록: 기준점 = 남서 모서리, 실제 크기(m) — 1장 = INSERT 1개
  const mw = sheet.module.w, md = sheet.module.d;
  w.g(0, "SECTION"); w.g(2, "BLOCKS");
  w.g(0, "BLOCK"); w.g(8, "0"); w.g(2, sheet.module.name); w.g(70, 0); w.g(10, 0); w.g(20, 0); w.g(30, 0); w.g(3, sheet.module.name);
  if (opt.fillModules) {
    for (const [a, b, c] of [[[0, 0], [mw, 0], [mw, md]], [[0, 0], [mw, md], [0, md]]]) {
      w.g(0, "SOLID"); w.g(8, "0"); w.g(62, 176);
      w.g(10, a[0]); w.g(20, a[1]); w.g(30, 0);
      w.g(11, b[0]); w.g(21, b[1]); w.g(31, 0);
      w.g(12, c[0]); w.g(22, c[1]); w.g(32, 0);
      w.g(13, c[0]); w.g(23, c[1]); w.g(33, 0);
    }
  }
  // 색 BYBLOCK(0): 넣은 INSERT의 색을 따름
  w.g(0, "POLYLINE"); w.g(8, "0"); w.g(62, 0); w.g(66, 1); w.g(10, 0); w.g(20, 0); w.g(30, 0); w.g(70, 1);
  for (const [x, y] of [[0, 0], [mw, 0], [mw, md], [0, md]]) { w.g(0, "VERTEX"); w.g(8, "0"); w.g(10, x); w.g(20, y); w.g(30, 0); }
  w.g(0, "SEQEND"); w.g(8, "0");
  w.g(0, "ENDBLK"); w.g(8, "0");
  w.g(0, "ENDSEC");

  w.g(0, "SECTION"); w.g(2, "ENTITIES");
  const solid = (a: number[], b: number[], c: number[], layer: string, aci: number) => {
    w.g(0, "SOLID"); w.g(8, layer); w.g(62, aci);
    w.g(10, tx(a[0])); w.g(20, ty(a[1])); w.g(30, 0);
    w.g(11, tx(b[0])); w.g(21, ty(b[1])); w.g(31, 0);
    w.g(12, tx(c[0])); w.g(22, ty(c[1])); w.g(32, 0);
    w.g(13, tx(c[0])); w.g(23, ty(c[1])); w.g(33, 0);
  };
  for (const p of sheet.prims) {
    if (p.k === "module") {
      const [sw, se] = p.pts;
      const rot = (Math.atan2(se[1] - sw[1], se[0] - sw[0]) * 180) / Math.PI;
      w.g(0, "INSERT"); w.g(8, p.layer); w.g(62, 5); w.g(2, sheet.module.name);
      w.g(10, tx(sw[0])); w.g(20, ty(sw[1])); w.g(30, 0);
      if (Math.abs(rot) > 0.05) w.g(50, rot); // 도북 정렬 오차(0.001° 수준)는 0으로
      continue;
    }
    const aci = aciOf(p);
    if (p.k === "fill") {
      if (!DXF_FILL_LAYERS.has(p.layer)) continue;
      if (p.tris?.length) for (const t of p.tris) solid([t[0], t[1]], [t[2], t[3]], [t[4], t[5]], p.layer, aci);
      else {
        // 볼록 다각형(사각형·화살표) — 부채꼴 분할
        const r = p.rings[0];
        for (let i = 1; i + 1 < r.length; i++) solid(r[0], r[i], r[i + 1], p.layer, aci);
      }
    } else if (p.k === "line") {
      const pts = p.closed && p.pts.length > 2 && p.pts[0][0] === p.pts[p.pts.length - 1][0] && p.pts[0][1] === p.pts[p.pts.length - 1][1] ? p.pts.slice(0, -1) : p.pts;
      if (pts.length < 2) continue;
      w.g(0, "POLYLINE"); w.g(8, p.layer); w.g(62, aci);
      if (p.dash) w.g(6, "DASHED");
      w.g(66, 1); w.g(10, 0); w.g(20, 0); w.g(30, 0); w.g(70, p.closed ? 1 : 0);
      // 굵은 도곽선만 폭 지정 (나머지는 출력 선 굵기로)
      if (p.w >= 1) { w.g(40, p.w * s); w.g(41, p.w * s); }
      for (const [x, y] of pts) { w.g(0, "VERTEX"); w.g(8, p.layer); w.g(10, tx(x)); w.g(20, ty(y)); w.g(30, 0); }
      w.g(0, "SEQEND"); w.g(8, p.layer);
    } else {
      const h = p.h * s;
      const x = tx(p.x), y = ty(p.y);
      w.g(0, "TEXT"); w.g(8, p.layer); w.g(62, aci); w.g(7, p.font === "romans" ? "ROMANS" : "KOREAN");
      w.g(10, x); w.g(20, y); w.g(30, 0); w.g(40, h); w.g(1, dxfText(p.t));
      if (p.rot) w.g(50, p.rot);
      const ha = p.ha === "center" ? 1 : p.ha === "right" ? 2 : 0;
      const va = p.va === "middle" ? 2 : p.va === "top" ? 3 : p.va === "bottom" ? 1 : 0;
      if (ha || va) { w.g(72, ha); w.g(73, va); w.g(11, x); w.g(21, y); w.g(31, 0); }
    }
  }
  w.g(0, "ENDSEC");
  w.g(0, "EOF");
  return w.toString();
}

