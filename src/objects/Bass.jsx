import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { makeRandom } from './random';
import { useAudioReact } from '../lib/audioLevel';
import { useStudioEnv } from '../lib/studioEnv';

// ── 조절용 숫자 ──────────────────────────────
const GRAINS = 13000;      // 모래알 개수
const GRAIN = 0.0068;      // 모래알 크기 (size 배율)
const PLATE = 0.96;        // 판 한 변 길이 (size 배율)
const TILT = 0.95;         // 윗면이 보이게 앞으로 기울이는 각도 (클수록 위에서 내려다봄)
const FOLLOW = 13;         // 모래가 무늬로 모이는 빠르기
const SHAKE = 0.09;        // 무늬가 바뀔 때 모래가 흩어지는 정도
const LOOSE = 0.011;       // 무늬 선의 굵기 (클수록 모래가 덜 모이고 퍼져 있음)
const HOP = 0.06;          // 모래가 위로 튀는 높이
const HOLD = 0.75;         // 무늬 하나를 유지하는 최소 시간(초) — 152BPM에서 약 두 박
const LOW = 44, HIGH = 112; // 베이스 음높이 범위(Hz): 이 사이를 무늬 개수만큼 나눔

// 낮은 음 → 높은 음 순서의 무늬. 모래는 값이 0인 선(안 떨리는 곳)에 모임
// [n, m, 둥글림, 밀기] → 앞 두 숫자가 클수록 복잡한 무늬
const MODES = [
  [1, 2, -0.6, 0.4],
  [0, 2, 0.5, 0],
  [1, 2, 0.6, 0],
  [1, 3, -0.7, 0],
  [0, 3, 0.6, 0.3],
  [2, 3, 0, 0.4],
  [3, 4, 0.6, 0],
];

const REACT = { hit: { sens: 1.35, floor: 0.02, minGap: 0.12 }, pitch: [38, 220] };
const P2 = Math.PI * 2;

// 모래 한 프레임 움직이기: 떨리는 곳에서 튕겨 안 떨리는 선으로 (k: 모이는 정도, shake: 흩어지는 정도, loose: 선 굵기)
function moveGrains(xy, hop, mode, k, shake, loose, rand) {
  const [n, m, a, b] = mode;
  const N = P2 * n, M = P2 * m;
  for (let i = 0, j = 0; j < hop.length; i += 2, j++) {
    let x = xy[i], y = xy[i + 1];
    const cnx = Math.cos(N * x), cmx = Math.cos(M * x), c1x = Math.cos(P2 * x);
    const cny = Math.cos(N * y), cmy = Math.cos(M * y), c1y = Math.cos(P2 * y);
    const u = cnx * cmy + cmx * cny + a * (c1x + c1y) + b;
    const gx = -N * Math.sin(N * x) * cmy - M * Math.sin(M * x) * cny - a * P2 * Math.sin(P2 * x);
    const gy = -M * Math.sin(M * y) * cnx - N * Math.sin(N * y) * cmx - a * P2 * Math.sin(P2 * y);
    const step = (-u * k) / (gx * gx + gy * gy + 14);
    const buzz = shake + loose * (1 + Math.min(1, Math.abs(u)));
    x += gx * step + (rand() - 0.5) * buzz;
    y += gy * step + (rand() - 0.5) * buzz;
    // 판 밖으로 나가면 안으로 되돌리기
    if (x > 0.49) x = 0.98 - x; else if (x < -0.49) x = -0.98 - x;
    if (y > 0.49) y = 0.98 - y; else if (y < -0.49) y = -0.98 - y;
    xy[i] = x; xy[i + 1] = y;
    hop[j] = Math.max(hop[j] * 0.8, rand() * buzz * 8);
  }
}

// 동그란 모래알 그림
function makeDot() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.beginPath(); g.arc(16, 16, 13, 0, 7); g.fill();
  return new THREE.CanvasTexture(c);
}

