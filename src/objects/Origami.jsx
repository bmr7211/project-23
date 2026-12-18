import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useAudioReact } from '../lib/audioLevel';
import { useStudioEnv } from '../lib/studioEnv';
import { NOISE3, f } from './glsl';

// ── 조절용 숫자 (길이는 반지름 = 1 기준) ──────────
const SIDES = 6;           // 위에서 본 모양 (6 = 육각형, 4 = 사각형)
const FOLDS = 8;           // 접힌 층 수 (짝수로)
const RADIUS = [0.4, 0.84]; // 양 끝 / 가운데 반지름
const GAP = [0.135, 0.275]; // 한 층 높이: 조용할 때(접힘) / 목소리가 제일 클 때(펼쳐짐)
const PLEAT = [0.36, 0.14]; // 안쪽으로 접혀 들어간 깊이: 조용할 때 / 클 때
const TWIST = 0.5;         // 목소리에 따라 비틀리는 정도
const RISE = 0.035;        // 목소리가 한 층 위로 올라가는 시간(초) → 아래에서 위로 펼쳐짐
const ATTACK = 20;         // 펼쳐지는 빠르기
const RELEASE = 5;         // 다시 접히는 빠르기
const LEAN = [0.3, 0, -0.22]; // 기울어진 각도

const REACT = { hit: { sens: 1.6, floor: 0.03, minGap: 0.2 } };
const STEP = 1 / 120;
const LOG = Math.ceil((RISE * FOLDS) / STEP) + 2;

// 삼각형 목록: [층, 모서리] 세 개씩. 층 -1과 FOLDS+1은 위아래 뚜껑의 가운데 점
const TRIS = [];
for (let k = 0; k < FOLDS; k++) {
  for (let i = 0; i < SIDES; i++) {
    const j = i + 1;
    // 층마다 반 칸씩 어긋나서 마름모꼴로 접힘
    if (k % 2 === 0) TRIS.push([[k, i], [k + 1, i], [k, j]], [[k, j], [k + 1, i], [k + 1, j]]);
    else TRIS.push([[k, i], [k + 1, j], [k, j]], [[k, i], [k + 1, i], [k + 1, j]]);
  }
}
for (let i = 0; i < SIDES; i++) TRIS.push([[-1, 0], [0, i], [0, i + 1]], [[FOLDS + 1, 0], [FOLDS, i + 1], [FOLDS, i]]);

// 층별 목소리 크기(0~1) → 접힌 모양의 꼭짓점들
const ringR = new Float32Array(FOLDS + 1);
const ringY = new Float32Array(FOLDS + 1);
const ringA = new Float32Array(FOLDS + 1);
function foldInto(out, voiceAt) {
  const mix = THREE.MathUtils.lerp;
  let y = 0, a = 0;
  for (let k = 0; k <= FOLDS; k++) {
    const v = voiceAt(k);
    if (k > 0) { y += mix(GAP[0], GAP[1], v); a += TWIST * v * 0.22; }
    const belly = Math.sin((Math.PI * k) / FOLDS) ** 0.8;
    ringR[k] = mix(RADIUS[0], RADIUS[1], belly) * (k % 2 ? 1 : 1 - mix(PLEAT[0], PLEAT[1], v));
    ringY[k] = y;
    ringA[k] = a + (k % 2 ? Math.PI / SIDES : 0);
  }
  let o = 0;
  for (const tri of TRIS) {
    for (const [k, i] of tri) {
      if (k < 0 || k > FOLDS) {
        out[o++] = 0; out[o++] = (k < 0 ? ringY[0] : ringY[FOLDS]) - y / 2; out[o++] = 0;
      } else {
        const t = ringA[k] + (i / SIDES) * Math.PI * 2;
        out[o++] = Math.cos(t) * ringR[k]; out[o++] = ringY[k] - y / 2; out[o++] = Math.sin(t) * ringR[k];
      }
    }
  }
}

