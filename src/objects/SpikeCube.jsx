import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { makeRandom } from './random';
import { useAudioReact } from '../lib/audioLevel';
import { NOISE3, f } from './glsl';

// ── 조절용 숫자 ──────────────────────────────
const GRID = 11;          // 한 면을 나누는 칸 수 (클수록 돌기가 촘촘)
const CUBE = 0.5;         // 정육면체 한 변 (size 배율)
const SPIKE = 0.36;       // 제일 긴 돌기 길이 (size 배율)
const ATTACK = 45;        // 튀어나오는 빠르기
const RELEASE = 9;        // 들어가는 빠르기
const SHARP = 1.5;        // 클수록 큰 소리에만 반응
const ANGLE = [0.5, 0.65, 0.12]; // 정육면체가 보이는 각도

const BANDS = 8; // 음역대 개수: 돌기마다 담당 음역대가 달라서 음에 따라 다른 곳이 튀어나옴
const REACT = { hit: { sens: 1.25, floor: 0.015, minGap: 0.1 }, bands: { n: BANDS, min: 170, max: 5000 } };

// 면을 조각조각 깨고, 조각마다 바깥으로 자랄 수 있는 뿔을 세움
function makeShards(seed) {
  const rand = makeRandom(seed);
  const pos = [], grow = [], info = []; // info: 담당 음역대, 조각 번호(난수), 뿔 끝인지
  const n = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3();
  const dir = new THREE.Vector3(), mid = new THREE.Vector3();

  for (let face = 0; face < 6; face++) {
    const axis = face % 3, sign = face < 3 ? 1 : -1;
    n.set(0, 0, 0).setComponent(axis, sign);
    u.set(0, 0, 0).setComponent((axis + 1) % 3, 1);
    v.set(0, 0, 0).setComponent((axis + 2) % 3, sign);

    // 격자점을 흔들어서 유리 조각처럼 불규칙하게 (모서리 점은 모서리 위에 그대로)
    const pt = [];
    for (let j = 0; j <= GRID; j++) {
      for (let i = 0; i <= GRID; i++) {
        const inner = i > 0 && j > 0 && i < GRID && j < GRID;
        const x = (i + (inner ? (rand() - 0.5) * 0.9 : 0)) / GRID - 0.5;
        const y = (j + (inner ? (rand() - 0.5) * 0.9 : 0)) / GRID - 0.5;
        pt.push(new THREE.Vector3().addScaledVector(n, 0.5).addScaledVector(u, x).addScaledVector(v, y));
      }
    }
    for (let j = 0; j < GRID; j++) {
      for (let i = 0; i < GRID; i++) {
        const a = pt[j * (GRID + 1) + i], b = pt[j * (GRID + 1) + i + 1];
        const c = pt[(j + 1) * (GRID + 1) + i + 1], d = pt[(j + 1) * (GRID + 1) + i];
        for (const tri of rand() < 0.5 ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]]) {
          mid.copy(tri[0]).add(tri[1]).add(tri[2]).divideScalar(3);
          // 면에서 똑바로 + 중심에서 바깥으로 + 제멋대로
          dir.copy(mid).normalize().multiplyScalar(0.9).addScaledVector(n, 0.7);
          dir.x += (rand() - 0.5) * 0.7; dir.y += (rand() - 0.5) * 0.7; dir.z += (rand() - 0.5) * 0.7;
          dir.normalize();
          const len = 0.1 + 0.9 * rand() ** 4; // 대부분 짧고 몇 개만 길게
          const band = Math.floor(rand() * BANDS), id = rand();
          for (let k = 0; k < 3; k++) {
            const p = tri[k], q = tri[(k + 1) % 3];
            pos.push(p.x, p.y, p.z, q.x, q.y, q.z, mid.x, mid.y, mid.z);
            grow.push(0, 0, 0, 0, 0, 0, dir.x * len, dir.y * len, dir.z * len);
            info.push(band, id, 0, band, id, 0, band, id, 1);
          }
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aGrow', new THREE.Float32BufferAttribute(grow, 3));
  g.setAttribute('aInfo', new THREE.Float32BufferAttribute(info, 3));
  return g;
}

const vert = /* glsl */`
  attribute vec3 aGrow, aInfo;
  uniform float uBand[${BANDS}];
  uniform float uPunch;
  varying vec3 vView; varying float vTip; varying float vId; varying float vOut;
  void main(){
    float e = clamp(uBand[int(aInfo.x)] * 0.85 + uPunch * 0.35 * aInfo.y, 0.0, 1.25);
    vOut = e;
    vTip = aInfo.z;
    vId = aInfo.y;
    vec3 p = position + aGrow * e * ${f(SPIKE / CUBE)};
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vView = mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;

const frag = /* glsl */`
  varying vec3 vView; varying float vTip; varying float vId; varying float vOut;
  ${NOISE3}
  void main(){
    vec3 n = normalize(cross(dFdx(vView), dFdy(vView)));
    vec3 v = normalize(-vView);
    if (dot(n, v) < 0.0) n = -n;
    n = normalize(n + (vec3(fract(vId * 17.3), fract(vId * 41.7), 0.5) - 0.5) * 0.28); // 조각마다 살짝 다른 각도
    vec3 r = reflect(-v, n);
    float nv = max(dot(n, v), 0.0);

    // 흑백 대비가 센 유리: 조명이 비치는 조각은 하얗게, 나머지는 검게
    float lightA = smoothstep(0.72, 0.9, dot(r, normalize(vec3(-0.35, 0.8, 0.45))));
    float lightB = smoothstep(0.82, 0.96, dot(r, normalize(vec3(0.8, 0.1, 0.5))));
    float streak = smoothstep(0.55, 0.8, n3(r * 5.0 + vId * 2.0));
    float c = 0.004 + 0.02 * pow(fract(vId * 7.7), 3.0) + 0.35 * pow(fract(vId * 7.7), 14.0) + lightA * 0.8 + lightB * 0.45 + streak * 0.025 + pow(1.0 - nv, 4.0) * 0.4;

    // 튀어나온 돌기는 끝으로 갈수록 하얗게
    float tip = smoothstep(0.05, 0.6, vTip) * smoothstep(0.08, 0.5, vOut);
    float white = smoothstep(0.35, 0.6, fract(vId * 23.1 + 0.2 * n.y));    // 하얀 돌기와 검은 돌기를 섞음
    float bright = smoothstep(0.15, 0.85, 0.75 * nv + 0.5 * n.y);
    c = mix(c, mix(0.04, 1.15, bright), tip * white);
    gl_FragColor = vec4(vec3(c) * vec3(0.98, 0.99, 1.0), 1.0);
    #include <colorspace_fragment>
  }`;

// 메인 신스: 검은 유리 정육면체 — 신스가 울리면 음에 맞춰 날카로운 돌기가 튀어나옴
export default function SpikeCube({ size = 3, seed = 'cube', audioRef }) {
  const geo = useMemo(() => makeShards(seed), [seed]);
  useEffect(() => () => geo.dispose(), [geo]);
  const uniforms = useMemo(() => ({
    uBand: { value: new Float32Array(BANDS) }, uPunch: { value: 0 },
  }), []);
  const read = useAudioReact(audioRef, REACT);
  const matRef = useRef();
  const pushRef = useRef();

  useFrame(({ clock }, dt) => {
    const u = matRef.current.uniforms, d = Math.min(dt, 0.05);
    const { hit, norm, bands } = read(clock.elapsedTime, d);
    const loud = Math.min(1, norm * 1.3); // 전체가 조용해지면 돌기도 같이 들어감
    for (let i = 0; i < BANDS; i++) {
      const to = bands[i] ** SHARP * loud;
      const now = u.uBand.value[i];
      u.uBand.value[i] = THREE.MathUtils.damp(now, to, to > now ? ATTACK : RELEASE, d);
    }
    u.uPunch.value = hit || u.uPunch.value * Math.exp(-d * 10);
    pushRef.current.scale.setScalar(size * CUBE * (1 + 0.05 * u.uPunch.value));
  });

  return (
    <group rotation={ANGLE}>
      <mesh ref={pushRef} geometry={geo} scale={size * CUBE} frustumCulled={false}>
        <shaderMaterial
          ref={matRef} uniforms={uniforms}
          vertexShader={vert} fragmentShader={frag} side={THREE.DoubleSide}
        />
      </mesh>
    </group>
  );
}
