// 부지 검토 결과 → DXF (AutoCAD R12 ASCII, GstarCAD/AutoCAD 호환)
// - 좌표: 한국 TM (m), 경도에 따라 원점 자동 선택
// - 한글: \U+XXXX 이스케이프 + 맑은 고딕 TTF 스타일 (구버전 DXF 표준 방식)

import { toTm, zoneForLon, type TmZone } from "./tm";
import type { GeoGeometry, NeighborParcel, ReviewParcel } from "./types";
import type { Setback, SetbackBuilding } from "./setback";
import { layoutExclusionText, layoutModules, TERRAIN_MODE_LABEL, type LayoutResult } from "./autoLayout";

type Ring = [number, number][];

const LAYERS = [
  { name: "PARCEL_OK", color: 3, desc: "대상필지-가능" },
  { name: "PARCEL_REVIEW", color: 30, desc: "대상필지-검토필요" },
  { name: "PARCEL_BLOCK", color: 1, desc: "대상필지-불가" },
  { name: "PARCEL_LABEL", color: 7, desc: "대상 지번" },
  { name: "NEIGHBOR", color: 8, desc: "주변필지" },
  { name: "NEIGHBOR_LABEL", color: 9, desc: "주변 지번" },
  { name: "FRAME", color: 5, desc: "검토범위 도곽" },
  { name: "SETBACK", color: 30, desc: "부지경계 이격거리" },
  { name: "BLDG_HOUSE", color: 1, desc: "주택(건축물대장)" },
  { name: "BLDG_OTHER", color: 40, desc: "기타 건물" },
  { name: "PV_INSET", color: 1, desc: "배치 한계선(경계 안쪽)" },
  { name: "PV_BLOCK", color: 5, desc: "모듈 블록" },
  { name: "PV_MODULE", color: 4, desc: "모듈" },
  { name: "PV_NOTE", color: 2, desc: "배치 정보" },
  { name: "INFO", color: 7, desc: "도면 정보" },
];

const VERDICT_LAYER = { 가능: "PARCEL_OK", 검토필요: "PARCEL_REVIEW", 불가: "PARCEL_BLOCK" } as const;