function makeGeometry() {
  const g = new THREE.BufferGeometry();
  const n = TRIS.length * 9;
  const pos = new Float32Array(n);
  foldInto(pos, () => 0.5);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aRest', new THREE.BufferAttribute(pos.slice(), 3)); // 가죽 결이 면에 붙어 있게
  const bary = new Float32Array(n);
  for (let i = 0; i < n; i += 9) bary.set([1, 0, 0, 0, 1, 0, 0, 0, 1], i);
  g.setAttribute('aBary', new THREE.BufferAttribute(bary, 3));
  g.computeVertexNormals();
  return g;
}

// 메인 보컬: 종이접기처럼 각지게 접은 가죽 — 목소리가 숨처럼 아래에서 위로 올라가며 접힌 면이 펼쳐짐
export default function Origami({ size = 3, color = '#d8c6a8', audioRef }) {
  const env = useStudioEnv();
  const geo = useMemo(() => makeGeometry(), []);
  useEffect(() => () => geo.dispose(), [geo]);

  const mat = useMemo(() => {
    const m = new THREE.MeshPhysicalMaterial({
      color, roughness: 0.42, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.22,
      envMap: env, envMapIntensity: 0.85, side: THREE.DoubleSide,
    });
    m.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec3 aRest, aBary; varying vec3 vRest, vBary;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vRest = aRest; vBary = aBary;`);
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vRest, vBary;
          ${NOISE3}`)
        // 접힌 선은 살짝 닳아서 밝고, 선 바로 옆은 어둡게
        .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
          {
            vec3 w = fwidth(vBary);
            float e = min(min(vBary.x / w.x, vBary.y / w.y), vBary.z / w.z); // 접힌 선까지 거리(px)
            float near = min(min(vBary.x, vBary.y), vBary.z);
            diffuseColor.rgb *= 0.86 + 0.14 * smoothstep(0.0, 0.1, near);
            diffuseColor.rgb = mix(diffuseColor.rgb * 1.22, diffuseColor.rgb, smoothstep(0.4, 1.6, e));
            diffuseColor.rgb *= 0.92 + 0.16 * n3(vRest * 4.0);
          }`)
        // 가죽 결
        .replace('#include <normal_fragment_maps>', /* glsl */`#include <normal_fragment_maps>
          {
            float g = n3(vRest * 48.0) * 0.6 + n3(vRest * 100.0) * 0.4;
            vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
            vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
            float det = dot(sx, r1);
            normal = normalize(abs(det) * normal - sign(det) * (dFdx(g) * r1 + dFdy(g) * r2) * ${f(0.0022)});
          }`);
    };
    return m;
  }, [color, env]);
  useEffect(() => () => mat.dispose(), [mat]);

  const read = useAudioReact(audioRef, REACT);
  const meshRef = useRef();
  const st = useRef({ voice: 0, acc: 0, log: new Float32Array(LOG) });

  useFrame(({ clock }, dt) => {
    const s = st.current, d = Math.min(dt, 0.05), t = clock.elapsedTime;
    const { norm } = read(t, d);
    s.acc += d;
    while (s.acc >= STEP) {
      s.acc -= STEP;
      s.voice = THREE.MathUtils.damp(s.voice, norm, norm > s.voice ? ATTACK : RELEASE, STEP);
      s.log.copyWithin(1, 0); // 지난 목소리 크기를 밀어두고 위층일수록 늦은 값을 씀
      s.log[0] = s.voice;
    }
    const g = meshRef.current.geometry;
    foldInto(g.attributes.position.array, (k) => {
      const breath = 0.06 + 0.06 * Math.sin(t * 1.1 - k * 0.5); // 조용할 때도 살짝 숨 쉼
      return Math.min(1, breath + 0.95 * s.log[Math.round((k * RISE) / STEP)]);
    });
    g.attributes.position.needsUpdate = true;
    g.computeVertexNormals(); // 면마다 각지게 빛 받음
  });

  return (
    <group rotation={LEAN} scale={size / 2}>
      <mesh ref={meshRef} geometry={geo} material={mat} frustumCulled={false} raycast={() => null} />
    </group>
  );
}
