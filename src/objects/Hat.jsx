import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { makeRandom } from './random';
import { useAudioReact } from '../lib/audioLevel';
import { NOISE3, RAINBOW, f } from './glsl';

// ── 조절용 숫자 ──────────────────────────────
const FOLDS = 46;          // 구긴 횟수 (많을수록 자잘하게 구겨짐)
const REST = 0.4;          // 평소 무지갯빛 밝기 (낮을수록 번쩍임이 도드라짐)
const FLASH = 1.5;         // 하이햇이 칠 때 전체가 번쩍이는 세기
const FLASH_TIME = 0.045;  // 번쩍임이 사라지는 시간(초) — 1~2프레임
const WAVE = 1.8;          // 퍼지는 무지갯빛 물결 세기
const WAVE_SPEED = 3.6;    // 물결이 퍼지는 빠르기
const WAVE_TIME = 0.22;    // 물결이 사라지는 시간(초)
const WAVE_PUSH = 0.035;   // 물결이 지나갈 때 필름이 들썩이는 정도

const HIT = { hit: { sens: 1.6, floor: 0.0035, minGap: 0.085 } };
const WAVES = 6;

// 네모난 비닐을 무작위 면으로 계속 접어서 구긴 모양 만들기
function makeCrumple(seed) {
  const rand = makeRandom(seed);
  const N = 62; // 비닐을 나누는 칸 수
  const g = new THREE.PlaneGeometry(2.9, 2.9, N, N);
  const pos = g.attributes.position;
  // 격자를 흔들어서 접힌 면이 규칙적으로 보이지 않게
  const cell = 2.9 / N;
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, pos.getX(i) + (rand() - 0.5) * cell * 0.8);
    pos.setY(i, pos.getY(i) + (rand() - 0.5) * cell * 0.8);
  }
  const v = new THREE.Vector3(), n = new THREE.Vector3(), c = new THREE.Vector3();
  const folds = Array.from({ length: FOLDS }, (_, i) => {
    const a = rand() * Math.PI * 2, z = rand() * 2 - 1;
    n.set(Math.cos(a) * Math.sqrt(1 - z * z), Math.sin(a) * Math.sqrt(1 - z * z), z);
    return { n: n.clone(), at: 0.8 - 0.42 * (i / FOLDS) + (rand() - 0.5) * 0.3, s: 0.35 + rand() * 0.6 };
  });
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // 비닐을 공처럼 오므린 뒤 접기
    const r = Math.hypot(v.x, v.y), a = r * 1.55;
    v.set((v.x / (r || 1)) * Math.sin(a), (v.y / (r || 1)) * Math.sin(a) * 0.9, Math.cos(a) * 0.8);
    v.multiplyScalar(1.05 - 0.12 * r);
    for (const fo of folds) {
      const d = v.dot(fo.n) - fo.at;
      if (d > 0) v.addScaledVector(fo.n, -d * (1 + fo.s)); // 면 바깥쪽을 안으로 접음
    }
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  // 가운데로 옮기고 크기를 1로
  g.computeBoundingBox();
  g.boundingBox.getCenter(c);
  g.translate(-c.x, -c.y, -c.z);
  g.computeBoundingSphere();
  const k = 1 / g.boundingSphere.radius;
  g.scale(k, k, k);
  g.deleteAttribute('normal');
  return g;
}

