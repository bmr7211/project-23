import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useAudioReact } from '../lib/audioLevel';
import { useStudioEnv } from '../lib/studioEnv';
import { NOISE3, f } from './glsl';

// ── 조절용 숫자 ──────────────────────────────
const REST_CREASE = 0.05;  // 조용할 때 주름 깊이
const CREASE = 0.2;        // 목소리가 제일 클 때 더해지는 주름 깊이
const TWIST = 1.5;         // 목소리에 따라 비틀리는 정도
const SWELL = 0.07;        // 목소리에 따라 부푸는 정도
const FLOW = 0.16;         // 주름이 흘러가는 빠르기
const SCALE = 1.45;        // 주름 크기 (작을수록 큼직한 주름)
const GRAIN = 0.35;        // 가죽 결 진하기
const ATTACK = 14;         // 주름이 잡히는 빠르기
const RELEASE = 3.5;       // 주름이 풀리는 빠르기

const REACT = { hit: { sens: 1.6, floor: 0.03, minGap: 0.2 } };
const DETAIL = 96;

// 정육면체를 부풀린 구 (극점이 없어서 주름이 한 점에 몰리지 않음)
function makeSphere() {
  const g = new THREE.BoxGeometry(2, 2, 2, DETAIL, DETAIL, DETAIL);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const x = v.x * v.x, y = v.y * v.y, z = v.z * v.z;
    p.setXYZ(i,
      v.x * Math.sqrt(1 - y / 2 - z / 2 + (y * z) / 3),
      v.y * Math.sqrt(1 - z / 2 - x / 2 + (z * x) / 3),
      v.z * Math.sqrt(1 - x / 2 - y / 2 + (x * y) / 3));
  }
  g.setAttribute('normal', p.clone());
  return g;
}

const HEAD = /* glsl */`
  uniform float uVoice, uTime;
  varying vec3 vDir; varying float vFold;
  ${NOISE3}
  // 주름 골짜기: 0 평평 ~ 1 골
  float fold(vec3 p){
    vec3 w = vec3(n3(p + 3.1), n3(p + 17.7), n3(p + 41.3)) - 0.5;
    p += w * 1.5;
    float a = 1.0 - abs(2.0 * n3(p * vec3(1.0, 0.62, 1.0)) - 1.0);
    float b = 1.0 - abs(2.0 * n3(p * 2.2 + 9.0) - 1.0);
    return pow(a, 5.0) + 0.42 * pow(b, 5.0);
  }
  // 구 위의 방향 d → 주름 잡힌 위치
  vec3 wrinkle(vec3 d, out float fo){
    float s = uVoice * ${f(TWIST)} * d.y;                       // 위아래를 반대로 비틀기
    vec3 q = vec3(cos(s) * d.x - sin(s) * d.z, d.y, sin(s) * d.x + cos(s) * d.z);
    fo = fold(q * ${f(SCALE)} + vec3(0.0, uTime * ${f(FLOW)}, 0.0));
    float puff = 0.08 * (n3(d * 1.6 + uTime * 0.1) - 0.5);
    float r = 0.9 + ${f(SWELL)} * uVoice + puff - fo * (${f(REST_CREASE)} + ${f(CREASE)} * uVoice);
    return d * r;
  }
`;

// 메인 보컬: 가죽으로 감싼 덩어리 — 목소리에 맞춰 비틀리며 주름이 깊어졌다 풀림
export default function LeatherOrb({ size = 3, color = '#6d0f18', audioRef }) {
  const env = useStudioEnv();
  const geo = useMemo(() => makeSphere(), []);
  useEffect(() => () => geo.dispose(), [geo]);
  const uniforms = useMemo(() => ({ uVoice: { value: 0 }, uTime: { value: 0 } }), []);

  const mat = useMemo(() => {
    const m = new THREE.MeshPhysicalMaterial({
      color, roughness: 0.42, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.28,
      envMap: env, envMapIntensity: 0.9,
    });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, uniforms);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\n${HEAD}`)
        .replace('#include <beginnormal_vertex>', /* glsl */`
          vec3 d0 = normalize(position);
          vec3 tA = normalize(abs(d0.y) < 0.9 ? cross(d0, vec3(0.0, 1.0, 0.0)) : cross(d0, vec3(1.0, 0.0, 0.0)));
          vec3 tB = cross(d0, tA);
          float f0, f1;
          vec3 p0 = wrinkle(d0, f0);
          // 옆 두 점도 주름을 잡아보고 그 기울기로 빛 받는 방향 계산
          vec3 pA = wrinkle(normalize(d0 + tA * 0.014), f1);
          vec3 pB = wrinkle(normalize(d0 + tB * 0.014), f1);
          vec3 objectNormal = normalize(cross(pA - p0, pB - p0));
          if (dot(objectNormal, d0) < 0.0) objectNormal = -objectNormal;
          vDir = d0; vFold = f0;`)
        .replace('#include <begin_vertex>', 'vec3 transformed = p0;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vDir; varying float vFold;\n${NOISE3}`)
        // 골짜기는 어둡게, 살짝 닳은 부분은 밝게
        .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
          diffuseColor.rgb *= mix(1.0, 0.16, smoothstep(0.15, 1.1, vFold));
          diffuseColor.rgb *= 0.85 + 0.3 * n3(vDir * 5.0);`)
        // 가죽 결 (자잘한 우둘투둘함)
        .replace('#include <normal_fragment_maps>', /* glsl */`#include <normal_fragment_maps>
          {
            float g = n3(vDir * 46.0) * 0.6 + n3(vDir * 95.0) * 0.4;
            vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
            vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
            float det = dot(sx, r1);
            vec3 grad = sign(det) * (dFdx(g) * r1 + dFdy(g) * r2) * ${f(GRAIN * 0.05)};
            normal = normalize(abs(det) * normal - grad);
          }`);
    };
    return m;
  }, [color, env, uniforms]);
  useEffect(() => () => mat.dispose(), [mat]);

  const read = useAudioReact(audioRef, REACT);
  const st = useRef({ voice: 0, time: 0 });
  useFrame(({ clock }, dt) => {
    const s = st.current, d = Math.min(dt, 0.05);
    const { norm } = read(clock.elapsedTime, d);
    s.voice = THREE.MathUtils.damp(s.voice, norm, norm > s.voice ? ATTACK : RELEASE, d);
    s.time += d * (1 + 3 * s.voice); // 노래할 때 주름이 더 빨리 흐름
    uniforms.uVoice.value = s.voice;
    uniforms.uTime.value = s.time;
  });

  return <mesh geometry={geo} material={mat} scale={size / 2} frustumCulled={false} raycast={() => null} />;
}