// 베이스: 검은 금속판 위 모래 — 베이스 음이 바뀔 때마다 떨리면서 다른 무늬로 모임
export default function Bass({ size = 3, color = '#ece7dc', seed = 'bass', audioRef, view = 'track' }) {
  const env = useStudioEnv();

  const sand = useMemo(() => {
    const rand = makeRandom(seed);
    const xy = new Float32Array(GRAINS * 2).map(() => (rand() - 0.5) * 0.97);
    const hop = new Float32Array(GRAINS);
    // 목록 화면: 소리가 없으니 무늬가 완성된 상태로 / 상세 화면: 흩뿌려진 상태로 시작
    if (view === 'album') for (let i = 0; i < 70; i++) moveGrains(xy, hop, MODES[2], 0.25, i < 8 ? 0.05 : 0, LOOSE, rand);
    hop.fill(0);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(GRAINS * 3), 3));
    // 모래알마다 밝기 조금씩 다르게
    const tone = new Float32Array(GRAINS * 3);
    for (let i = 0; i < GRAINS; i++) tone.fill(0.45 + rand() * 0.55, i * 3, i * 3 + 3);
    geo.setAttribute('color', new THREE.BufferAttribute(tone, 3));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
    return { xy, hop, geo, rand, dot: makeDot() };
  }, [seed, view]);
  useEffect(() => () => { sand.geo.dispose(); sand.dot.dispose(); }, [sand]);

  const read = useAudioReact(audioRef, REACT);
  const plateRef = useRef();
  const pointsRef = useRef();
  const st = useRef({ mode: 2, since: -9, power: 0, dirty: true });

  useFrame(({ clock }, dt) => {
    const s = st.current, t = clock.elapsedTime, d = Math.min(dt, 0.05);
    const { hit, norm, pitch } = read(t, d);

    // 새 음이 울리면 음높이에 맞는 무늬로 바꾸기 (같은 무늬면 옆 무늬로)
    if (hit && pitch && t - s.since > HOLD) {
      const k = Math.log(pitch / LOW) / Math.log(HIGH / LOW);
      let next = Math.max(0, Math.min(MODES.length - 1, Math.floor(k * MODES.length)));
      if (next === s.mode) next = (next + 1) % MODES.length;
      s.mode = next;
      s.since = t;
    }

    s.power = THREE.MathUtils.damp(s.power, norm, norm > s.power ? 30 : 8, d);
    if (s.power < 0.02 && !s.dirty) return; // 조용하면 모래도 멈춰 있음
    if (s.power >= 0.02) {
      // 무늬가 막 바뀌었을 때 크게 튀고, 자리 잡으면 잔잔하게
      const fresh = Math.exp(-(t - s.since) * 13);
      const k = Math.sqrt(d * 60); // 화면 주사율이 달라도 같은 정도로
      moveGrains(
        sand.xy, sand.hop, MODES[s.mode],
        1 - Math.exp(-FOLLOW * (0.3 + 0.7 * s.power) * d), SHAKE * fresh * k, LOOSE * k, sand.rand,
      );
    }
    s.dirty = s.power >= 0.02;

    const pos = pointsRef.current.geometry.attributes.position;
    for (let j = 0; j < GRAINS; j++) {
      pos.setXYZ(j, sand.xy[j * 2] * PLATE, 0.004 + Math.min(1, sand.hop[j]) * HOP * s.power, sand.xy[j * 2 + 1] * PLATE);
    }
    pos.needsUpdate = true;
    plateRef.current.position.y = Math.sin(t * 90) * 0.004 * s.power; // 판 떨림
  });

  return (
    <group scale={size * 1.15} rotation={[TILT, 0, 0]}>
      <group ref={plateRef}>
        <group rotation={[0, view === 'album' ? 0.35 : 0, 0]}>
          <mesh position={[0, -0.014, 0]}>
            <boxGeometry args={[PLATE, 0.022, PLATE]} />
            <meshPhysicalMaterial color="#0b0b0d" metalness={0.6} roughness={0.38} envMap={env} envMapIntensity={0.7} />
          </mesh>
          {/* 가운데 고정 나사 */}
          <mesh position={[0, 0.004, 0]}>
            <sphereGeometry args={[0.011, 20, 12]} />
            <meshStandardMaterial color="#d8d8dc" metalness={1} roughness={0.2} envMap={env} envMapIntensity={1.5} />
          </mesh>
          {/* raycast 끔: 클릭은 판이 받음 (모래알 판정이 넓어서 배경 클릭까지 먹음) */}
          <points ref={pointsRef} geometry={sand.geo} raycast={() => null}>
            <pointsMaterial
              color={color} size={GRAIN * size * 1.15} vertexColors
              map={sand.dot} alphaTest={0.5} sizeAttenuation
            />
          </points>
        </group>
      </group>
    </group>
  );
}
