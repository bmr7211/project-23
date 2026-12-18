import { useThree } from '@react-three/fiber';
import * as THREE from 'three';

// 검은 스튜디오에 긴 조명 몇 개만 켠 가상의 방 → 광택 재질에 비칠 반사용
// 캔버스(gl)마다 한 번만 만들어서 여러 오브제가 같이 씀
const cache = new WeakMap();

// 조명 배치 [색, 세기, 위치, 크기]
const LIGHTS = {
  // 흑백 스튜디오
  studio: {
    back: '#050506',
    list: [
      ['#ffffff', 9, [0, 7, -3], [7, 1.6, 0.1]],     // 위 뒤쪽 긴 조명
      ['#ffffff', 5, [-7, 2, 2], [1.2, 7, 0.1]],     // 왼쪽 세로 조명
      ['#ffffff', 4, [7, 3, 0], [1, 6, 0.1]],        // 오른쪽 세로 조명
      ['#ffffff', 1.6, [2, 3, 8], [5, 1.2, 0.1]],    // 카메라 쪽 은은한 조명
    ],
  },
  // 하이퍼팝: 하늘·보라·민트 네온이 비치는 방 (크롬용)
  neon: {
    back: '#0b0a18',
    sky: ['#e6e2ff', '#5a48c8', '#4fe0d8'], // 위 → 가운데 → 아래로 번지는 배경색
    list: [
      ['#ffffff', 8, [0, 7, 2], [6, 1.4, 0.1]],
      ['#5fd8ff', 6, [-7, 1, 3], [2, 7, 0.1]],
      ['#a070ff', 6, [7, 1, 2], [2.4, 7, 0.1]],
      ['#7dffe0', 3, [-3, -6, 4], [5, 1.5, 0.1]],
      ['#5a4dff', 3, [4, -5, 3], [5, 2, 0.1]],
      ['#ffffff', 3, [2.5, 1.5, 8], [0.7, 6, 0.1]],
      ['#c9b8ff', 1.2, [-3, 2, 8], [3, 3, 0.1]],
    ],
  },
};

function makeEnv(gl, { back, sky, list }) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(back);
  const box = new THREE.BoxGeometry(1, 1, 1);
  if (sky) {
    // 크롬에 줄무늬처럼 비치도록 밝고 어두운 띠를 섞은 배경
    const geo = new THREE.SphereGeometry(20, 48, 48);
    const pos = geo.attributes.position, col = new Float32Array(pos.count * 3);
    const [top, mid, low] = sky.map((c) => new THREE.Color(c)), c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 20, a = Math.atan2(pos.getZ(i), pos.getX(i));
      c.copy(mid).lerp(y > 0 ? top : low, Math.min(1, Math.abs(y) * 1.5));
      c.multiplyScalar(0.05 + 0.7 * (0.5 + 0.5 * Math.sin(a * 3 + y * 5)) ** 2);
      c.toArray(col, i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    scene.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  }
  const light = (color, power, pos, scale) => {
    const m = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power) }));
    m.position.set(...pos);
    m.scale.set(...scale);
    m.lookAt(0, 0, 0);
    scene.add(m);
  };
  list.forEach((l) => light(...l));
  const pm = new THREE.PMREMGenerator(gl);
  const tex = pm.fromScene(scene, 0.02).texture;
  pm.dispose();
  box.dispose();
  return tex;
}

export function useStudioEnv(name = 'studio') {
  const gl = useThree((s) => s.gl);
  if (!cache.has(gl)) cache.set(gl, {});
  const made = cache.get(gl);
  made[name] ??= makeEnv(gl, LIGHTS[name]);
  return made[name];
}
