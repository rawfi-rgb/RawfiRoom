// 샘플 악기: ① 고음질 그랜드 피아노(Salamander) ② 내 Logic 가상악기를 자동 녹음해 만든 '내 피아노'
// 각자 기기에서 녹음된 소리를 재생 → 네트워크로는 MIDI만 오가서 지연이 없음

export class Sampler {
  constructor(name, { tone = false } = {}) { this.name = name; this.tone = tone; this.zones = []; this.ready = false; this.loading = null; }
  set(zones) {
    this.zones = zones;
    this.roots = [...new Set(zones.map(z => z.n))].sort((a, b) => a - b);
    this.layers = [...new Set(zones.map(z => z.v))].sort((a, b) => a - b);
    this.ready = zones.length > 0;
  }
  pick(note, vel) {
    let root = this.roots[0];
    for (const r of this.roots) if (Math.abs(r - note) < Math.abs(root - note) || (Math.abs(r - note) === Math.abs(root - note) && r < root)) root = r;
    const lv = this.layers.find(l => l >= vel) ?? this.layers[this.layers.length - 1];
    const z = this.zones.find(z => z.n === root && z.v === lv) || this.zones.find(z => z.n === root) || this.zones[0];
    // 한 세기만 녹음된 경우(그랜드)는 세기로 크기를, 여러 세기면 녹음된 층 사이를 크기로 보간
    const gain = this.layers.length === 1 ? Math.pow(vel / 127, 1.5) * 1.1 : Math.min(1.1, Math.max(0.12, Math.pow(vel / lv, 1.4)));
    return { z, gain };
  }
  get bytes() { return this.zones.reduce((s, z) => s + z.buf.length * z.buf.numberOfChannels * 4, 0); }
}

// ── 고음질 그랜드 피아노: Salamander Grand Piano V3 (Yamaha C5, Alexander Holm, CC-BY 3.0) ──
const SAL_BASE = 'https://tonejs.github.io/audio/salamander/';
const SAL_NOTES = (() => {
  const out = [], names = [['C', 0], ['Ds', 3], ['Fs', 6], ['A', 9]];
  for (let o = 0; o <= 8; o++) for (const [nm, k] of names) { const n = 12 * (o + 1) + k; if (n >= 21 && n <= 108) out.push({ n, file: `${nm}${o}.mp3` }); }
  return out;
})();
export const GRAND_CREDIT = 'Salamander Grand Piano V3 — Alexander Holm (CC-BY 3.0)';

async function cachedFetch(url) {
  try {
    const c = await caches.open('rawfi-samples-v1');
    let r = await c.match(url);
    if (!r) { r = await fetch(url, { mode: 'cors' }); if (!r.ok) throw new Error(r.status); await c.put(url, r.clone()); }
    return r.arrayBuffer();
  } catch {
    const r = await fetch(url, { mode: 'cors' });
    if (!r.ok) throw new Error('샘플을 받을 수 없어요 (' + r.status + ')');
    return r.arrayBuffer();
  }
}
export async function loadGrand(ctx, onProgress) {
  let done = 0;
  const zones = new Array(SAL_NOTES.length);
  const queue = SAL_NOTES.map((x, i) => [x, i]);
  const worker = async () => {
    while (queue.length) {
      const [x, i] = queue.shift();
      const full = await ctx.decodeAudioData(await cachedFetch(SAL_BASE + x.file));
      // 원본은 음마다 20초 넘게 길어서 메모리를 많이 씀(약 290MB) → 음역별로 자르고 끝을 부드럽게 (약 80MB)
      const keep = Math.min(full.length, Math.round(full.sampleRate * (x.n <= 48 ? 9 : x.n <= 72 ? 6 : 4)));
      const L = full.getChannelData(0), R = full.numberOfChannels > 1 ? full.getChannelData(1) : L;
      zones[i] = { n: x.n, v: 100, buf: toBuffer(ctx, L, R, 0, keep, full.sampleRate, 0.8) };
      onProgress?.(++done / SAL_NOTES.length);
    }
  };
  await Promise.all([1, 2, 3, 4, 5, 6].map(worker));
  return zones;
}

