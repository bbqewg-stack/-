// 3D 태양 광선 레이어 (MapLibre custom layer, WebGL2)
// 관측점에서 시각별 태양 방향으로 광선을 그린다. 일조 = 호박색, 지형·수목에 가림 = 청회색.
// 광선 사이에는 반투명 부채꼴 면을 채워 하루 동안의 태양 궤적을 표현한다.
import type * as ML from "maplibre-gl";

export interface SunRay {
  alt: number;
  az: number;
  lit: boolean;
  /** 정시 라벨 (예: "9시") */
  label?: string;
}

export interface SunRaysData {
  lat: number;
  lng: number;
  rays: SunRay[];
}

const RAY_LEN = 230; // m
const RAY_W = 1.6; // m
const LIT: [number, number, number] = [0.98, 0.72, 0.13];
const SHADE: [number, number, number] = [0.45, 0.55, 0.7];

const VS = `#version 300 es
in vec3 a_pos;
in vec4 a_color;
uniform mat4 u_matrix;
uniform float u_zscale;
out vec4 v_color;
void main() {
  gl_Position = u_matrix * vec4(a_pos.xy, a_pos.z * u_zscale, 1.0);
  v_color = a_color;
}`;
const FS = `#version 300 es
precision mediump float;
in vec4 v_color;
out vec4 o;
void main() { o = vec4(v_color.rgb * v_color.a, v_color.a); }`;

/** 지역 좌표(m): x=동, y=남(메르카토르 y 방향), z=위 */
function dirOf(r: SunRay): [number, number, number] {
  const a = (r.alt * Math.PI) / 180, z = (r.az * Math.PI) / 180;
  return [Math.sin(z) * Math.cos(a), -Math.cos(z) * Math.cos(a), Math.sin(a)];
}

function buildMesh(rays: SunRay[]) {
  const pos: number[] = [];
  const col: number[] = [];
  const push = (p: number[], c: number[], a: number) => {
    pos.push(p[0], p[1], p[2]);
    col.push(c[0], c[1], c[2], a);
  };
  // 부채꼴 면
  for (let i = 0; i + 1 < rays.length; i++) {
    const a = dirOf(rays[i]).map(v => v * RAY_LEN), b = dirOf(rays[i + 1]).map(v => v * RAY_LEN);
    const c = rays[i].lit && rays[i + 1].lit ? LIT : SHADE;
    push([0, 0, 0], c, 0.1);
    push(a, c, 0.16);
    push(b, c, 0.16);
  }
  // 광선 (수평·수직으로 교차한 띠 두 장 → 어느 방향에서 봐도 두께가 보임)
  for (const r of rays) {
    const d = dirOf(r);
    const n1 = [Math.cos((r.az * Math.PI) / 180), Math.sin((r.az * Math.PI) / 180), 0];
    const n2 = [d[1] * n1[2] - d[2] * n1[1], d[2] * n1[0] - d[0] * n1[2], d[0] * n1[1] - d[1] * n1[0]];
    const c = r.lit ? LIT : SHADE;
    const alpha = r.lit ? 0.95 : 0.7;
    const len = r.label ? RAY_LEN : RAY_LEN * 0.94;
    const w = r.label ? RAY_W : RAY_W * 0.55;
    for (const n of [n1, n2]) {
      const o0 = n.map(v => (v * w * 0.25) / 2), o1 = n.map(v => (v * w) / 2);
      const t = d.map(v => v * len);
      const A = [-o0[0], -o0[1], -o0[2]], B = [o0[0], o0[1], o0[2]];
      const C = [t[0] - o1[0], t[1] - o1[1], t[2] - o1[2]], D = [t[0] + o1[0], t[1] + o1[1], t[2] + o1[2]];
      push(A, c, alpha); push(B, c, alpha); push(D, c, alpha);
      push(A, c, alpha); push(D, c, alpha); push(C, c, alpha);
    }
  }
  return { pos: new Float32Array(pos), col: new Float32Array(col), count: pos.length / 3 };
}

/** column-major 4x4 곱 (a*b) */
function mul(a: ArrayLike<number>, b: ArrayLike<number>) {
  const o = new Float64Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  return o;
}

