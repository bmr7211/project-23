import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { makeRandom } from './random';
import { useAudioReact } from '../lib/audioLevel';
import { RAINBOW } from './glsl';

// ── 조절용 숫자 ──────────────────────────────
const RISE = 0.3;         // 떠오르는 빠르기 (바닥~천장을 1로 볼 때 1초에 가는 거리, 작을수록 천천히)
const SINK = 0.13;        // 가라앉는 빠르기
const LAZY = 1.1;         // 속도가 붙는 정도 (작을수록 더 굼뜨게 출발)
const SOFT = 0.4;         // 천장에 다가갈 때 느려지기 시작하는 거리
const HOLD = 3.5;         // 떠오르기 시작한 뒤 힘이 빠질 때까지의 시간(초) + 떠오르는 시간
const EACH = 0.5;         // 풍선이 출발하는 최소 간격(초) — 음이 빨라도 하나씩 차례로
const NUDGE = 0.035;      // 떠 있는 풍선이 음에 살짝 들썩이는 정도
const LOW = 270, HIGH = 1300; // 아르페지오 음높이 범위(Hz): 낮은 음은 왼쪽, 높은 음은 오른쪽 풍선

// ── 떠 있을 때 둥둥 (size 배율) ──
const FLOAT = 0.016;      // 흔들리는 폭
const DRIFT = 0.035;      // 떠오르는 동안 좌우로 흘러가는 폭
const FLOAT_SPEED = 0.55;  // 흔들리는 빠르기

// ── 배열·간격 (전부 size 배율) ──
const R = 0.098;          // 풍선 반지름
const COL_GAP = 0.215;    // 가로 간격
const ROW_GAP = 0.25;     // 앞뒤 간격
const JITTER = 0.028;     // 불규칙한 정도
const CEIL_Y = 0.37;      // 다 떠올랐을 때 높이
const CEIL_JITTER = 0.08; // 풍선마다 높이 차이
const FLOOR_Y = -0.56;    // 쉬고 있을 때 높이

// ── 끈 (길이는 size 배율) ──
const STRING_LEN = [0.3, 0.46]; // 끈 길이 (최소, 최대)
const STRING_R = 0.0017;  // 끈 굵기
const STRING_FALL = 2.6;  // 끈이 처지는 힘 (작을수록 가볍게 나풀거림)
const STRING_DRAG = 0.92;  // 공기 저항 (1에 가까울수록 오래 출렁임)
const STRING_CURL = 0.009; // 리본처럼 꼬불거리는 정도 (0이면 매끈한 실)
const STRING_WIND = 0.22; // 가만히 있을 때 살랑이는 정도
const JOINTS = 14;        // 끈을 나누는 마디 수
const SIDES = 5;          // 끈 단면 모서리 수

const REACT = { hit: { sens: 1.22, floor: 0.004, minGap: 0.09 }, pitch: [250, 1500] };

