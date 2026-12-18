// 셰이더에서 같이 쓰는 함수 모음
export const f = (n) => Number(n).toFixed(4); // 숫자를 셰이더용 소수로

export const NOISE3 = /* glsl */`
  float h31(vec3 p){ p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
  float n3(vec3 p){
    vec3 i = floor(p), u = fract(p); u = u * u * (3.0 - 2.0 * u);
    return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), u.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), u.x), u.y),
               mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), u.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), u.x), u.y), u.z);
  }
`;

// 얇은 막 무지갯빛 (x가 변하면 색이 한 바퀴 돎)
export const RAINBOW = /* glsl */`
  vec3 rainbow(float x){ return 0.5 + 0.5 * cos(6.28318 * (x + vec3(0.0, 0.36, 0.64))); }
`;