/** 비ASCII 문자를 DXF 유니코드 이스케이프로 변환 */
export function dxfText(s: string): string {
  let out = "";
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    out += cp < 128 ? ch : `\\U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
  }
  return out;
}

function rings(g: GeoGeometry): Ring[] {
  if (g.type === "Polygon") return g.coordinates as Ring[];
  return (g.coordinates as Ring[][]).flat();
}

/** 면적 가중 중심 (라벨 위치) */
function centroid(r: Ring): [number, number] {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const f = r[j][0] * r[i][1] - r[i][0] * r[j][1];
    a += f;
    cx += (r[j][0] + r[i][0]) * f;
    cy += (r[j][1] + r[i][1]) * f;
  }
  if (Math.abs(a) < 1e-9) return r[0];
  return [cx / (3 * a), cy / (3 * a)];
}

function ringArea(r: Ring) {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return Math.abs(a / 2);
}

type Box = { minx: number; miny: number; maxx: number; maxy: number };

/** Sutherland–Hodgman: 다각형을 사각형 범위로 자름 */
export function clipRing(r: Ring, b: Box): Ring {
  const edges: [(p: [number, number]) => boolean, (a: [number, number], c: [number, number]) => [number, number]][] = [
    [p => p[0] >= b.minx, (a, c) => [b.minx, a[1] + ((c[1] - a[1]) * (b.minx - a[0])) / (c[0] - a[0])]],
    [p => p[0] <= b.maxx, (a, c) => [b.maxx, a[1] + ((c[1] - a[1]) * (b.maxx - a[0])) / (c[0] - a[0])]],
    [p => p[1] >= b.miny, (a, c) => [a[0] + ((c[0] - a[0]) * (b.miny - a[1])) / (c[1] - a[1]), b.miny]],
    [p => p[1] <= b.maxy, (a, c) => [a[0] + ((c[0] - a[0]) * (b.maxy - a[1])) / (c[1] - a[1]), b.maxy]],
  ];
  let out = r;
  for (const [inside, cut] of edges) {
    const input = out;
    out = [];
    if (input.length === 0) break;
    for (let i = 0; i < input.length; i++) {
      const cur = input[i], prev = input[(i + input.length - 1) % input.length];
      const ci = inside(cur), pi = inside(prev);
      if (ci) {
        if (!pi) out.push(cut(prev, cur));
        out.push(cur);
      } else if (pi) out.push(cut(prev, cur));
    }
  }
  return out;
}

function ringBox(r: Ring): Box {
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (const [x, y] of r) {
    if (x < minx) minx = x; if (x > maxx) maxx = x;
    if (y < miny) miny = y; if (y > maxy) maxy = y;
  }
  return { minx, miny, maxx, maxy };
}

const overlaps = (a: Box, b: Box) => a.minx <= b.maxx && a.maxx >= b.minx && a.miny <= b.maxy && a.maxy >= b.miny;

export class DxfWriter {
  private out: string[] = [];
  g(code: number, value: string | number) {
    this.out.push(String(code), typeof value === "number" ? fmtNum(value) : value);
  }
  toString() {
    return this.out.join("\r\n") + "\r\n";
  }
}

function fmtNum(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(4);
}

export interface DxfResult {
  content: string;
  zone: TmZone;
  targetCount: number;
  neighborCount: number;
}

export function buildDxf(parcels: ReviewParcel[], neighbors: NeighborParcel[], title: string, bufferM = 200, setback: Setback | null = null, buildings: SetbackBuilding[] = [], layout: LayoutResult | null = null): DxfResult {
  const targets = parcels.filter(p => p.status === "done" && p.geometry && p.verdict);
  const lons = targets.flatMap(p => rings(p.geometry!).flatMap(r => r.map(c => c[0])));
  const zone = zoneForLon(lons.reduce((s, v) => s + v, 0) / Math.max(1, lons.length));
  const proj = (r: Ring): Ring => r.map(([lon, lat]) => toTm(lon, lat, zone));

  const tgt = targets.map(p => ({ p, rs: rings(p.geometry!).map(proj) }));

  // 묶음별 검토 범위(대상 필지 외곽 + bufferM)
  const boxes: Box[] = [];
  for (const g of new Set(tgt.map(t => t.p.group))) {
    const b = ringBox(tgt.filter(t => t.p.group === g).flatMap(t => t.rs.flat()));
    boxes.push({ minx: b.minx - bufferM, miny: b.miny - bufferM, maxx: b.maxx + bufferM, maxy: b.maxy + bufferM });
  }
  // 묶음 범위가 겹치면 하나로 합침
  for (let merged = true; merged; ) {
    merged = false;
    outer: for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      if (overlaps(boxes[i], boxes[j])) {
        const a = boxes[i], b = boxes[j];
        boxes[i] = { minx: Math.min(a.minx, b.minx), miny: Math.min(a.miny, b.miny), maxx: Math.max(a.maxx, b.maxx), maxy: Math.max(a.maxy, b.maxy) };
        boxes.splice(j, 1);
        merged = true;
        break outer;
      }
    }
  }

  // 주변 필지: 범위 사각형으로 잘라서 사용 (도로·하천 등 대형 필지가 수 km 뻗는 것 방지)
  const nb: { n: NeighborParcel; rs: Ring[] }[] = [];
  for (const n of neighbors) {
    const rs = rings(n.geometry).map(proj);
    const clipped: Ring[] = [];
    for (const r of rs) {
      const rb = ringBox(r);
      for (const b of boxes) {
        if (!overlaps(rb, b)) continue;
        const c = clipRing(r, b);
        if (c.length >= 3 && ringArea(c) > 0.5) clipped.push(c);
      }
    }
    if (clipped.length) nb.push({ n, rs: clipped });
  }

  // 이격거리 범위 (선택 시)
  const setbackRings = setback ? rings(setback.zone.geometry as GeoGeometry).map(proj) : [];

  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (const b of [...boxes, ...setbackRings.map(ringBox)]) {
    minx = Math.min(minx, b.minx); miny = Math.min(miny, b.miny);
    maxx = Math.max(maxx, b.maxx); maxy = Math.max(maxy, b.maxy);
  }

  const w = new DxfWriter();

  // HEADER
  w.g(0, "SECTION"); w.g(2, "HEADER");
  w.g(9, "$ACADVER"); w.g(1, "AC1009");
  w.g(9, "$INSBASE"); w.g(10, 0); w.g(20, 0); w.g(30, 0);
  w.g(9, "$EXTMIN"); w.g(10, minx); w.g(20, miny); w.g(30, 0);
  w.g(9, "$EXTMAX"); w.g(10, maxx); w.g(20, maxy); w.g(30, 0);
  w.g(9, "$LIMMIN"); w.g(10, minx); w.g(20, miny);
  w.g(9, "$LIMMAX"); w.g(10, maxx); w.g(20, maxy);
  w.g(9, "$DWGCODEPAGE"); w.g(3, "ANSI_949");
  w.g(0, "ENDSEC");

  // TABLES
  w.g(0, "SECTION"); w.g(2, "TABLES");
  w.g(0, "TABLE"); w.g(2, "LTYPE"); w.g(70, 1);
  w.g(0, "LTYPE"); w.g(2, "CONTINUOUS"); w.g(70, 0); w.g(3, "Solid line"); w.g(72, 65); w.g(73, 0); w.g(40, 0);
  w.g(0, "ENDTAB");
  w.g(0, "TABLE"); w.g(2, "LAYER"); w.g(70, LAYERS.length + 1);
  w.g(0, "LAYER"); w.g(2, "0"); w.g(70, 0); w.g(62, 7); w.g(6, "CONTINUOUS");
  for (const l of LAYERS) { w.g(0, "LAYER"); w.g(2, l.name); w.g(70, 0); w.g(62, l.color); w.g(6, "CONTINUOUS"); }
  w.g(0, "ENDTAB");
  w.g(0, "TABLE"); w.g(2, "STYLE"); w.g(70, 1);
  w.g(0, "STYLE"); w.g(2, "KOREAN"); w.g(70, 0); w.g(40, 0); w.g(41, 1); w.g(50, 0); w.g(71, 0); w.g(42, 2.5); w.g(3, "malgun.ttf"); w.g(4, "");
  w.g(0, "ENDTAB");
  w.g(0, "ENDSEC");

  // ENTITIES
  w.g(0, "SECTION"); w.g(2, "ENTITIES");

  const polyline = (r: Ring, layer: string) => {
    const pts = r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r;
    if (pts.length < 2) return;
    w.g(0, "POLYLINE"); w.g(8, layer); w.g(66, 1); w.g(10, 0); w.g(20, 0); w.g(30, 0); w.g(70, 1);
    for (const [x, y] of pts) { w.g(0, "VERTEX"); w.g(8, layer); w.g(10, x); w.g(20, y); w.g(30, 0); }
    w.g(0, "SEQEND"); w.g(8, layer);
  };
  const text = (x: number, y: number, h: number, s: string, layer: string, center = true) => {
    w.g(0, "TEXT"); w.g(8, layer); w.g(7, "KOREAN");
    w.g(10, x); w.g(20, y); w.g(30, 0); w.g(40, h); w.g(1, dxfText(s));
    if (center) { w.g(72, 1); w.g(73, 2); w.g(11, x); w.g(21, y); w.g(31, 0); }
  };
  const labelAt = (rs: Ring[]) => centroid(rs.reduce((a, b) => (ringArea(b) > ringArea(a) ? b : a)));

  for (const { n, rs } of nb) {
    rs.forEach(r => polyline(r, "NEIGHBOR"));
    const [x, y] = labelAt(rs);
    text(x, y, 1.2, n.jibun.replace(/\s+/g, ""), "NEIGHBOR_LABEL");
  }
  for (const { p, rs } of tgt) {
    rs.forEach(r => polyline(r, VERDICT_LAYER[p.verdict!]));
    const [x, y] = labelAt(rs);
    text(x, y, 2.5, `${p.jibun} ${p.landChar?.jimok ?? ""}`.trim(), "PARCEL_LABEL");
  }

  // 검토 범위 도곽선
  for (const b of boxes) {
    polyline([[b.minx, b.miny], [b.maxx, b.miny], [b.maxx, b.maxy], [b.minx, b.maxy]], "FRAME");
    text(b.minx + 2, b.miny + 2, 2, `검토 범위: 대상 필지 외곽 + ${bufferM}m`, "FRAME", false);
  }

  for (const r of setbackRings) polyline(r, "SETBACK");
  if (setback && setbackRings.length) {
    const top = setbackRings.flat().reduce((a, b) => (b[1] > a[1] ? b : a));
    text(top[0], top[1] + 4, 3, `부지 경계 이격거리 ${setback.distance}m`, "SETBACK");
    for (const b of buildings) {
      const layer = b.kind === "house" ? "BLDG_HOUSE" : "BLDG_OTHER";
      const rs = rings(b.geometry as GeoGeometry).map(proj);
      rs.forEach(r => polyline(r, layer));
      if (b.kind === "house" && rs[0]) {
        const [x, y] = centroid(rs[0]);
        text(x, y, 1.5, `주택 ${Math.round(b.distance)}m`, layer);
      }
    }
  }

  // 규칙 자동 배치
  if (layout) {
    if (layout.insetArea) rings(layout.insetArea.geometry as GeoGeometry).map(proj).forEach(r => polyline(r, "PV_INSET"));
    const { cols, rows } = layout.options;
    for (const b of layout.blocks) {
      polyline(proj(b.ring), "PV_BLOCK");
      for (const m of layoutModules(b, layout.options)) polyline(proj(m), "PV_MODULE");
    }
    const o = layout.options;
    const ex = layoutExclusionText(o);
    const note = [
      `규칙 자동 배치 · ${o.module.label} · ${layout.modules.toLocaleString()}장 · ${layout.kw.toLocaleString(undefined, { maximumFractionDigits: 2 })}kW · 블록 ${layout.blocks.length}개(${rows}×${cols}=${rows * cols}장)`,
      `경사 ${o.tilt}° · 설계 태양고도 ${o.sunAlt}° · 경계 안쪽 ${o.inset}m · 블록 좌우 ${o.blockGap}mm · 지형: ${TERRAIN_MODE_LABEL[o.terrain]}${ex ? ` · 제외: ${ex}` : ""}`,
      ...layout.zones.map(z => `구역 ${String.fromCharCode(65 + z.index)}: ${z.blocks}블록 ${z.rows}줄, 앞뒤 간격 ${z.pitchMin === z.pitchMax ? z.pitchMin : `${z.pitchMin}~${z.pitchMax}`}mm${z.planeNs !== undefined ? `, 계획면 남북 ${z.planeNs.toFixed(1)}°(+역경사), 절토 ${Math.round(z.cut ?? 0)}㎥/성토 ${Math.round(z.fill ?? 0)}㎥` : ""}`),
    ];
    note.forEach((s2, i) => text(minx, miny - 8 - i * 5, 3, s2, "PV_NOTE", false));
  }

  // 도면 정보 (좌측 상단 바깥)
  const lx = minx, ly = maxy + 30;
  const d = new Date();
  const info = [
    title,
    `좌표계: ${zone.name} (EPSG:${zone.epsg}, GRS80 TM, 단위 m)`,
    `대상 ${tgt.length}필지 / 주변 ${nb.length}필지 · 출처 국토교통부 VWorld 연속지적도`,
    `레이어: ${LAYERS.map(l => `${l.name}=${l.desc}`).join(", ")}`,
    `생성일: ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} · 지적도와 실제 경계는 다를 수 있음`,
  ];
  info.forEach((s, i) => text(lx, ly + (info.length - 1 - i) * 7, i === 0 ? 5 : 3, s, "INFO", false));

  w.g(0, "ENDSEC");
  w.g(0, "EOF");

  return { content: w.toString(), zone, targetCount: tgt.length, neighborCount: nb.length };
}