// ── 내 Logic 가상악기 자동 샘플링 ──
// IAC로 노트를 하나씩 보내고, Logic 공유(BlackHole) 입력으로 돌아오는 소리를 녹음
// 타이밍은 오디오 스레드(AudioWorklet)가 셈 → Chrome이 뒤로 가도(Logic 창을 보고 있어도) 정확
const CAP = `class C extends AudioWorkletProcessor{constructor(){super();this.j=null;this.port.onmessage=e=>{const d=e.data;this.j=d?{...d,f:0,L:new Float32Array(d.total),R:new Float32Array(d.total),a:0,b:0}:null}}
process(i){const j=this.j;if(!j)return true;if(!j.a&&j.f>=j.on){j.a=1;this.port.postMessage({t:'on'})}if(!j.b&&j.f>=j.off){j.b=1;this.port.postMessage({t:'off'})}
const x=i[0];if(x&&x.length){const l=x[0],r=x[1]||x[0],k=Math.min(l.length,j.total-j.f);if(k>0){j.L.set(l.subarray(0,k),j.f);j.R.set(r.subarray(0,k),j.f)}j.f+=l.length}else j.f+=128;
if(j.f>=j.total){this.port.postMessage({t:'done',L:j.L,R:j.R},[j.L.buffer,j.R.buffer]);this.j=null}return true}}registerProcessor('rf-smp-cap2',C);`;
const capLoaded = new WeakSet();
export const holdFor = n => (n >= 96 ? 1.6 : n >= 84 ? 2.2 : n >= 72 ? 2.8 : 3.4);
export const REL = 0.9;
export const SAMPLE_NOTES = Array.from({ length: 30 }, (_, i) => 21 + i * 3); // A0 ~ C8, 단3도 간격
export const estimateSec = layers => layers.length * SAMPLE_NOTES.reduce((s, n) => s + holdFor(n) + REL + 0.15, 0);

function trimOnset(L, R, sr, maxLen) {
  let peak = 0;
  for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const thr = Math.max(0.0012, peak * 0.03);
  let on = 0;
  while (on < L.length && Math.abs(L[on]) < thr && Math.abs(R[on]) < thr) on++;
  const start = Math.max(0, on - Math.round(sr * 0.002));
  const len = Math.max(0, Math.min(L.length - start, maxLen));
  return { start, len, peak };
}
function toBuffer(ctx, L, R, start, len, sr, fadeSec = 0.04) {
  const b = ctx.createBuffer(2, Math.max(1, len), sr);
  const l = b.getChannelData(0), r = b.getChannelData(1);
  l.set(L.subarray(start, start + len)); r.set(R.subarray(start, start + len));
  const fi = Math.min(len, Math.round(sr * 0.001)), fo = Math.min(len, Math.round(sr * fadeSec));
  for (let i = 0; i < fi; i++) { l[i] *= i / fi; r[i] *= i / fi; }
  for (let i = 0; i < fo; i++) { const k = len - 1 - i, g = i / fo; l[k] *= g; r[k] *= g; }
  return b;
}

