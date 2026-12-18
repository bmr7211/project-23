import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { makeRandom } from './random';
import { useAudioReact } from '../lib/audioLevel';
import { useStudioEnv } from '../lib/studioEnv';

// ── 조절용 숫자 (길이는 size 배율) ──────────────
const R = 0.36;             // 드럼 반지름
const H = 0.24;             // 드럼 높이
const DRUM_Y = -0.3;        // 드럼 위치 (물감이 튈 자리를 위로 비워둠)
const TILT = 0.3;           // 윗면이 보이게 앞으로 기울이는 각도

const DROPS_PER_HIT = 620;  // 스네어 한 번에 튀는 물감 방울 수
const UP = 3.0;             // 위로 튀는 힘
const OUT = 0.34;           // 옆으로 퍼지는 힘
const GRAVITY = 4.6;        // 떨어지는 힘
const DROP_SIZE = 0.005;    // 방울 크기
const STRETCH = 1.3;        // 빠를수록 길쭉해지는 정도
const MIST = 0.55;          // 물감 안개 진하기
const RIPPLE = 0.02;        // 윗면 물감이 출렁이는 높이

const HIT = { hit: { sens: 2, floor: 0.03, minGap: 0.16 } };
const MAX = 1800;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);

// 드럼 옆면 그림: 파란 통 + 흘러내린 물감 자국
function makeShellTexture(color, shell, rand) {
  const c = document.createElement('canvas');
  c.width = 2048; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = shell;
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = g.fillStyle = color;
  g.lineCap = 'round';
  for (let i = 0; i < 120; i++) {
    const x = rand() * c.width, len = 20 + rand() ** 2 * 260, w = 1.5 + rand() * 6;
    g.globalAlpha = 0.35 + rand() * 0.65;
    g.lineWidth = w;
    g.beginPath(); g.moveTo(x, -10); g.lineTo(x + (rand() - 0.5) * 6, len); g.stroke();
    g.beginPath(); g.arc(x, len, w * 0.8, 0, 7); g.fill(); // 끝에 맺힌 방울
  }
  for (let i = 0; i < 260; i++) {
    g.globalAlpha = 0.4 + rand() * 0.6;
    g.beginPath(); g.arc(rand() * c.width, rand() * c.height, 0.8 + rand() * 2.4, 0, 7); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

function makeMistTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 92, 0, 64, 80, 62);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.25)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// 스네어: 형광 물감을 부은 드럼 — 스네어가 울릴 때마다 물감이 위로 튀어오름
export default function Snare({ size = 3, color = '#7dff1f', shell = '#2f7fe0', seed = 'snare', audioRef, view = 'track' }) {
  const env = useStudioEnv();
  const rand = useMemo(() => makeRandom(seed), [seed]);

  const res = useMemo(() => {
    const shellTex = makeShellTexture(color, shell, makeRandom(seed + 'shell'));
    const mistTex = makeMistTexture();
    const head = new THREE.RingGeometry(0.0001, 1, 72, 20).rotateX(-Math.PI / 2);
    return {
      shellTex, mistTex, head,
      drop: new THREE.IcosahedronGeometry(1, 1),
      shellMat: new THREE.MeshStandardMaterial({
        map: shellTex, emissiveMap: shellTex, emissive: '#ffffff', emissiveIntensity: 0.22,
        roughness: 0.3, metalness: 0.2, envMap: env, envMapIntensity: 0.6, toneMapped: false,
      }),
      chrome: new THREE.MeshStandardMaterial({
        color: '#7fb4e8', roughness: 0.18, metalness: 1, envMap: env, envMapIntensity: 1.3,
      }),
      paint: new THREE.MeshPhysicalMaterial({
        color, emissive: color, emissiveIntensity: 0.32, roughness: 0.14, toneMapped: false,
        clearcoat: 0.6, clearcoatRoughness: 0.08, envMap: env, envMapIntensity: 0.4,
      }),
      dropMat: new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }),
    };
  }, [color, shell, seed, env]);
  useEffect(() => () => Object.values(res).forEach((r) => r.dispose()), [res]);

  const dropsRef = useRef();
  const headRef = useRef();
  const mistRef = useRef();
  const drumRef = useRef();
  const state = useRef(null);
  const read = useAudioReact(audioRef, HIT);

  // 방울마다 색을 조금씩 다르게 (연두 ~ 노랑)
  useLayoutEffect(() => {
    const base = new THREE.Color(color), c = new THREE.Color(), hsl = {};
    base.getHSL(hsl);
    for (let i = 0; i < MAX; i++) {
      c.setHSL(hsl.h - rand() * 0.07, 1, hsl.l * (0.65 + rand() * 0.55));
      dropsRef.current.setColorAt(i, c);
      dropsRef.current.setMatrixAt(i, _zero);
    }
    dropsRef.current.instanceColor.needsUpdate = true;
    dropsRef.current.instanceMatrix.needsUpdate = true;
    state.current = {
      drops: Array.from({ length: MAX }, () => ({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: 0, drag: 0 })),
      cursor: 0, ripples: [], mist: 0, bump: 0,
    };
  }, [color, rand]);

  const splash = (power, t) => {
    const st = state.current;
    const n = Math.round(DROPS_PER_HIT * (0.4 + 0.6 * power));
    // 스틱이 떨어진 자리 (그 근처가 더 높이 튐)
    const a0 = rand() * Math.PI * 2, r0 = rand() * 0.35;
    const cx = Math.cos(a0) * r0, cz = Math.sin(a0) * r0;
    for (let i = 0; i < n; i++) {
      const a = rand() * Math.PI * 2, r = Math.sqrt(rand()) * 0.92;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const near = Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) * 1.6);
      const p = st.drops[st.cursor];
      st.cursor = (st.cursor + 1) % MAX;
      const fine = rand(); // 대부분은 작은 방울, 몇 개만 크게
      p.on = true;
      p.x = x * R * size; p.y = 0; p.z = z * R * size;
      p.vy = size * UP * (0.55 + 0.45 * power) * (0.4 + 0.6 * near) * (0.25 + rand() * 0.85);
      p.vx = size * OUT * (x * 0.8 + (rand() - 0.5)) * (0.4 + rand());
      p.vz = size * OUT * (z * 0.8 + (rand() - 0.5)) * (0.4 + rand());
      p.r = size * DROP_SIZE * (0.4 + fine ** 9 * 2.8);
      p.drag = 0.8 * (1 - fine); // 작은 방울일수록 공기에 걸려 천천히
    }
    st.ripples.push({ t0: t, amp: power, x: cx, z: cz });
    if (st.ripples.length > 4) st.ripples.shift();
    st.mist = Math.max(st.mist, power);
    st.bump = power;
  };

  useFrame(({ clock }, dt) => {
    const st = state.current;
    if (!st) return;
    const t = clock.elapsedTime, d = Math.min(dt, 0.05);
    const { hit } = read(t, d);
    if (hit) splash(hit, t);

    // 방울
    const mesh = dropsRef.current;
    for (let i = 0; i < MAX; i++) {
      const p = st.drops[i];
      if (!p.on) continue;
      p.vy -= size * GRAVITY * d;
      const k = Math.exp(-p.drag * d);
      p.vx *= k; p.vy *= k; p.vz *= k;
      p.x += p.vx * d; p.y += p.vy * d; p.z += p.vz * d;
      // 드럼 위로 떨어지면 윗면에서, 밖으로 나가면 드럼 아래까지 가서 사라짐
      const inside = Math.hypot(p.x, p.z) < R * size;
      if (p.vy < 0 && p.y < (inside ? 0 : -H * 1.6 * size)) {
        p.on = false;
        mesh.setMatrixAt(i, _zero);
        continue;
      }
      const speed = Math.hypot(p.vx, p.vy, p.vz);
      _dir.set(p.vx, p.vy, p.vz).divideScalar(speed || 1);
      _q.setFromUnitVectors(_up, _dir);
      const s = 1 + Math.min((speed / size) * STRETCH, 4);
      _s.set(p.r, p.r * s, p.r);
      _m.makeRotationFromQuaternion(_q).scale(_s).setPosition(p.x, p.y, p.z);
      mesh.setMatrixAt(i, _m);
    }
    mesh.instanceMatrix.needsUpdate = true;

    // 윗면 물감: 잔잔한 일렁임 + 맞은 자리에서 퍼지는 물결
    const pos = headRef.current.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      let h = 0.006 * (Math.sin(x * 5 + t * 1.2) + Math.cos(z * 4.3 - t) + 0.6 * Math.sin((x + z) * 8 + t * 1.7));
      for (const rp of st.ripples) {
        const age = t - rp.t0;
        if (age > 1.2) continue;
        const r = Math.hypot(x - rp.x, z - rp.z);
        if (r < age * 4) h += (RIPPLE / R) * rp.amp * Math.exp(-age * 4) * Math.sin((r - age * 4) * 14);
      }
      pos.setY(i, h * Math.min(1, (1 - Math.hypot(x, z)) * 6));
    }
    pos.needsUpdate = true;
    headRef.current.geometry.computeVertexNormals();

    // 물감 안개, 드럼이 눌리는 느낌
    st.mist = THREE.MathUtils.damp(st.mist, 0, 4.5, d);
    st.bump = THREE.MathUtils.damp(st.bump, 0, 16, d);
    mistRef.current.material.opacity = st.mist * MIST;
    mistRef.current.scale.set(size * R * 2.5, size * (0.5 + 0.75 * (1 - st.mist)), 1);
    mistRef.current.position.y = size * (0.1 + 0.16 * (1 - st.mist));
    drumRef.current.position.y = -st.bump * size * 0.018;
  });

  const r = R * size, h = H * size;
  return (
    <group position={[0, (view === 'album' ? H / 2 : DRUM_Y) * size, 0]} rotation={[TILT, 0, 0]}>
      <group ref={drumRef}>
        <mesh material={res.shellMat} position={[0, -h / 2, 0]}>
          <cylinderGeometry args={[r, r, h, 96, 1, true]} />
        </mesh>
        {/* 바닥 막기 */}
        <mesh material={res.chrome} position={[0, -h, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <circleGeometry args={[r, 64]} />
        </mesh>
        {/* 위아래 테두리 */}
        {[0.02, -0.16, -1.0].map((k) => (
          <mesh key={k} material={res.chrome} position={[0, k * h, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[r * 1.025, size * (k === -0.16 ? 0.006 : 0.011), 12, 96]} />
          </mesh>
        ))}
        {/* 조임쇠 */}
        {Array.from({ length: 8 }, (_, i) => {
          const a = (i / 8) * Math.PI * 2 + 0.2;
          const at = [Math.cos(a) * r * 1.045, 0, Math.sin(a) * r * 1.045];
          return (
            <group key={i} position={at}>
              <mesh material={res.chrome} position={[0, -h * 0.5, 0]}>
                <capsuleGeometry args={[size * 0.014, h * 0.28, 6, 12]} />
              </mesh>
              <mesh material={res.chrome} position={[0, -h * 0.5, 0]}>
                <cylinderGeometry args={[size * 0.005, size * 0.005, h * 1.0, 8]} />
              </mesh>
            </group>
          );
        })}
        {/* 물감이 고인 윗면 */}
        <mesh ref={headRef} geometry={res.head} material={res.paint} scale={r * 0.99} />
      </group>
      <instancedMesh ref={dropsRef} args={[res.drop, res.dropMat, MAX]} frustumCulled={false} raycast={() => null} />
      <sprite ref={mistRef} raycast={() => null}>
        <spriteMaterial map={res.mistTex} color={color} transparent opacity={0} depthWrite={false} blending={THREE.AdditiveBlending} />
      </sprite>
    </group>
  );
}
