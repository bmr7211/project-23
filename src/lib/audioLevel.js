import { useCallback, useEffect, useMemo, useRef } from 'react';
import { createReactor, rms } from './beat';

// 사이트 전체에서 AudioContext는 하나만 씀
let ctx = null;
// audio 요소마다 analyser 하나 (같은 요소를 두 번 연결하면 에러가 나서 기억해둠)
const analysers = new WeakMap();

function getAnalyser(audio) {
  if (analysers.has(audio)) return analysers.get(audio);
  ctx ??= new (window.AudioContext || window.webkitAudioContext)();
  const src = ctx.createMediaElementSource(audio);
  // 크기·타격용: 짧게 봐서 반응이 빠름
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  src.connect(analyser);
  analyser.connect(ctx.destination); // 스피커로도 계속 나가게
  // 음높이용: 길게 봐서 낮은 음까지 구분
  const tone = ctx.createAnalyser();
  tone.fftSize = 8192;
  tone.smoothingTimeConstant = 0;
  src.connect(tone);
  const entry = {
    analyser, tone,
    wave: new Float32Array(analyser.fftSize),
    db: new Float32Array(tone.frequencyBinCount),
  };
  analysers.set(audio, entry);
  return entry;
}

// 재생 중이면 analyser 묶음을, 아니면 null을 돌려주는 함수
function useAnalyser(audioRef) {
  const entryRef = useRef(null);
  const attachedRef = useRef(null);

  const onPlay = useCallback(() => {
    const audio = attachedRef.current;
    if (!audio) return;
    try {
      entryRef.current = getAnalyser(audio);
      if (ctx.state === 'suspended') ctx.resume();
    } catch {
      // 연결 실패해도 음악 재생은 그대로
    }
  }, []);

  // 화면에서 빠질 때 이벤트 정리
  useEffect(() => () => attachedRef.current?.removeEventListener('play', onPlay), [onPlay]);

  return useCallback(() => {
    const audio = audioRef?.current;
    if (!audio) return null;
    // audio 요소를 처음 만나면 재생 시작 순간에 연결되도록 등록
    if (attachedRef.current !== audio) {
      attachedRef.current?.removeEventListener('play', onPlay);
      attachedRef.current = audio;
      audio.addEventListener('play', onPlay);
      if (!audio.paused) onPlay();
    }
    return audio.paused ? null : entryRef.current;
  }, [audioRef, onPlay]);
}

// audioRef의 현재 소리 크기(0~1 정도)를 읽는 함수를 돌려줌 → useFrame 안에서 매 프레임 호출
export function useAudioLevel(audioRef) {
  const read = useAnalyser(audioRef);
  return useCallback(() => {
    const e = read();
    if (!e) return 0;
    e.analyser.getFloatTimeDomainData(e.wave);
    return rms(e.wave);
  }, [read]);
}

// 크기뿐 아니라 타격(hit)·음높이(pitch)·음역대(bands)까지 읽는 함수
// options는 컴포넌트 바깥에 상수로 두기 (beat.js의 createReactor 참고)
export function useAudioReact(audioRef, options) {
  const read = useAnalyser(audioRef);
  const react = useMemo(() => createReactor(options), [options]);
  const needTone = Boolean(options?.pitch || options?.bands);
  return useCallback((t, dt) => {
    const e = read();
    if (!e) return react(null, null, 0, t, dt);
    e.analyser.getFloatTimeDomainData(e.wave);
    if (needTone) e.tone.getFloatFrequencyData(e.db);
    return react(e.wave, needTone ? e.db : null, ctx.sampleRate, t, dt);
  }, [read, react, needTone]);
}
