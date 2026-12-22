// 문의 메모(자유 텍스트) → 행정구역 + 지번 목록 파서
//
// 지원 형식 예:
//   대구 동구 도학동 323, 321, 322-1
//   동구 용수동 108. 109-3. 산12-1
//   경북 군위군 효령면 장군리 123
// - 행정구역은 한 번만 적어도 뒤따르는 지번에 이어서 적용
// - 상위 행정구역(시·도, 시·군·구)이 생략되면 직전 값을 승계
// - 행정구역이 새로 나올 때마다 새로운 "묶음"(부지 단위)으로 분리

export interface ParsedParcel {
  id: string;
  group: number;
  region: string; // "대구 동구 도학동"
  jibun: string; // "322-1" | "산12-1"
  address: string; // 지오코더 질의용 전체 주소
}

export interface ParsedGroup {
  index: number;
  region: string;
  parcels: ParsedParcel[];
}

const SIDO: Record<string, string> = {
  서울: "서울", 서울시: "서울", 서울특별시: "서울",
  부산: "부산", 부산시: "부산", 부산광역시: "부산",
  대구: "대구", 대구시: "대구", 대구광역시: "대구",
  인천: "인천", 인천시: "인천", 인천광역시: "인천",
  광주: "광주", 광주시: "광주", 광주광역시: "광주",
  대전: "대전", 대전시: "대전", 대전광역시: "대전",
  울산: "울산", 울산시: "울산", 울산광역시: "울산",
  세종: "세종", 세종시: "세종", 세종특별자치시: "세종",
  경기: "경기", 경기도: "경기",
  강원: "강원", 강원도: "강원", 강원특별자치도: "강원",
  충북: "충북", 충청북도: "충북",
  충남: "충남", 충청남도: "충남",
  전북: "전북", 전라북도: "전북", 전북특별자치도: "전북",
  전남: "전남", 전라남도: "전남",
  경북: "경북", 경상북도: "경북",
  경남: "경남", 경상남도: "경남",
  제주: "제주", 제주도: "제주", 제주특별자치도: "제주",
};

// "광주"는 광역시와 경기 광주시가 겹치지만, 단독 표기는 광역시로 취급
const JIBUN_RE = /^(산\s*)?(\d{1,5})(?:\s*-\s*(\d{1,5}))?(?:번지)?$/;

type Level = "sido" | "sigungu" | "eupmyeondong" | "ri";

function classify(token: string): Level | null {
  if (SIDO[token]) return "sido";
  if (/^[가-힣0-9]+(리)$/.test(token) && token.length >= 2) return "ri";
  if (/^[가-힣0-9]+(읍|면|동|가)$/.test(token) && token.length >= 2) return "eupmyeondong";
  if (/^[가-힣]+(시|군|구)$/.test(token) && token.length >= 2) return "sigungu";
  return null;
}

function normalizeJibun(m: RegExpMatchArray): string {
  const san = m[1] ? "산" : "";
  return m[3] ? `${san}${m[2]}-${m[3]}` : `${san}${m[2]}`;
}

