import { useThree } from '@react-three/fiber';
import * as THREE from 'three';

// 검은 스튜디오에 긴 조명 몇 개만 켠 가상의 방 → 광택 재질에 비칠 반사용
// 캔버스(gl)마다 한 번만 만들어서 여러 오브제가 같이 씀
const cache = new WeakMap();

function makeEnv(gl) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#050506');
  const box = new THREE.BoxGeometry(1, 1, 1);
  const light = (power, pos, scale) => {
    const m = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: new THREE.Color().setScalar(power) }));
    m.position.set(...pos);
    m.scale.set(...scale);
    m.lookAt(0, 0, 0);
    scene.add(m);
  };
  light(9, [0, 7, -3], [7, 1.6, 0.1]);     // 위 뒤쪽 긴 조명
  light(5, [-7, 2, 2], [1.2, 7, 0.1]);     // 왼쪽 세로 조명
  light(4, [7, 3, 0], [1, 6, 0.1]);        // 오른쪽 세로 조명
  light(1.6, [2, 3, 8], [5, 1.2, 0.1]);    // 카메라 쪽 은은한 조명
  const pm = new THREE.PMREMGenerator(gl);
  const tex = pm.fromScene(scene, 0.02).texture;
  pm.dispose();
  box.dispose();
  return tex;
}

export function useStudioEnv() {
  const gl = useThree((s) => s.gl);
  if (!cache.has(gl)) cache.set(gl, makeEnv(gl));
  return cache.get(gl);
}