export function createSunRaysLayer(ml: typeof ML, labelHost: HTMLElement) {
  let map: ML.Map | null = null;
  let prog: WebGLProgram | null = null;
  let vao: WebGLVertexArrayObject | null = null;
  let posBuf: WebGLBuffer | null = null, colBuf: WebGLBuffer | null = null;
  let count = 0;
  let data: SunRaysData | null = null;
  let dirty = false;
  const labels: { el: HTMLDivElement; tip: [number, number, number] }[] = [];

  const rebuildLabels = () => {
    labels.forEach(l => l.el.remove());
    labels.length = 0;
    if (!data) return;
    for (const r of data.rays) {
      if (!r.label) continue;
      const el = document.createElement("div");
      el.className = `sr-sun-label${r.lit ? "" : " is-shade"}`;
      el.textContent = r.label;
      labelHost.appendChild(el);
      labels.push({ el, tip: dirOf(r).map(v => v * RAY_LEN * 1.07) as [number, number, number] });
    }
  };

  const layer: ML.CustomLayerInterface = {
    id: "sun-rays",
    type: "custom",
    renderingMode: "3d",
    onAdd(m, gl: WebGL2RenderingContext) {
      map = m;
      const sh = (type: number, src: string) => {
        const s = gl.createShader(type)!;
        gl.shaderSource(s, src);
        gl.compileShader(s);
        return s;
      };
      prog = gl.createProgram()!;
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(prog);
      vao = gl.createVertexArray();
      posBuf = gl.createBuffer();
      colBuf = gl.createBuffer();
      gl.bindVertexArray(vao);
      const aPos = gl.getAttribLocation(prog, "a_pos"), aCol = gl.getAttribLocation(prog, "a_color");
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
      gl.enableVertexAttribArray(aCol);
      gl.vertexAttribPointer(aCol, 4, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
      dirty = true;
    },
    onRemove(_m, gl: WebGL2RenderingContext) {
      labels.forEach(l => l.el.remove());
      labels.length = 0;
      if (prog) gl.deleteProgram(prog);
      if (vao) gl.deleteVertexArray(vao);
      if (posBuf) gl.deleteBuffer(posBuf);
      if (colBuf) gl.deleteBuffer(colBuf);
      map = null;
    },
    render(gl: WebGL2RenderingContext, opts) {
      if (!map || !prog || !data) return;
      if (dirty) {
        const mesh = buildMesh(data.rays);
        gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
        gl.bufferData(gl.ARRAY_BUFFER, mesh.pos, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
        gl.bufferData(gl.ARRAY_BUFFER, mesh.col, gl.STATIC_DRAW);
        count = mesh.count;
        dirty = false;
      }
      const ll: [number, number] = [data.lng, data.lat];
      const ground = map.queryTerrainElevation(ll) ?? 0;
      const ex = map.getTerrain()?.exaggeration ?? 1;
      const mc = ml.MercatorCoordinate.fromLngLat(ll, ground + 1.5 * ex);
      const s = mc.meterInMercatorCoordinateUnits();
      const local = [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, mc.x, mc.y, mc.z, 1];
      // mainMatrix: 메르카토르 0..1 좌표 → 클립 좌표
      const m = mul(opts.defaultProjectionData.mainMatrix as ArrayLike<number>, local);

      gl.useProgram(prog);
      gl.uniformMatrix4fv(gl.getUniformLocation(prog, "u_matrix"), false, new Float32Array(m));
      gl.uniform1f(gl.getUniformLocation(prog, "u_zscale"), ex);
      gl.bindVertexArray(vao);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.drawArrays(gl.TRIANGLES, 0, count);
      gl.bindVertexArray(null);

      // 정시 라벨 위치 (화면 투영)
      const cw = map.getCanvas().clientWidth, chh = map.getCanvas().clientHeight;
      for (const l of labels) {
        const [x, y, z] = [l.tip[0], l.tip[1], l.tip[2] * ex];
        const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
        const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
        const cwv = m[3] * x + m[7] * y + m[11] * z + m[15];
        if (cwv <= 0) {
          l.el.style.display = "none";
          continue;
        }
        l.el.style.display = "";
        l.el.style.transform = `translate(${((cx / cwv + 1) / 2) * cw}px, ${((1 - cy / cwv) / 2) * chh}px) translate(-50%, -50%)`;
      }
    },
  };

  return {
    layer,
    setData(d: SunRaysData | null) {
      data = d;
      dirty = true;
      rebuildLabels();
      map?.triggerRepaint();
    },
  };
}
