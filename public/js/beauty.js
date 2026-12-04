// 내 영상 보정: 밝기·색감·자동 밝기·피부 보정을 보내는 영상 자체에 적용 (상대에게도 그대로 보임)
// Chrome의 MediaStreamTrackProcessor/Generator로 프레임마다 처리 → 브라우저 창이 Logic에 가려져도 멈추지 않음.
// 지원하지 않는 브라우저(Safari 등)는 원본 그대로 보내요.
import { app } from './util.js';

export const LOOKS = [
  { id: 'off', label: '끄기' },
  { id: 'natural', label: '자연스럽게', b: 1.03, c: 1.06, s: 1.08, w: 0 },
  { id: 'bright', label: '화사하게', b: 1.12, c: 1.03, s: 1.14, w: 0.02 },
  { id: 'warm', label: '따뜻하게', b: 1.06, c: 1.05, s: 1.1, w: 0.1 },
  { id: 'mono', label: '흑백', b: 1.04, c: 1.12, s: 0, w: 0 },
];
export const beautySupported = () => typeof window.MediaStreamTrackProcessor === 'function'
  && typeof window.MediaStreamTrackGenerator === 'function' && typeof OffscreenCanvas === 'function' && typeof VideoFrame === 'function';
export const beautyOn = () => beautySupported() && (app.settings.look !== 'off' || app.settings.smooth > 0 || app.settings.autoLight);

export function enhance(raw) {
  if (!beautySupported()) return raw;
  try {
    const proc = new MediaStreamTrackProcessor({ track: raw });
    const gen = new MediaStreamTrackGenerator({ kind: 'video' });
    let cv = null, cx = null;
    const probe = new OffscreenCanvas(32, 18), px = probe.getContext('2d', { willReadFrequently: true });
    let n = 0, auto = 1;
    const xf = new TransformStream({
      transform(frame, ctl) {
        const S = app.settings;
        const L = LOOKS.find(l => l.id === S.look) || LOOKS[0];
        const smooth = Math.max(0, Math.min(0.6, +S.smooth || 0));
        if (L.id === 'off' && !smooth && !S.autoLight) { ctl.enqueue(frame); return; }
        try {
          const w = frame.displayWidth, h = frame.displayHeight;
          if (!cv || cv.width !== w || cv.height !== h) { cv = new OffscreenCanvas(w, h); cx = cv.getContext('2d', { alpha: false }); }
          // 자동 밝기: 어두운 방이면 천천히 밝게 (밝은 방은 거의 그대로)
          if (S.autoLight && n++ % 15 === 0) {
            px.drawImage(frame, 0, 0, 32, 18);
            const d = px.getImageData(0, 0, 32, 18).data;
            let sum = 0; for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
            const mean = sum / (d.length / 4) / 255;
            const want = Math.max(0.97, Math.min(1.45, 0.47 / Math.max(0.05, mean)));
            auto = auto * 0.8 + want * 0.2;
          } else if (!S.autoLight) auto = 1;
          const b = (L.b || 1) * auto, c = L.c || 1, s = L.s ?? 1, wm = L.w || 0;
          const f = `brightness(${b.toFixed(3)}) contrast(${c}) saturate(${s})${wm ? ` sepia(${wm})` : ''}`;
          cx.globalAlpha = 1; cx.filter = f;
          cx.drawImage(frame, 0, 0, w, h);
          // 피부 보정: 살짝 흐린 사본을 겹쳐 잡티·노이즈를 부드럽게 (값이 클수록 기타 줄·손가락도 부드러워짐)
          if (smooth > 0) {
            cx.globalAlpha = smooth; cx.filter = `blur(${Math.max(1.5, w / 700).toFixed(1)}px) ${f}`;
            cx.drawImage(frame, 0, 0, w, h);
            cx.globalAlpha = 1;
          }
          const out = new VideoFrame(cv, { timestamp: frame.timestamp, duration: frame.duration ?? undefined });
          frame.close();
          ctl.enqueue(out);
        } catch { ctl.enqueue(frame); }
      },
    });
    proc.readable.pipeThrough(xf).pipeTo(gen.writable).catch(() => {});
    // 처리된 트랙을 멈추면 원본 카메라도 같이 끄기
    const stop = gen.stop.bind(gen);
    gen.stop = () => { stop(); raw.stop(); };
    raw.addEventListener('ended', () => { try { stop(); } catch {} });
    gen.raw = raw;
    return gen;
  } catch { return raw; }
}
