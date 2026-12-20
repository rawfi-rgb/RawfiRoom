// 샘플 악기: 고음질 그랜드 피아노 (Salamander Grand Piano V3 · Yamaha C5 · Alexander Holm · CC-BY 3.0)
// 30음(단3도 간격) × 세기 3단계, AAC 32kHz로 줄여 우리 서버(public/samples/grand)에 둠 (약 5MB)
// 각자 기기에서 재생 → 네트워크로는 MIDI만 오가서 지연이 없음

export class Sampler {
  constructor(name) { this.name = name; this.zones = []; this.ready = false; this.loading = null; }
  set(zones) {
    this.zones = zones;
    this.roots = [...new Set(zones.map(z => z.n))].sort((a, b) => a - b);
    this.layers = [...new Set(zones.map(z => z.v))].sort((a, b) => a - b);
    // 앞부분 0.3초 크기(RMS): 세기 층이 바뀌는 경계에서 소리 크기가 튀지 않게 맞추는 데 씀
    for (const z of zones) if (z.rms == null) {
      const d = z.buf.getChannelData(0), n = Math.min(d.length, Math.round(z.buf.sampleRate * 0.3));
      let e = 0; for (let i = 0; i < n; i++) e += d[i] * d[i];
      z.rms = Math.sqrt(e / Math.max(1, n)) || 1e-4;
    }
    this.ready = zones.length > 0;
  }
  pick(note, vel) {
    let root = this.roots[0];
    for (const r of this.roots) if (Math.abs(r - note) < Math.abs(root - note) || (Math.abs(r - note) === Math.abs(root - note) && r < root)) root = r;
    const lv = this.layers.find(l => l >= vel) ?? this.layers[this.layers.length - 1];
    const z = this.zones.find(z => z.n === root && z.v === lv) || this.zones.find(z => z.n === root) || this.zones[0];
    // 층 안에서는 크기를 dB로 보간: 층 맨 위 = 녹음 그대로, 층 맨 아래 = 바로 아래 층 녹음과 같은 크기
    const li = this.layers.indexOf(lv), lowerV = li > 0 ? this.layers[li - 1] : 0;
    const below = li > 0 && this.zones.find(x => x.n === root && x.v === lowerV);
    const lo = below ? Math.min(1, below.rms / z.rms) : 0.12; // 가장 여린 층은 벨로시티 1에서 약 -18dB
    const t = Math.min(1, Math.max(0, (vel - lowerV) / (lv - lowerV)));
    return { z, gain: Math.pow(lo, 1 - t) };
  }
  get bytes() { return this.zones.reduce((s, z) => s + z.buf.length * z.buf.numberOfChannels * 4, 0); }
}

export const GRAND_CREDIT = 'Salamander Grand Piano V3 — Alexander Holm (CC-BY 3.0)';
const BASE = '/samples/grand/';
const NOTES = Array.from({ length: 30 }, (_, i) => 21 + i * 3); // A0 ~ C8
// 세기 층: 1 = 여리게(Salamander v5), 2 = 보통(v10), 3 = 세게(v15). v = 이 층이 맡는 최대 벨로시티
const LAYERS = [{ id: 1, v: 46 }, { id: 2, v: 84 }, { id: 3, v: 127 }];
// 메모리가 적은 기기(iPad 등)는 2단계만
const lowMem = () => (navigator.deviceMemory && navigator.deviceMemory <= 4) || matchMedia('(pointer: coarse)').matches;

function trimStart(buf, ctx) {
  // AAC 앞쪽 무음(인코더 지연)을 잘라 건반을 누르는 순간 바로 소리가 나게
  const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
  let peak = 0; for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const thr = Math.max(0.002, peak * 0.02);
  let on = 0; while (on < L.length && Math.abs(L[on]) < thr && Math.abs(R[on]) < thr) on++;
  const start = Math.max(0, on - Math.round(buf.sampleRate * 0.001)), len = L.length - start;
  const out = ctx.createBuffer(2, Math.max(1, len), buf.sampleRate);
  out.getChannelData(0).set(L.subarray(start)); out.getChannelData(1).set(R.subarray(start));
  return out;
}

export async function loadGrand(onProgress) {
  const layers = lowMem() ? LAYERS.slice(1) : LAYERS;
  // 32kHz 그대로 풀어서 메모리를 아낌 (재생할 때 브라우저가 자동으로 맞춤)
  const dec = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, 1, 32000);
  const jobs = layers.flatMap(l => NOTES.map(n => ({ n, l })));
  const zones = [];
  let done = 0;
  const worker = async () => {
    while (jobs.length) {
      const { n, l } = jobs.shift();
      const r = await fetch(`${BASE}${n}-${l.id}.m4a?v=1`);
      if (!r.ok) throw new Error('샘플을 받을 수 없어요 (' + r.status + ')');
      const buf = await dec.decodeAudioData(await r.arrayBuffer());
      zones.push({ n, v: l.v, buf: trimStart(buf, dec) });
      onProgress?.(++done / (layers.length * NOTES.length));
    }
  };
  await Promise.all([1, 2, 3, 4, 5, 6].map(worker));
  return zones;
}