const vert = /* glsl */`
  uniform vec4 uWave[${WAVES}];   // xyz: 시작 위치, w: 지난 시간
  uniform float uAmp[${WAVES}];
  varying vec3 vP; varying vec3 vView; varying float vWave;
  void main(){
    vP = position;
    vWave = 0.0;
    for (int i = 0; i < ${WAVES}; i++){
      float age = uWave[i].w;
      float x = (distance(position, uWave[i].xyz) - age * ${f(WAVE_SPEED)}) / 0.28;
      vWave += uAmp[i] * exp(-x * x) * exp(-age / ${f(WAVE_TIME)});
    }
    vec3 p = position * (1.0 + ${f(WAVE_PUSH)} * vWave);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vView = mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;

const frag = /* glsl */`
  uniform float uTime, uFlash;
  varying vec3 vP; varying vec3 vView; varying float vWave;
  ${NOISE3}
  ${RAINBOW}
  void main(){
    vec3 n = normalize(cross(dFdx(vView), dFdy(vView)));   // 접힌 면마다 딱 떨어지는 방향
    vec3 v = normalize(-vView);
    if (dot(n, v) < 0.0) n = -n;
    float nv = dot(n, v);
    vec3 r = reflect(-v, n);

    // 막 두께: 면마다, 자리마다 조금씩 달라서 색이 갈라짐
    float thick = n3(vP * 2.2 + 7.0) * 1.1;
    vec3 col = rainbow(thick + nv * 1.5 + dot(r, vec3(0.5, 0.35, 0.0)) + vWave * 0.35 + uTime * 0.015);
    col = mix(col, vec3(0.25, 0.75, 0.95), 0.22);          // 청록·파랑이 바탕
    col *= col * 1.25;

    // 조명이 비치는 면만 밝고 나머지는 어두움
    float a = smoothstep(0.35, 0.95, n3(r * 2.3 + 3.0));
    float b = smoothstep(0.72, 0.98, n3(r * 4.6 + 11.0));
    float edge = pow(1.0 - nv, 3.0);
    float lit = 0.1 + 1.5 * a + 0.7 * edge;
    vec3 c = col * lit * ${f(REST)} + vec3(0.8, 0.95, 1.0) * b * 0.5 * ${f(REST)};

    // 하이햇: 순간 번쩍 + 표면을 훑고 가는 무지갯빛
    vec3 hot = rainbow(thick * 1.6 + nv * 2.2 + vWave * 0.8);
    c += (hot * 0.75 + 0.25) * (0.2 + lit) * uFlash * ${f(FLASH)} * 0.6;
    c += hot * (0.35 + lit) * vWave * ${f(WAVE)} * 0.6;

    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
  }`;

// 하이햇: 구겨진 홀로그램 필름 — 칠 때마다 무지갯빛이 번쩍이고 물결로 퍼졌다가 사라짐
export default function Hat({ size = 3, seed = 'hat', audioRef }) {
  const geo = useMemo(() => makeCrumple(seed), [seed]);
  useEffect(() => () => geo.dispose(), [geo]);
  const rand = useMemo(() => makeRandom(seed + 'wave'), [seed]);

  const uniforms = useMemo(() => ({
    uTime: { value: 0 }, uFlash: { value: 0 },
    uWave: { value: Array.from({ length: WAVES }, () => new THREE.Vector4(0, 0, 0, 9)) },
    uAmp: { value: new Float32Array(WAVES) },
  }), []);

  const read = useAudioReact(audioRef, HIT);
  const matRef = useRef();
  const next = useRef(0);

  useFrame(({ clock }, dt) => {
    const u = matRef.current.uniforms;
    const { hit } = read(clock.elapsedTime, dt);
    u.uTime.value += dt;
    u.uFlash.value *= Math.exp(-dt / FLASH_TIME);
    for (const w of u.uWave.value) w.w += dt;
    if (hit) {
      u.uFlash.value = hit;
      // 필름 위 아무 점에서 물결 시작
      const p = geo.attributes.position, i = Math.floor(rand() * p.count), k = next.current;
      u.uWave.value[k].set(p.getX(i), p.getY(i), p.getZ(i), 0);
      u.uAmp.value[k] = hit;
      next.current = (k + 1) % WAVES;
    }
  });

  return (
    <mesh geometry={geo} scale={(size / 2) * 1.15} rotation={[0.2, 0, -0.35]}>
      <shaderMaterial
        ref={matRef} uniforms={uniforms}
        vertexShader={vert} fragmentShader={frag} side={THREE.DoubleSide}
      />
    </mesh>
  );
}
