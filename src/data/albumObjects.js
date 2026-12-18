// 앨범 오브제 7개 (위에서부터 스크롤 순서)
// type: 모양 (AlbumShape.jsx에서 고름) / x: 좌우 위치 / size: 목록 화면 크기 / rotY: 처음 각도
export const OBJECTS = [
  { id: 'o1', type: 'kick',
    spin: false, x: -1.8, size: 3.3, rotY: 0,
    title: 'Kick',
    audio: '/audio/kick.mp3'
  },
  { id: 'o2', type: 'snare',
    spin: false, x: 2.3, size: 3.8, rotY: 0,
    color: '#7dff1f', // 물감 색
    title: 'Snare',
    audio: '/audio/snare.mp3'
  },
  { id: 'o3', type: 'hat',
    x: -1.9, size: 3.2, rotY: 0,
    title: 'Hi-hat',
    audio: '/audio/hat.mp3'
  },
  { id: 'o4', type: 'bass',
    spin: false, x: 2.4, size: 3.2, rotY: 0,
    title: 'Bass',
    audio: '/audio/bass.mp3'
  },
  { id: 'o5', type: 'balloons',
    spin: false, x: -2.1, size: 3.2, rotY: 0,
    title: 'Arp Synth',
    audio: '/audio/arp_synth.mp3'
  },
  { id: 'o6', type: 'spikes',
    x: 2.2, size: 4.0, rotY: 0,
    title: 'Main Synth',
    audio: '/audio/main_synth.mp3'
  },
  { id: 'o7', type: 'vocoder',
    x: -2.0, size: 3.2, rotY: 0,
    title: 'Main Vocal',
    audio: '/audio/main_vocal.mp3'
  },
];
