import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useAudioReact } from '../lib/audioLevel';
import { useStudioEnv } from '../lib/studioEnv';

// ── 조절용 숫자 (길이는 반지름 = 1 기준) ──────────
const NOTES = 12;          // 판 개수 = 한 옥타브의 12개 음
const FIRST = 4;           // 맨 아래 판의 음 (0 = C, 4 = E → 이 곡에 많은 A~B가 가운데 큰 판에 옴)
const SIDES = 6;           // 판 모양 (6 = 육각형)
const RADIUS = [0.26, 0.86]; // 양 끝 / 가운데 판 반지름
const THICK = 0.108;       // 판 두께
const GAP = [0.016, 0.075]; // 판 사이 틈: 조용할 때 / 목소리가 제일 클 때
const LEVELS = 4;          // 틈이 벌어지는 단계 수 (부드럽게가 아니라 계단처럼)
const TURN = 30;           // 음 하나에 돌아가는 각도(도)
const TURN_TIME = 0.055;   // 한 번 돌아가는 시간(초) — 짧을수록 딱딱 끊김
const SPREAD = 3;          // 양옆 몇 장까지 따라 도는지
const SPREAD_TIME = 0.04;  // 옆 판으로 번지는 시간(초)
const OUT = 0.2;           // 지금 부르는 음의 판이 튀어나오는 정도
const GLITCH = 0.13;       // 소리가 시작될 때 판이 옆으로 어긋나는 정도
const LEAN = [0.32, 0, -0.3]; // 기울어진 각도

const REACT = { hit: { sens: 1.5, floor: 0.03, minGap: 0.14 }, pitch: [170, 1000] };