// 투명한 비눗방울 같은 풍선: 가장자리와 창문 반사에만 무지갯빛
const vert = /* glsl */`
  varying vec3 vN; varying vec3 vV; varying vec3 vP;
  void main(){
    vP = position;
    vN = normalMatrix * normal;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vV = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;
const frag = /* glsl */`
  uniform float uGlow, uPhase;
  uniform vec3 uTint;
  varying vec3 vN; varying vec3 vV; varying vec3 vP;
  ${RAINBOW}
  // 네모난 창문이 비친 자국
  float pane(vec2 p, vec2 c, vec2 half_){
    vec2 d = abs(p - c) - half_;
    return smoothstep(0.07, -0.05, max(d.x, d.y));
  }
  void main(){
    vec3 n = normalize(vN), v = normalize(vV);
    float nv = clamp(dot(n, v), 0.0, 1.0);
    float rim = pow(1.0 - nv, 2.6);
    vec3 film = rainbow(nv * 1.7 + vP.y * 0.35 + uPhase);

    // 왼쪽 위 큰 창, 오른쪽 아래 작은 창 (구 표면을 따라 휘어짐)
    vec2 q = vec2(n.x, n.y) / (0.35 + 0.65 * n.z);
    float w = pane(q, vec2(-0.42, 0.32), vec2(0.15, 0.36)) * 0.9 + pane(q, vec2(0.62, -0.5), vec2(0.1, 0.2)) * 0.45;
    vec3 window = rainbow(q.x * 2.8 + q.y * 0.5 + uPhase) * 1.0 + 0.12;

    vec3 c = uTint * vec3(0.07, 0.09, 0.17) + (film * 1.15 + 0.12) * rim * 1.15 + film * film * 0.10 + window * w;
    c *= 1.0 + uGlow * 1.6;
    c += film * uGlow * 0.22;
    float a = clamp(0.10 + rim * 0.85 + w * 0.6 + uGlow * 0.12, 0.0, 1.0);
    gl_FragColor = vec4(c, a);
    #include <colorspace_fragment>
  }`;

// 끈 하나: 마디를 이어 놓고 매 프레임 중력·바람·길이 유지 계산 (실제 끈처럼 늦게 따라오고 휘어짐)
function makeString(len, phase, x, y, z, hanging) {
  const p = new Float32Array(JOINTS * 3);
  const seg = len / (JOINTS - 1);
  for (let j = 0; j < JOINTS; j++) {
    if (hanging) p.set([x + Math.sin(j * 0.7 + phase) * seg * 0.3, y - j * seg, z], j * 3);
    else {
      // 바닥에 있을 때: 풍선 밑에 구불구불 놓여 있음
      const a = phase + j * 0.55, r = seg * (0.6 + j * 0.16);
      p.set([x + Math.cos(a) * r, y, z + Math.sin(a) * r], j * 3);
    }
  }
  return { p, old: p.slice(), seg, phase };
}

function moveString(s, ax, ay, az, floor, size, t) {
  const { p, old, seg, phase } = s;
  const g = size * STRING_FALL * STEP * STEP;
  const w = size * STRING_WIND * STEP * STEP;
  // 풍선이 급히 멈춰도 끈이 매듭 위로 솟지 않게, 올라가는 속도는 풍선만큼만
  const maxUp = Math.max(0, ay - p[1]) + size * 0.0015;
  for (let j = 1; j < JOINTS; j++) {
    const i = j * 3, k = j / JOINTS;
    for (let c = 0; c < 3; c++) {
      let v = (p[i + c] - old[i + c]) * STRING_DRAG;
      if (c === 1 && v > maxUp) v = maxUp;
      old[i + c] = p[i + c];
      p[i + c] += v;
    }
    p[i] += Math.sin(t * 1.3 + phase + k * 4) * w * k;
    p[i + 1] -= g;
    p[i + 2] += Math.cos(t * 1.1 + phase * 2 + k * 3) * w * k;
  }
  for (let n = 0; n < 10; n++) {
    p[0] = ax; p[1] = ay; p[2] = az; // 첫 마디는 매듭에 묶임
    // 뻣뻣함: 한 칸 건너 마디끼리 너무 가까워지지 않게 (지그재그로 꺾이는 것 방지)
    for (let j = 2; j < JOINTS; j++) {
      const a = (j - 2) * 3, b = j * 3;
      const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
      const d = Math.hypot(dx, dy, dz) || 1e-6;
      if (d > seg * 1.8) continue;
      const k = ((d - seg * 1.8) / d) * 0.25;
      if (j > 2) { p[a] += dx * k; p[a + 1] += dy * k; p[a + 2] += dz * k; }
      p[b] -= dx * k; p[b + 1] -= dy * k; p[b + 2] -= dz * k;
    }
    for (let j = 1; j < JOINTS; j++) {
      const a = (j - 1) * 3, b = j * 3;
      const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
      const d = Math.hypot(dx, dy, dz) || 1e-6;
      const k = (d - seg) / d, ka = j === 1 ? 0 : 0.5, kb = j === 1 ? 1 : 0.5;
      p[a] += dx * k * ka; p[a + 1] += dy * k * ka; p[a + 2] += dz * k * ka;
      p[b] -= dx * k * kb; p[b + 1] -= dy * k * kb; p[b + 2] -= dz * k * kb;
      if (p[b + 1] < floor) { // 바닥에 닿으면 멈춤
        p[b + 1] = floor;
        old[b] += (p[b] - old[b]) * 0.5;
        old[b + 2] += (p[b + 2] - old[b + 2]) * 0.5;
      }
    }
  }
}

// 마디들을 부드러운 곡선으로 이어서 얇은 관으로 그리기 (모든 끈을 메시 하나에)
const SMOOTH = 3; // 마디 사이를 몇 번 더 나눌지
const RINGS = (JOINTS - 1) * SMOOTH + 1;
function makeStringGeometry(count) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * RINGS * SIDES * 3), 3));
  const idx = [];
  for (let s = 0; s < count; s++) {
    for (let r = 0; r < RINGS - 1; r++) {
      for (let k = 0; k < SIDES; k++) {
        const a = (s * RINGS + r) * SIDES + k, b = (s * RINGS + r) * SIDES + ((k + 1) % SIDES);
        idx.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
      }
    }
  }
  g.setIndex(idx);
  return g;
}
const curve = (a, b, c, d, t) =>
  0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
const _c = new THREE.Vector3(), _n = new THREE.Vector3(), _t = new THREE.Vector3(), _u = new THREE.Vector3(), _w = new THREE.Vector3();
function drawString(out, index, { p, phase }, size) {
  const at = (j, c) => p[Math.max(0, Math.min(JOINTS - 1, j)) * 3 + c];
  const point = (r, v) => {
    const j = Math.min(JOINTS - 2, Math.floor(r / SMOOTH)), f = r / SMOOTH - j;
    v.set(
      curve(at(j - 1, 0), at(j, 0), at(j + 1, 0), at(j + 2, 0), f),
      curve(at(j - 1, 1), at(j, 1), at(j + 1, 1), at(j + 2, 1), f),
      curve(at(j - 1, 2), at(j, 2), at(j + 1, 2), at(j + 2, 2), f),
    );
    // 리본 꼬불거림: 끝으로 갈수록 크게
    const k = r / (RINGS - 1), curl = size * STRING_CURL * k;
    v.x += Math.cos(phase + k * 15) * curl;
    v.z += Math.sin(phase + k * 15) * curl;
    return v;
  };
  let o = index * RINGS * SIDES * 3;
  for (let r = 0; r < RINGS; r++) {
    point(r, _c);
    if (r < RINGS - 1) _t.subVectors(point(r + 1, _n), _c).normalize();
    _u.set(1, 0, 0);
    if (Math.abs(_t.x) > 0.9) _u.set(0, 1, 0);
    _w.crossVectors(_t, _u).normalize();
    _u.crossVectors(_w, _t);
    for (let k = 0; k < SIDES; k++) {
      const a = (k / SIDES) * Math.PI * 2, x = Math.cos(a) * size * STRING_R, y = Math.sin(a) * size * STRING_R;
      out[o++] = _c.x + _u.x * x + _w.x * y;
      out[o++] = _c.y + _u.y * x + _w.y * y;
      out[o++] = _c.z + _u.z * x + _w.z * y;
    }
  }
}
const STEP = 1 / 60; // 끈 계산 간격

// 아르페지오 신스: 투명한 헬륨풍선이 음을 따라 하나씩 천천히 떠오름 (음이 높을수록 오른쪽)
export default function Balloons({
  size = 3, cols = 7, rows = 3, color = '#c9d6ff', seed, audioRef, view = 'track',
}) {
  const isAlbum = view === 'album'; // 목록 화면: 소리 없이 다 떠오른 상태로 보여주기

  const balloons = useMemo(() => {
    const rand = makeRandom(seed);
    const jit = () => (rand() * 2 - 1) * size * JITTER;
    const list = [];
    for (let row = 0; row < rows; row++) {       // row 0 = 맨 앞줄
      for (let col = 0; col < cols; col++) {
        const r = size * R * (0.92 + rand() * 0.16);
        list.push({
          col, r,
          x: (col - (cols - 1) / 2 + (row % 2 ? 0.35 : -0.1)) * size * COL_GAP + jit(),
          z: -row * size * ROW_GAP + jit(),
          ceil: size * (CEIL_Y + (rand() * 2 - 1) * CEIL_JITTER),
          floor: size * (FLOOR_Y + rand() * 0.03) + r * 1.15,
          phase: rand() * Math.PI * 2,
          speed: 0.7 + rand() * 0.6,
          stringLen: size * (STRING_LEN[0] + rand() * (STRING_LEN[1] - STRING_LEN[0])),
        });
      }
    }
    return list;
  }, [size, cols, rows, seed]);

  const res = useMemo(() => {
    const body = new THREE.SphereGeometry(1, 40, 28);
    // 아래로 갈수록 좁아지는 풍선 모양
    const p = body.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i), k = y < 0 ? 1 - 0.16 * y * y : 1;
      p.setXYZ(i, p.getX(i) * k, y * 1.17, p.getZ(i) * k);
    }
    body.computeVertexNormals();
    const mats = balloons.map((b) => new THREE.ShaderMaterial({
      uniforms: { uGlow: { value: 0 }, uPhase: { value: b.phase }, uTint: { value: new THREE.Color(color) } },
      vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false,
    }));
    return {
      body, mats,
      knot: new THREE.ConeGeometry(1, 1, 12),
      string: makeStringGeometry(balloons.length),
      knotMat: new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.45 }),
      stringMat: new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.5 }),
    };
  }, [balloons, color]);
  useEffect(() => () => {
    res.mats.forEach((m) => m.dispose());
    [res.body, res.knot, res.string, res.knotMat, res.stringMat].forEach((r) => r.dispose());
  }, [res]);

  const refs = useRef([]);
  const stringMesh = useRef();
  const strings = useRef(null);
  const lastUp = useRef(-9); // 마지막으로 풍선이 출발한 시각
  const acc = useRef(0); // 끈 계산용으로 쌓인 시간
  // 풍선마다 움직임 상태: e = 높이(0 바닥 ~ 1 천장), v = 속도, until = 이때까지 떠 있음
  const st = useRef(null);
  const read = useAudioReact(audioRef, REACT);

  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime, d = Math.min(dt, 0.05);
    if (st.current?.length !== balloons.length) {
      st.current = balloons.map(() => ({ e: isAlbum ? 1 : 0, v: 0, until: isAlbum ? Infinity : -1, glow: 0 }));
      strings.current = balloons.map((b) => makeString(
        b.stringLen, b.phase, b.x, (isAlbum ? b.ceil : b.floor) - b.r * 1.27, b.z, isAlbum,
      ));
    }
    const s = st.current;

    // 음이 울리면: 음높이에 가까운 줄에서 쉬고 있는 풍선 하나가 떠오르기 시작
    const { hit, pitch } = read(t, d);
    if (hit) {
      const k = pitch ? Math.log(pitch / LOW) / Math.log(HIGH / LOW) : 0.5;
      const col = Math.max(0, Math.min(cols - 1, Math.floor(k * cols)));
      let rest = -1, restCost = Infinity; // 출발할 풍선: 줄이 가깝고 낮게 있는 것
      let up = -1;                         // 이미 떠 있는 풍선 중 같은 줄
      balloons.forEach((b, i) => {
        if (t < s[i].until) {
          if (up < 0 || Math.abs(b.col - col) < Math.abs(balloons[up].col - col)) up = i;
          return;
        }
        const cost = Math.abs(b.col - col) + s[i].e * 6;
        if (cost < restCost) { rest = i; restCost = cost; }
      });
      if (rest >= 0 && t - lastUp.current > EACH) {
        s[rest].until = t + (1 - s[rest].e) / RISE + HOLD;
        s[rest].glow = 1;
        lastUp.current = t;
      } else if (up >= 0) {
        // 나머지 음은 떠 있는 풍선이 은은하게 빛나며 살짝 들썩임
        s[up].v += NUDGE * hit;
        s[up].glow = Math.max(s[up].glow, 0.6);
      }
    }

    acc.current = Math.min(acc.current + d, STEP * 4);
    const steps = Math.floor(acc.current / STEP);
    acc.current -= steps * STEP;

    balloons.forEach((b, i) => {
      const m = refs.current[i], p = s[i];
      if (!m) return;

      // 부력과 공기 저항이 비기는 속도로 서서히 다가감 → 천천히 출발, 일정하게 상승, 끝에서 스르르 멈춤
      const to = t < p.until
        ? RISE * THREE.MathUtils.clamp((1 - p.e) / SOFT, -1, 1)
        : -SINK * THREE.MathUtils.clamp(p.e / 0.2, 0.15, 1);
      p.v = THREE.MathUtils.damp(p.v, to, LAZY * b.speed, d);
      p.e += p.v * d;
      if (p.e < 0) { p.e = 0; p.v = 0; }
      p.glow = THREE.MathUtils.damp(p.glow, 0, 2.5, d);
      res.mats[i].uniforms.uGlow.value = p.glow;

      const air = Math.min(1, p.e * 2); // 바닥에선 안 흔들림
      const ft = t * FLOAT_SPEED * b.speed + b.phase;
      // 움직이는 중간 높이에서 가장 크게 흘러가고, 다 올라가면 제자리에서 둥실
      const drift = Math.sin(Math.min(1, Math.max(0, p.e)) * Math.PI) * size * DRIFT;
      const sway = Math.sin(p.e * 5 + b.phase) * drift + (Math.sin(ft) * 0.7 + Math.sin(ft * 1.9 + b.phase) * 0.3) * size * FLOAT * air;
      m.position.set(
        b.x + sway,
        THREE.MathUtils.lerp(b.floor, b.ceil, p.e) + Math.sin(ft * 1.4) * size * FLOAT * air,
        b.z + Math.cos(p.e * 4 + b.phase) * drift * 0.6 + Math.cos(ft * 0.8) * size * FLOAT * air,
      );
      m.rotation.z = THREE.MathUtils.damp(m.rotation.z, -sway / size * 1.6 + Math.sin(ft * 0.7) * 0.05 * air, 3, d);

      // 끈: 매듭 끝을 따라감
      const knot = b.r * 1.27;
      const ax = m.position.x + Math.sin(m.rotation.z) * knot;
      const ay = m.position.y - Math.cos(m.rotation.z) * knot;
      for (let n = 0; n < steps; n++) {
        moveString(strings.current[i], ax, ay, m.position.z, isAlbum ? -Infinity : size * FLOOR_Y, size, t);
      }
      drawString(res.string.attributes.position.array, i, strings.current[i], size);
    });
    stringMesh.current.geometry.attributes.position.needsUpdate = true;
  });

  return (
    // 목록 화면에선 덩어리를 가운데로 내려서 다른 오브제와 높이 맞추기
    <group position={[0, isAlbum ? -size * (CEIL_Y - 0.12) : 0, size * ((rows - 1) / 2) * ROW_GAP]}>
      {balloons.map((b, i) => (
        <group key={i} ref={(el) => { refs.current[i] = el; }}>
          <mesh geometry={res.body} material={res.mats[i]} scale={b.r} />
          <mesh
            geometry={res.knot} material={res.knotMat}
            position={[0, -b.r * 1.2, 0]} scale={[b.r * 0.12, b.r * 0.16, b.r * 0.12]}
          />
        </group>
      ))}
      <mesh ref={stringMesh} geometry={res.string} material={res.stringMat} frustumCulled={false} raycast={() => null} />
    </group>
  );
}
