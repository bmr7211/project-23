import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useAudioReact } from '../lib/audioLevel';
import { useStudioEnv } from '../lib/studioEnv';
import { f } from './glsl';

// ── 조절용 숫자 (길이는 반지름 = 1 기준) ──────────
const RINGS = 15;         // 고리 개수
const DISC = 0.2;         // 가운데 원판 반지름
const CONE = 0.46;        // 가운데가 솟은 높이
const GROOVE = 0.13;      // 고리 사이 홈 깊이
const TILT = 0.78;        // 윗면이 보이게 앞으로 기울이는 각도

const DIP = 0.95;          // 킥 한 번에 가운데가 꺼지는 깊이 (CONE보다 크면 움푹 들어감)
const DIP_W = 0.5;        // 꺼지는 넓이
const SPRING = 21;        // 되돌아오는 빠르기
const DAMP = 0.38;        // 출렁임 (작을수록 여러 번 출렁, 1이면 출렁임 없이 복귀)
const DELAY = 0.14;       // 가운데 움직임이 가장자리까지 퍼지는 시간(초)

const HIT = { hit: { sens: 1.6, floor: 0.04, minGap: 0.16 } };
const STEP = 1 / 120;     // 스프링 계산 간격
const HIST = 24;          // 가장자리 지연용 기록 칸 수

// 단면(반지름, 높이) 선을 한 바퀴 돌려서 고리 모양 만들기
function makeGeometry() {
  const pts = [[0, CONE], [DISC, CONE]];
  const pitch = (1 - DISC) / RINGS;
  for (let i = 0; i < RINGS; i++) {
    const r = DISC + i * pitch;
    const top = CONE * (1 - (i + 1) / RINGS) ** 1.25;
    const b = pitch * 0.12; // 모서리 둥글림
    pts.push(
      [r + pitch * 0.06, top - GROOVE],     // 홈 바닥
      [r + pitch * 0.34, top - GROOVE],
      [r + pitch * 0.40, top - b],          // 고리 안쪽 벽
      [r + pitch * 0.40 + b, top],          // 둥근 모서리
      [r + pitch - b, top - pitch * 0.1],   // 고리 윗면
      [r + pitch, top - pitch * 0.1 - b],
    );
  }
  pts.push([1, -GROOVE * 1.4]);

  const SEG = 144;
  const pos = [], nor = [], idx = [];
  for (let k = 0; k < pts.length - 1; k++) {
    const [r0, y0] = pts[k], [r1, y1] = pts[k + 1];
    const len = Math.hypot(r1 - r0, y1 - y0) || 1;
    const nr = -(y1 - y0) / len, ny = (r1 - r0) / len;
    const base = pos.length / 3;
    for (let s = 0; s <= SEG; s++) {
      const a = (s / SEG) * Math.PI * 2, c = Math.cos(a), n = Math.sin(a);
      pos.push(r0 * c, y0, r0 * n, r1 * c, y1, r1 * n);
      nor.push(nr * c, ny, nr * n, nr * c, ny, nr * n);
      if (s < SEG) {
        const i = base + s * 2;
        idx.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

// 킥: 검은 동심원 고리가 가운데로 솟아 있다가, 킥이 울리면 가운데가 움푹 꺼지고 되돌아옴
export default function Kick({ size = 3, audioRef }) {
  const env = useStudioEnv();
  const geo = useMemo(() => makeGeometry(), []);
  useEffect(() => () => geo.dispose(), [geo]);

  const uniforms = useMemo(() => ({ uDip: { value: new Float32Array(HIST) } }), []);
  const mat = useMemo(() => {
    const m = new THREE.MeshPhysicalMaterial({
      color: '#34343a', metalness: 0.85, roughness: 0.27,
      envMap: env, envMapIntensity: 2.2, side: THREE.DoubleSide,
    });
    m.onBeforeCompile = (s) => {
      s.uniforms.uDip = uniforms.uDip;
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>
          uniform float uDip[${HIST}];
          // 반지름 r에서 꺼지는 양: 멀수록 늦게 따라옴 → 물결처럼 퍼짐
          float dipAt(float r){
            r = max(r, ${f(DISC)});   // 가운데 원판은 평평한 채로 움직임
            float x = clamp(r, 0.0, 1.0) * ${f(HIST - 1.01)};
            int i = int(x);
            return -mix(uDip[i], uDip[i + 1], fract(x)) * exp(-r * r / ${f(DIP_W * DIP_W)});
          }`)
        .replace('#include <beginnormal_vertex>', `
          vec3 objectNormal = normal;
          float kR = length(position.xz);
          vec2 kDir = position.xz / max(kR, 1e-4);
          float kSlope = (dipAt(kR + 0.01) - dipAt(max(kR - 0.01, 0.0))) / 0.02;
          objectNormal.xz -= kDir * kSlope * normal.y;   // 꺼진 만큼 빛 받는 방향도 바꿈
          objectNormal = normalize(objectNormal);`)
        .replace('#include <begin_vertex>', `
          vec3 transformed = position;
          transformed.y += dipAt(kR);`);
    };
    return m;
  }, [env, uniforms]);
  useEffect(() => () => mat.dispose(), [mat]);

  const read = useAudioReact(audioRef, HIT);
  const st = useRef({ y: 0, v: 0, acc: 0, log: new Float32Array(Math.ceil(DELAY / STEP) + 2) });

  useFrame(({ clock }, dt) => {
    const s = st.current;
    const d = Math.min(dt, 0.1);
    const { hit } = read(clock.elapsedTime, d);
    if (hit) s.v = Math.max(s.v, 0) + DIP * SPRING * 1.65 * hit;

    // 스프링: 꺼졌다가 출렁이며 제자리로
    s.acc += d;
    while (s.acc >= STEP) {
      s.acc -= STEP;
      s.v += (-SPRING * SPRING * s.y - 2 * DAMP * SPRING * s.v) * STEP;
      s.y = Math.min(s.y + s.v * STEP, DIP * 1.2);
      s.log.copyWithin(1, 0);
      s.log[0] = s.y;
    }
    const u = uniforms.uDip.value;
    for (let i = 0; i < HIST; i++) u[i] = s.log[Math.round((i / (HIST - 1)) * (s.log.length - 2))];
  });

  return (
    <group scale={(size / 2) * 1.2} rotation={[TILT, 0, 0]}>
      <mesh geometry={geo} material={mat} position={[0, -CONE * 0.35, 0]} />
    </group>
  );
}