// 위아래 모서리를 깎은 다각형 판 (면마다 각지게)
function makePlate(r0, r1) {
  const h = THICK / 2, c = THICK * 0.2;
  const rows = [[r0 - c * 1.3, -h], [r0, -h + c], [r1, h - c], [r1 - c * 1.3, h]];
  const pos = [];
  const at = ([r, y], i) => {
    const a = (i / SIDES) * Math.PI * 2;
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  };
  for (let i = 0; i < SIDES; i++) {
    for (let k = 0; k < 3; k++) {
      const a = at(rows[k], i), b = at(rows[k], i + 1), d = at(rows[k + 1], i), e = at(rows[k + 1], i + 1);
      pos.push(...a, ...d, ...b, ...b, ...d, ...e);
    }
    pos.push(0, h, 0, ...at(rows[3], i + 1), ...at(rows[3], i));
    pos.push(0, -h, 0, ...at(rows[0], i), ...at(rows[0], i + 1));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

// 0(맨 아래) ~ 1(맨 위) 높이에서의 몸통 반지름
const profile = (u) => THREE.MathUtils.lerp(RADIUS[1], RADIUS[0], Math.abs(2 * u - 1) ** 1.25);
// 일정한 속도로 목표까지 (기계처럼 가속 없이)
const toward = (now, to, step) => now + THREE.MathUtils.clamp(to - now, -step, step);

// 메인 보컬: 오토튠 기계 — 크롬 판 12장이 12개 음. 부른 음의 판이 딱 끊기듯 돌아가며 튀어나오고 빛남
export default function Vocoder({ size = 3, color = '#dcdcf2', glow = ['#38e8ff', '#9a5cff'], audioRef }) {
  const env = useStudioEnv('neon');

  const res = useMemo(() => {
    const low = new THREE.Color(glow[0]), high = new THREE.Color(glow[1]);
    return {
      chrome: new THREE.MeshPhysicalMaterial({
        color, metalness: 1, roughness: 0.16, envMap: env, envMapIntensity: 1.35,
      }),
      plates: Array.from({ length: NOTES }, (_, i) => makePlate(profile(i / NOTES), profile((i + 1) / NOTES))),
      // 판 사이에서 새어 나오는 빛 (아래 → 위로 색이 바뀜)
      lights: Array.from({ length: NOTES }, (_, i) => new THREE.MeshBasicMaterial({
        color: low.clone().lerp(high, i / (NOTES - 1)), toneMapped: false,
      })),
      ring: new THREE.CylinderGeometry(1, 1, 1, SIDES, 1).rotateY(Math.PI / 6 * (SIDES === 6 ? 1 : 0)),
    };
  }, [color, env, glow[0], glow[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => {
    res.chrome.dispose();
    res.ring.dispose();
    [...res.plates, ...res.lights].forEach((r) => r.dispose());
  }, [res]);

  const base = useMemo(() => res.lights.map((m) => m.color.clone()), [res]);
  const groups = useRef([]);
  const plateRefs = useRef([]);
  const lightRefs = useRef([]);
  const st = useRef({
    note: -1, seen: -1, seenFor: 0, quiet: 9, gap: 0, queue: [], flip: 1, nudge: 0,
    plates: Array.from({ length: NOTES }, () => ({ turn: 0, angle: 0, out: 0, light: 0.1, shift: 0 })),
  });
  const read = useAudioReact(audioRef, REACT);

  useFrame(({ clock }, dt) => {
    const s = st.current, t = clock.elapsedTime, d = Math.min(dt, 0.05);
    const { hit, norm, pitch } = read(t, d);

    // 1) 지금 부르는 음 → 12개 음 중 가장 가까운 것 (오토튠이 하는 일)
    let note = -1;
    if (pitch && norm > 0.12) {
      const semitone = Math.round(12 * Math.log2(pitch / 261.626)); // 261.6Hz = C
      note = (((semitone - FIRST) % NOTES) + NOTES) % NOTES;
    }
    s.seenFor = note === s.seen ? s.seenFor + d : 0;
    s.seen = note;
    s.quiet = note < 0 ? s.quiet + d : 0;

    // 2) 음이 바뀌면 그 판부터 양옆으로 한 칸씩 돌리기 (번갈아 반대 방향)
    const changed = note >= 0 && note !== s.note && s.seenFor > 0.03;
    if (changed || (hit && note >= 0 && note === s.note)) {
      s.note = note;
      s.flip = -s.flip;
      for (let k = -SPREAD; k <= SPREAD; k++) {
        const i = note + k;
        if (i >= 0 && i < NOTES) s.queue.push({ i, at: t + Math.abs(k) * SPREAD_TIME, by: k % 2 ? -s.flip : s.flip });
      }
    }
    s.queue = s.queue.filter((q) => {
      if (t < q.at) return true;
      s.plates[q.i].turn += q.by;
      return false;
    });

    // 3) 소리가 시작되는 순간: 판 몇 장이 옆으로 어긋났다가 돌아옴
    if (hit) {
      s.nudge = (s.nudge + 5) % NOTES;
      for (let k = 0; k < 4; k++) s.plates[(s.nudge + k * 5) % NOTES].shift = (k % 2 ? -1 : 1) * GLITCH * hit;
    }

    // 4) 노래가 쉬면 한 장씩 원래 모양으로 정렬
    if (s.quiet > 0.35) {
      s.note = -1;
      s.plates.forEach((p, i) => {
        if (p.turn % 2 && s.quiet > 0.35 + i * 0.045) p.turn += 1; // 육각형이라 두 칸마다 같은 모양
      });
    }

    const level = s.quiet > 0.1 ? 0 : Math.ceil(Math.min(1, norm) * LEVELS) / LEVELS;
    s.gap = toward(s.gap, level, d * (level > s.gap ? 14 : 5));
    const pitchY = THICK + THREE.MathUtils.lerp(GAP[0], GAP[1], s.gap);

    s.plates.forEach((p, i) => {
      const on = i === s.note && s.quiet < 0.15;
      const near = s.note >= 0 && s.quiet < 0.15 ? Math.abs(i - s.note) : 99;
      const out = on ? 1 : near === 1 ? 0.35 : 0;
      p.angle = toward(p.angle, p.turn * THREE.MathUtils.degToRad(TURN), (THREE.MathUtils.degToRad(TURN) / TURN_TIME) * d);
      p.out = toward(p.out, out, d / 0.05);
      p.light = on ? 1 : toward(p.light, near === 1 ? 0.5 : 0.1 + 0.25 * s.gap, d * 5);
      if (Math.abs(p.shift) > 0.001) p.shift = toward(p.shift, 0, d * 1.6);

      const g = groups.current[i];
      g.position.set(p.shift, (i - (NOTES - 1) / 2) * pitchY, 0);
      g.rotation.y = p.angle;
      const k = 1 + OUT * p.out;
      plateRefs.current[i].scale.set(k, 1, k);
      // 빛 고리: 판보다 살짝 안쪽, 판과 판 사이 틈을 채움
      const r = profile((i + 1) / NOTES) * (0.8 + 0.12 * p.light) * k;
      lightRefs.current[i].scale.set(r, pitchY - THICK + 0.004, r);
      lightRefs.current[i].position.y = pitchY / 2;
      lightRefs.current[i].visible = i < NOTES - 1;
      res.lights[i].color.copy(base[i]).multiplyScalar(0.15 + 1.15 * p.light);
    });
  });

  return (
    <group rotation={LEAN} scale={size / 2}>
      {res.plates.map((geo, i) => (
        <group key={i} ref={(el) => { groups.current[i] = el; }}>
          <mesh ref={(el) => { plateRefs.current[i] = el; }} geometry={geo} material={res.chrome} />
          <mesh ref={(el) => { lightRefs.current[i] = el; }} geometry={res.ring} material={res.lights[i]} />
        </group>
      ))}
    </group>
  );
}
