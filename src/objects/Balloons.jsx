import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { makeRandom } from './random';
import { useAudioReact } from '../lib/audioLevel';
import { RAINBOW } from './glsl';

// ── 조절용 숫자 ──────────────────────────────
const POP = 8.5;          // 음이 울릴 때 튀어오르는 빠르기
const BOUNCE = 0.42;      // 천장에서 통통 튕기는 정도 (작을수록 많이 튕김, 1이면 안 튕김)
const HOLD = 0.9;         // 튀어오른 뒤 천장에 머무는 시간(초)
const SINK = 0.5;         // 다시 가라앉는 빠르기 (작을수록 천천히)
const LOW = 270, HIGH = 1300; // 아르페지오 음높이 범위(Hz): 낮은 음은 왼쪽, 높은 음은 오른쪽 풍선

// ── 떠 있을 때 둥둥 (size 배율) ──
const FLOAT = 0.018;      // 흔들리는 폭
const FLOAT_SPEED = 0.9;  // 흔들리는 빠르기

// ── 배열·간격 (전부 size 배율) ──
const R = 0.098;          // 풍선 반지름
const COL_GAP = 0.215;    // 가로 간격
const ROW_GAP = 0.25;     // 앞뒤 간격
const JITTER = 0.028;     // 불규칙한 정도
const CEIL_Y = 0.37;      // 튀어올라 닿는 높이
const CEIL_JITTER = 0.08; // 풍선마다 높이 차이
const FLOOR_Y = -0.56;    // 쉬고 있을 때 높이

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

// 아르페지오 신스: 투명한 헬륨풍선이 음을 따라 하나씩 튀어오름 (음이 높을수록 오른쪽)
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
          stringLen: size * (0.24 + rand() * 0.16),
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
      string: new THREE.CylinderGeometry(1, 1, 1, 4),
      knotMat: new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.45 }),
      stringMat: new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35 }),
    };
  }, [balloons, color]);
  useEffect(() => () => {
    res.mats.forEach((m) => m.dispose());
    [res.body, res.knot, res.string, res.knotMat, res.stringMat].forEach((r) => r.dispose());
  }, [res]);

  const refs = useRef([]);
  const stringRefs = useRef([]);
  // 풍선마다 움직임 상태: e = 높이(0 바닥 ~ 1 천장), v = 속도, until = 이때까지 떠 있음
  const st = useRef(null);
  const read = useAudioReact(audioRef, REACT);

  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime, d = Math.min(dt, 0.05);
    if (st.current?.length !== balloons.length) {
      st.current = balloons.map(() => ({ e: isAlbum ? 1 : 0, v: 0, until: isAlbum ? Infinity : -1, glow: 0 }));
    }
    const s = st.current;

    // 음이 울리면: 음높이에 맞는 줄에서 제일 낮게 있는 풍선 하나를 튕겨 올림
    const { hit, pitch } = read(t, d);
    if (hit) {
      const k = pitch ? Math.log(pitch / LOW) / Math.log(HIGH / LOW) : 0.5;
      const col = Math.max(0, Math.min(cols - 1, Math.floor(k * cols)));
      let pick = -1;
      balloons.forEach((b, i) => {
        if (b.col === col && (pick < 0 || s[i].e < s[pick].e)) pick = i;
      });
      const p = s[pick];
      p.until = t + HOLD;
      p.v = Math.max(p.v, POP * (0.35 + 0.25 * hit));
      p.glow = 1;
    }

    balloons.forEach((b, i) => {
      const m = refs.current[i], p = s[i];
      if (!m) return;

      if (t < p.until) {
        // 천장으로 튀어올라 통통 튕김
        p.v += (POP * POP * (1 - p.e) - 2 * BOUNCE * POP * p.v) * d;
      } else {
        // 힘이 빠지면 천천히 가라앉음
        p.v = THREE.MathUtils.damp(p.v, -SINK, 3, d);
      }
      p.e += p.v * d;
      if (p.e < 0) { p.e = 0; p.v = 0; }
      p.glow = THREE.MathUtils.damp(p.glow, 0, 5, d);
      res.mats[i].uniforms.uGlow.value = p.glow;

      const air = Math.min(1, p.e * 2); // 바닥에선 안 흔들림
      const ft = t * FLOAT_SPEED * b.speed + b.phase;
      m.position.set(
        b.x + Math.sin(ft) * size * FLOAT * air,
        THREE.MathUtils.lerp(b.floor, b.ceil, p.e) + Math.sin(ft * 1.4) * size * FLOAT * air,
        b.z + Math.cos(ft * 0.8) * size * FLOAT * air,
      );
      // 빠르게 움직일 때 위아래로 살짝 늘어남
      const st_ = THREE.MathUtils.clamp(p.v * 0.035, -0.08, 0.16);
      m.scale.set(1 - st_ * 0.5, 1 + st_, 1 - st_ * 0.5);
      m.rotation.z = Math.sin(ft * 0.7) * 0.1 * air;

      // 줄은 떠오른 만큼 늘어짐 (바닥을 뚫지 않게)
      stringRefs.current[i].scale.y = Math.max(0.001, Math.min(1, p.e * 1.5));
    });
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
          <group position={[0, -b.r * 1.27, 0]} ref={(el) => { stringRefs.current[i] = el; }}>
            <mesh
              geometry={res.string} material={res.stringMat}
              position={[0, -b.stringLen / 2, 0]} scale={[size * 0.0014, b.stringLen, size * 0.0014]}
            />
          </group>
        </group>
      ))}
    </group>
  );
}
