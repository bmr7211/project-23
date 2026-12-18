// 소리 데이터를 '타격·크기·음높이'로 바꾸는 계산만 모아둔 파일 (화면·오디오 연결은 audioLevel.js)

// 파형 → 소리 크기(RMS)
export function rms(data) {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
  return Math.sqrt(sum / data.length);
}

// 타격 감지: 소리가 직전의 가장 조용했던 순간보다 확 커지면 '탁'으로 봄
// sens   : 몇 배 커져야 타격인지 (작을수록 예민)
// floor  : 이보다 작은 변화는 무시 (음원 자체가 조용하면 같이 낮추기)
// minGap : 타격 사이 최소 간격(초)
export function createHitDetector({ sens = 1.5, floor = 0.012, minGap = 0.09 } = {}) {
  let valley = 0;
  let last = -9;
  let peak = floor * 4; // 최근 가장 컸던 소리 → 음원마다 다른 음량을 0~1로 맞추는 기준
  return (v, t, dt) => {
    peak = Math.max(v, peak * Math.exp(-dt / 8), floor * 4);
    let hit = 0;
    if (t - last < minGap) {
      valley = v;
    } else if (v > valley * sens + floor) {
      hit = Math.min(1, Math.max(0.45, Math.sqrt(v / peak))); // 막 커지기 시작한 순간이라 조금 크게 쳐줌
      last = t;
      valley = v;
    } else {
      valley = Math.min(valley, v);
    }
    return { hit, norm: v / peak }; // hit: 0이면 타격 없음, norm: 지금 크기(0~1)
  };
}

// 주파수 데이터(dB)에서 제일 센 음의 높이(Hz). min~max 범위만 봄
export function findPitch(db, sampleRate, min, max) {
  const hz = sampleRate / 2 / db.length;
  const from = Math.max(1, Math.floor(min / hz));
  const to = Math.min(db.length - 2, Math.ceil(max / hz));
  let best = from;
  for (let i = from; i <= to; i++) if (db[i] > db[best]) best = i;
  if (!(db[best] > -75)) return 0; // 너무 작으면 음 없음
  // 옆 칸과 비교해서 칸 사이 값까지 추정
  const a = db[best - 1], b = db[best], c = db[best + 1];
  const shift = (a - c) / (2 * (a - 2 * b + c) || 1);
  return (best + Math.max(-0.5, Math.min(0.5, shift))) * hz;
}

// 주파수 데이터를 낮은음 → 높은음 n칸으로 나눈 크기 (칸마다 0~1로 보정)
export function createBands({ n = 8, min = 150, max = 6000 } = {}) {
  const out = new Float32Array(n);
  const peaks = new Float32Array(n).fill(1e-3);
  return (db, sampleRate, dt) => {
    const hz = sampleRate / 2 / db.length;
    for (let b = 0; b < n; b++) {
      const from = Math.floor((min * (max / min) ** (b / n)) / hz);
      const to = Math.max(from + 1, Math.floor((min * (max / min) ** ((b + 1) / n)) / hz));
      let m = 0;
      for (let i = from; i < to; i++) m = Math.max(m, 10 ** (db[i] / 20));
      peaks[b] = Math.max(m, peaks[b] * Math.exp(-dt / 8), 1e-3);
      out[b] = m / peaks[b];
    }
    return out;
  };
}

// 위 계산들을 묶어서 매 프레임 한 번에 읽는 도구
export function createReactor({ hit, pitch, bands } = {}) {
  const detect = createHitDetector(hit);
  const split = bands ? createBands(bands) : null;
  const out = { level: 0, norm: 0, hit: 0, pitch: 0, bands: split ? new Float32Array(bands.n ?? 8) : null };
  return (wave, db, sampleRate, t, dt) => {
    out.level = wave ? rms(wave) : 0;
    const r = detect(out.level, t, dt);
    out.hit = r.hit;
    out.norm = r.norm;
    out.pitch = pitch && db ? findPitch(db, sampleRate, pitch[0], pitch[1]) : 0;
    if (split) {
      if (db) out.bands.set(split(db, sampleRate, dt));
      else out.bands.fill(0);
    }
    return out;
  };
}