export async function autoSample({ ctx, track, noteOut, layers, onProgress, signal }) {
  if (!capLoaded.has(ctx)) {
    const url = URL.createObjectURL(new Blob([CAP], { type: 'text/javascript' }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    capLoaded.add(ctx);
  }
  const src = ctx.createMediaStreamSource(new MediaStream([track]));
  const node = new AudioWorkletNode(ctx, 'rf-smp-cap2', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'explicit' });
  const sink = ctx.createGain(); sink.gain.value = 0;
  src.connect(node); node.connect(sink); sink.connect(ctx.destination);
  const sr = ctx.sampleRate, zones = [], total = SAMPLE_NOTES.length * layers.length;
  // 한 음 녹음: 60ms 뒤 노트 온 → hold초 뒤 노트 오프 → REL초 더 녹음
  const one = (n, v, hold) => new Promise((resolve, reject) => {
    let on = false;
    const abort = () => { node.port.postMessage(null); if (on) noteOut(n, 0, false); reject(new DOMException('취소', 'AbortError')); };
    signal?.addEventListener('abort', abort, { once: true });
    node.port.onmessage = e => {
      const m = e.data;
      if (m.t === 'on') { on = true; noteOut(n, v, true); }
      else if (m.t === 'off') { on = false; noteOut(n, 0, false); }
      else if (m.t === 'done') { signal?.removeEventListener('abort', abort); resolve(m); }
    };
    node.port.postMessage({ on: Math.round(sr * 0.06), off: Math.round(sr * (0.06 + hold)), total: Math.round(sr * (0.06 + hold + REL)) });
  });
  try {
    for (const v of layers) for (const n of SAMPLE_NOTES) {
      if (signal?.aborted) throw new DOMException('취소', 'AbortError');
      const hold = holdFor(n);
      const { L, R } = await one(n, v, hold);
      const t = trimOnset(L, R, sr, Math.round((hold + REL) * sr));
      if (t.peak < 0.0008) {
        if (!zones.length) throw new Error('Logic 소리가 들어오지 않아요. Logic에서 가상악기 트랙이 선택돼 있는지, Logic 소리 공유(BlackHole)가 켜져 있는지 확인하세요.');
        continue; // 음역 밖이라 소리가 없는 음은 건너뜀
      }
      zones.push({ n, v, buf: toBuffer(ctx, L, R, t.start, t.len, sr), peak: t.peak });
      onProgress?.(zones.length / total, n, v);
    }
  } finally {
    node.port.postMessage(null);
    try { src.disconnect(); node.disconnect(); sink.disconnect(); } catch {}
  }
  // 전체 크기를 한 번에 맞춤 (세기별 크기 차이는 그대로)
  const peak = Math.max(...zones.map(z => z.peak));
  const k = peak > 0 ? 0.9 / peak : 1;
  for (const z of zones) { for (let c = 0; c < 2; c++) { const d = z.buf.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= k; } delete z.peak; }
  return zones;
}

// ── 저장·공유용 압축 (Opus, WebCodecs): 수십 MB → 수 MB ──
export const codecSupported = () => 'AudioEncoder' in window && 'AudioDecoder' in window;
const MAGIC = [0x52, 0x46, 0x53, 0x31]; // 'RFS1'

export async function packSet(zones, meta) {
  const sr = zones[0]?.buf.sampleRate || 48000, head = { v: 1, ...meta, sr, zones: [] }, parts = [];
  for (const z of zones) {
    const packets = [];
    let err = null;
    const enc = new AudioEncoder({ output: ch => { const b = new Uint8Array(ch.byteLength); ch.copyTo(b); packets.push(b); }, error: e => { err = e; } });
    enc.configure({ codec: 'opus', sampleRate: sr, numberOfChannels: 2, bitrate: 160000 });
    const len = z.buf.length, data = new Float32Array(len * 2);
    data.set(z.buf.getChannelData(0), 0); data.set(z.buf.getChannelData(1), len);
    enc.encode(new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: len, numberOfChannels: 2, timestamp: 0, data }));
    await enc.flush(); enc.close();
    if (err) throw err;
    head.zones.push({ n: z.n, v: z.v, frames: len, sizes: packets.map(p => p.length) });
    parts.push(...packets);
  }
  const json = new TextEncoder().encode(JSON.stringify(head));
  const hdr = new Uint8Array(8); hdr.set(MAGIC); new DataView(hdr.buffer).setUint32(4, json.length);
  return new Blob([hdr, json, ...parts], { type: 'application/octet-stream' });
}

export async function unpackSet(ctx, ab) {
  const u8 = new Uint8Array(ab);
  if (MAGIC.some((b, i) => u8[i] !== b)) throw new Error('샘플 파일 형식이 달라요');
  const jl = new DataView(ab).getUint32(4);
  const head = JSON.parse(new TextDecoder().decode(u8.subarray(8, 8 + jl)));
  let off = 8 + jl;
  const zones = [];
  for (const zh of head.zones) {
    const outs = [];
    let err = null;
    const dec = new AudioDecoder({ output: d => { outs.push(d); }, error: e => { err = e; } });
    dec.configure({ codec: 'opus', sampleRate: head.sr, numberOfChannels: 2 });
    let ts = 0;
    for (const sz of zh.sizes) { dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: ts, data: u8.subarray(off, off + sz) })); off += sz; ts += 20000; }
    await dec.flush(); dec.close();
    if (err) throw err;
    const frames = outs.reduce((s, d) => s + d.numberOfFrames, 0);
    const L = new Float32Array(frames), R = new Float32Array(frames);
    let o = 0;
    for (const d of outs) {
      const n = d.numberOfFrames, tmp = new Float32Array(n);
      d.copyTo(tmp, { planeIndex: 0, format: 'f32-planar' }); L.set(tmp, o);
      d.copyTo(tmp, { planeIndex: d.numberOfChannels > 1 ? 1 : 0, format: 'f32-planar' }); R.set(tmp, o);
      o += n; d.close();
    }
    // Opus 앞부분 지연(프리스킵)만큼 밀린 시작점을 다시 맞춤
    const t = trimOnset(L, R, head.sr, zh.frames);
    zones.push({ n: zh.n, v: zh.v, buf: toBuffer(ctx, L, R, t.start, t.len, head.sr) });
  }
  return { meta: head, zones };
}

// ── 내 기기 보관 (IndexedDB) ──
function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('rawfi-samples', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
export async function idbGet(k) { const d = await db(); return new Promise(res => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result ?? null); q.onerror = () => res(null); }); }
export async function idbSet(k, v) { const d = await db(); return new Promise(res => { const t = d.transaction('kv', 'readwrite'); v == null ? t.objectStore('kv').delete(k) : t.objectStore('kv').put(v, k); t.oncomplete = () => res(true); t.onerror = () => res(false); }); }
