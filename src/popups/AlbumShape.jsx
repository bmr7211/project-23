import PointSphere from './PointSphere';
import Blob from '../objects/Blob';
import ImageCard from '../objects/ImageCard';
import PixelBall from '../objects/PixelBall';
import Bars from '../objects/Bars';
import Rings from '../objects/Rings';
import Wire from '../objects/Wire';
import Model from '../objects/Model';
import Wave from '../objects/Wave';
import Morph from '../objects/Morph';
import Swarm from '../objects/Swarm';
import Balloons from '../objects/Balloons';
import Splash from '../objects/Splash';
import Kick from '../objects/Kick';
import Snare from '../objects/Snare';
import Hat from '../objects/Hat';
import Bass from '../objects/Bass';
import SpikeCube from '../objects/SpikeCube';
import Vocoder from '../objects/Vocoder';

// type 보고 오브제 모양 고르기 (새 종류는 여기에 case 추가)
export default function AlbumShape({ o, view = 'track', audioRef }) {
  switch (o.type) {
    case 'blob':
        return <Blob size={o.size} colors={o.colors} />;
    case 'image':
        if (!o.src) return <PointSphere size={o.size} />;
        return (
            <group rotation={[view === 'album' ? (o.tiltX ?? 0.35) : 0, 0, 0]}>
            <ImageCard size={o.size} src={o.src} />
            </group>
        );
    case 'pixels':
        return <PixelBall size={o.size} grid={o.grid} color={o.color} seed={o.seed ?? o.id} />;
    case 'rings':
        return <Rings size={o.size} count={o.count} color={o.color} seed={o.id} />;
    case 'wire':
        return <Wire size={o.size} shape={o.shape} color={o.color} />;
    case 'wave':
        return <Wave size={o.size} rows={o.rows} color={o.color} />;
    case 'morph':
        return <Morph size={o.size} color={o.color} />;
    case 'bars':
        return (
            <Bars
            size={o.size} grid={o.grid} color={o.color} seed={o.id}
            {...(view === 'album' ? { tilt: Math.PI / 2, spin: false } : {})}
            />
        );
    case 'swarm':
        return <Swarm size={o.size} count={o.count} color={o.color} seed={o.id} />;
    case 'kick':
        return <Kick size={o.size} audioRef={audioRef} />;
    case 'snare':
        return <Snare size={o.size} color={o.color} seed={o.id} audioRef={audioRef} view={view} />;
    case 'hat':
        return <Hat size={o.size} seed={o.seed} audioRef={audioRef} />;
    case 'bass':
        return <Bass size={o.size} color={o.color} seed={o.id} audioRef={audioRef} view={view} />;
    case 'spikes':
        return <SpikeCube size={o.size} seed={o.id} audioRef={audioRef} />;
    case 'vocoder':
        return <Vocoder size={o.size} color={o.color} glow={o.glow} audioRef={audioRef} />;
    case 'splash':
        return <Splash size={o.size} color={o.color} seed={o.id} audioRef={audioRef} view={view} />;
    case 'balloons':
        return <Balloons size={o.size} cols={o.cols} rows={o.rows} color={o.color} seed={o.id} audioRef={audioRef} view={view} />;

    case 'points':
    default:
      return <PointSphere size={o.size} />;
  }
}