export function parseParcelText(text: string): ParsedGroup[] {
  // 구분자: 줄바꿈, 쉼표, 마침표(지번 뒤), 가운뎃점, 슬래시, 공백
  const cleaned = text
    .replace(/[，、·•;；/|]/g, " ")
    .replace(/,/g, " ")
    // "109-3." / "323." 처럼 끝에 붙은 마침표 제거 (소수점 지번은 없음)
    .replace(/(\d)\.(?=\s|$|\d|[가-힣])/g, "$1 ")
    .replace(/\.(?=\s|$)/g, " ")
    // "산 12" → "산12"
    .replace(/산\s+(\d)/g, "산$1")
    // "도학동323" 처럼 붙어 쓴 경우 분리 — 단 "태평로1가"·"을지로3가동"처럼 숫자가 든 동 이름은 그대로 둠
    .replace(/([가-힣])(\d+)(?=([가-힣]?))/g, (s, a, b, next) => (a === "산" || /[가동리]/.test(next) ? s : `${a} ${b}`));

  const tokens = cleaned.split(/\s+/).map(t => t.trim()).filter(Boolean);

  const ctx: Record<Level, string> = { sido: "", sigungu: "", eupmyeondong: "", ri: "" };
  const groups: ParsedGroup[] = [];
  let current: ParsedGroup | null = null;
  let prevLevel: Level | null = null;
  const seen = new Set<string>();

  const startGroup = () => {
    const region = [ctx.sido, ctx.sigungu, ctx.eupmyeondong, ctx.ri].filter(Boolean).join(" ");
    current = { index: groups.length, region, parcels: [] };
    groups.push(current);
  };

  for (const tok of tokens) {
    const jm = tok.match(JIBUN_RE);
    if (jm) {
      if (!current) startGroup();
      const g = current as unknown as ParsedGroup;
      const jibun = normalizeJibun(jm);
      const key = `${g.region}|${jibun}`;
      if (!seen.has(key)) {
        seen.add(key);
        g.parcels.push({
          id: `${g.index}-${g.parcels.length}-${jibun}`,
          group: g.index,
          region: g.region,
          jibun,
          address: `${g.region} ${jibun}`.trim(),
        });
      }
      prevLevel = null;
      continue;
    }

    const level = classify(tok);
    if (!level) continue; // 잡음(메모, 기호 등) 무시

    const value = level === "sido" ? SIDO[tok] : tok;
    if (level === "sido") { ctx.sido = value; ctx.sigungu = ""; ctx.eupmyeondong = ""; ctx.ri = ""; }
    if (level === "sigungu") {
      // "포항시 남구"처럼 시 바로 뒤에 구가 이어지면 합쳐서 보존
      ctx.sigungu = prevLevel === "sigungu" && /시$/.test(ctx.sigungu) && /구$/.test(value)
        ? `${ctx.sigungu} ${value}` : value;
      ctx.eupmyeondong = ""; ctx.ri = "";
    }
    if (level === "eupmyeondong") { ctx.eupmyeondong = value; ctx.ri = ""; }
    if (level === "ri") ctx.ri = value;

    // 지번 뒤에 행정구역이 다시 나오면 새 묶음(부지)으로 분리
    current = null;
    prevLevel = level;
  }

  return groups.filter(g => g.parcels.length > 0).map((g, i) => ({
    ...g,
    index: i,
    parcels: g.parcels.map(p => ({ ...p, group: i, id: `${i}-${p.jibun}` })),
  }));
}

export const SAMPLE_INPUT = `대구 동구 도학동 323, 321, 322, 322-1, 317, 320-1, 409, 413, 412
동구 도학동 468, 466-1, 469, 472, 471
동구 용수동 108, 109-3, 109-2, 109, 109-5, 109-4, 109-1
동구 용수동 101, 103`;

// ── 도로명 주소 찾기 ──
// "충청남도 아산시 탕정면 탕정로 212", "탕정로123번길 45-2 (명암리)" 처럼
// '…로/…길 + 건물번호'가 있는 줄을 도로명 주소로 봄. 건물번호 뒤의 건물명·괄호는 버림.
// "종로1가", "을지로3가"처럼 '…로 + 숫자 + 가'는 법정동 이름이라 제외.
const ROAD_RE = /[가-힣0-9]+(?:로|길)(?:\s*\d+\s*번?길)?\s*\d+(?:\s*-\s*\d+)?(?![\d-]*\s*가)(?!\d)/;

export interface RoadLine {
  line: number; // 입력의 몇 번째 줄인지 (0부터)
  original: string; // 그 줄 전체
  address: string; // 변환에 쓸 도로명 주소 (건물번호까지)
}

export function findRoadAddressLines(text: string): RoadLine[] {
  const out: RoadLine[] = [];
  text.split("\n").forEach((raw, i) => {
    const line = raw.replace(/\([^)]*\)/g, " ").trim();
    const m = line.match(ROAD_RE);
    if (!m || m.index === undefined) return;
    const address = line.slice(0, m.index + m[0].length).replace(/\s+/g, " ").trim();
    out.push({ line: i, original: raw, address });
  });
  return out;
}
