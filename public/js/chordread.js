// 손글씨 코드 읽기: 펜 획 → 'F#m7b5' 같은 코드 글자. 모두 이 기기(브라우저) 안에서만 계산해요 — 필기를 어디에도 보내지 않아요.
// 1) 획을 48px 높이 그림으로 → 2) 작은 신경망(public/models/chord.bin, int8)이 왼→오른쪽으로 글자 확률을 냄
// 3) '코드로 말이 되는 글자 순서'만 따라가며(근음 + 성질 + /베이스) 가장 그럴듯한 후보를 고름
const H = 48, W = 288, PAD = 3, RAD = 1.2;

// 코드 성질 목록: 숫자는 '드문 정도'(0 = 흔함). 여기 없는 모양은 '직접 입력'으로 적어요.
const QUALS = {
  0: ',m,7,M7,maj7,m7,sus4,add9,m7b5,2,9,m9,6,dim,7sus4,sus2,dim7,aug',
  1: 'sus,m7(b5),M9,maj9,m6,-7,△7,°,°7,°7,add2,7b9,m11,13,5,69,6/9,+,7#5,7#9,mM7',
  2: 'm(maj7),4,11,9sus4,madd9,(add9),+7,ø,ø7,7b5,7b13,7#11,7(b9),7(#9),7(#5),7(b13),7(#11),△,△9,-,-7b5,maj,min,min7,M,M7#11,maj7#11,M7(#11),maj13,m13,(sus4),msus4,M7sus2,7b9b13,13b9,M7(9),m7(9),7(13),m7(11)',
};
const trie = { next: {}, cost: null };
for (const [cost, list] of Object.entries(QUALS)) for (const q of list.split(',')) {
  let n = trie;
  for (const c of q) n = n.next[c] ||= { next: {}, cost: null };
  if (n.cost == null) n.cost = +cost;
}
// 문법 상태: { n: 성질 나무 자리(없으면 null), r: 0 시작 · 1 근음 직후 · 2 성질 · 3 '/' 직후 · 4 베이스 근음 · 5 베이스 끝 }
function step(s, c) {
  if (s.r === 0) return 'ABCDEFG'.includes(c) ? { r: 1, n: trie } : null;
  if (s.r === 1 && (c === '#' || c === 'b')) return { r: 2, n: trie };
  if (s.r === 4) return c === '#' || c === 'b' ? { r: 5, n: null } : null;
  if (s.r === 5) return null;
  const child = s.n?.next[c] || null;
  if (c === '/') return s.n && s.n.cost != null ? { r: 3, n: child } : child ? { r: 2, n: child } : null;
  if (s.r === 3 && 'ABCDEFG'.includes(c)) return { r: 4, n: null };
  return child ? { r: 2, n: child } : null;
}
function endCost(s, txt) {
  if (s.r === 0 || (s.r === 3 && s.n?.cost == null)) return null;
  const q = txt.replace(/^[A-G][#b]?/, '').replace(/\/[A-G][#b]?$/, '');
  let n = trie; for (const c of q) n = n?.next[c];
  if (!n || n.cost == null) return null;
  return n.cost + (/^(E#|B#|Fb|Cb)/.test(txt) ? 2 : 0) + (/\/(E#|B#|Fb|Cb)$/.test(txt) ? 2 : 0);
}

let net = null;
export function parseModel(buf) {
  const dv = new DataView(buf), n = dv.getUint32(0, true), meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  let off = 4 + n;
  off = Math.ceil(off / 4) * 4;
  const layers = meta.layers.map(L => {
    const sc = new Float32Array(buf, off, L.o); off += L.o * 4;
    const b = new Float32Array(buf, off, L.o); off += L.o * 4;
    const per = L.i * L.kh * L.kw, q = new Int8Array(buf, off, L.o * per); off += Math.ceil(L.o * per / 4) * 4;
    const w = new Float32Array(L.o * per);
    for (let o = 0; o < L.o; o++) for (let j = 0; j < per; j++) w[o * per + j] = q[o * per + j] * sc[o];
    return { ...L, w, b };
  });
  return { sym: meta.sym, layers };
}
let loading = null;
export function loadChordNet() {
  return loading ||= fetch('/models/chord.bin').then(r => { if (!r.ok) throw new Error('model ' + r.status); return r.arrayBuffer(); })
    .then(b => { net = parseModel(b); readChord([[0, 0, 0.01, 0.03, 0.02, 0]]); }).catch(e => { loading = null; throw e; });
}

function conv(x, L) {
  const { w, b, o: O, i: I, kh, kw, ph, pw, d } = L, hh = x.h + 2 * ph - kh + 1, ww = x.w + 2 * pw - d * (kw - 1), out = new Float32Array(O * hh * ww);
  for (let o = 0; o < O; o++) {
    const base = o * hh * ww;
    out.fill(b[o], base, base + hh * ww);
    for (let i = 0; i < I; i++) for (let a = 0; a < kh; a++) for (let c = 0; c < kw; c++) {
      const v = w[((o * I + i) * kh + a) * kw + c]; if (!v) continue;
      const sh = c * d - pw, x0 = Math.max(0, -sh), x1 = Math.min(ww, x.w - sh);
      for (let y = Math.max(0, ph - a); y < hh; y++) {
        const yy = y + a - ph; if (yy >= x.h) break;
        let p = base + y * ww + x0, q = (i * x.h + yy) * x.w + x0 + sh;
        for (let k = x0; k < x1; k++) out[p++] += v * x.d[q++];
      }
    }
    if (L.relu) for (let k = base; k < base + hh * ww; k++) if (out[k] < 0) out[k] = 0;
  }
  return { d: out, h: hh, w: ww, c: O };
}
function pool(x, sh, sw) {
  const hh = Math.floor(x.h / sh), ww = Math.floor(x.w / sw), out = new Float32Array(x.c * hh * ww);
  for (let c = 0; c < x.c; c++) for (let y = 0; y < hh; y++) for (let k = 0; k < ww; k++) {
    let m = -Infinity;
    for (let a = 0; a < sh; a++) for (let b = 0; b < sw; b++) m = Math.max(m, x.d[(c * x.h + y * sh + a) * x.w + k * sw + b]);
    out[(c * hh + y) * ww + k] = m;
  }
  return { d: out, h: hh, w: ww, c: x.c };
}
function raster(strokes) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of strokes) for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); }
  const h = Math.max(y1 - y0, 1e-6), w = Math.max(x1 - x0, 1e-6);
  let k = (H - 2 * PAD) / h; const kx = Math.min(k, (W - 2 * PAD - 8) / w);
  if (kx < k * 0.6) k = kx / 0.6;
  const oy = (H - h * k) / 2, cols = Math.min(W, Math.floor((Math.ceil(w * kx + 2 * PAD) + 11) / 4) * 4), im = new Float32Array(H * cols), R = RAD + 1;
  const seg = (ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    for (let y = Math.max(0, Math.floor(Math.min(ay, by) - R)); y < Math.min(H, Math.max(ay, by) + R + 1); y++) for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - R)); x < Math.min(cols, Math.max(ax, bx) + R + 1); x++) {
      const t = L2 < 1e-9 ? 0 : Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / L2)), v = Math.min(1, RAD + 0.5 - Math.hypot(x - ax - t * dx, y - ay - t * dy));
      if (v > im[y * cols + x]) im[y * cols + x] = v;
    }
  };
  for (const p of strokes) {
    const X = i => (p[i] - x0) * kx + PAD, Y = i => (p[i] - y0) * k + oy;
    if (p.length < 4) seg(X(0), Y(1), X(0), Y(1));
    for (let i = 2; i < p.length; i += 2) seg(X(i - 2), Y(i - 1), X(i), Y(i + 1));
  }
  return { d: im, h: H, w: cols, c: 1 };
}
function logits(img) {
  const [c1, c2, c3, c4, c5, t1, t2, t3, o] = net.layers;
  let x = pool(conv(img, c1), 2, 2); x = pool(conv(x, c2), 2, 2); x = pool(conv(x, c3), 2, 1); x = pool(conv(x, c4), 2, 1); x = conv(x, c5);
  for (const t of [t1, t2, t3]) { const y = conv(x, t); for (let i = 0; i < x.d.length; i++) x.d[i] += y.d[i]; }
  return conv(x, o);
}
const lse = (a, b) => a === -Infinity ? b : b === -Infinity ? a : Math.max(a, b) + Math.log1p(Math.exp(-Math.abs(a - b)));

export const TUNE = { prior: 0.8, beam: 40, ok: -4, ok2: -8 };
// strokes: [[x,y,x,y,…], …] (아무 단위나) → { list: [{ txt, p }], ok: 믿을 만한지 }
export function readChord(strokes) {
  if (!net) throw new Error('model not loaded');
  const o = logits(raster(strokes)), T = o.w, K = o.c, lp = new Float32Array(T * K);
  let free = 0;
  for (let t = 0; t < T; t++) {
    let m = -Infinity, s = 0;
    for (let k = 0; k < K; k++) m = Math.max(m, o.d[k * T + t]);
    for (let k = 0; k < K; k++) s += Math.exp(o.d[k * T + t] - m);
    for (let k = 0; k < K; k++) lp[t * K + k] = o.d[k * T + t] - m - Math.log(s);
    free += -Math.log(s);
  }
  let beam = new Map([['', { b: 0, n: -Infinity, s: { r: 0, n: null } }]]);
  for (let t = 0; t < T; t++) {
    const nx = new Map(), at = (txt, s) => { let e = nx.get(txt); if (!e) nx.set(txt, e = { b: -Infinity, n: -Infinity, s }); return e; };
    for (const [txt, e] of beam) {
      const tot = lse(e.b, e.n), same = at(txt, e.s), last = txt[txt.length - 1];
      same.b = lse(same.b, tot + lp[t * K]);
      for (let k = 1; k < K; k++) {
        const l = lp[t * K + k]; if (l < -11) continue;
        const c = net.sym[k - 1];
        if (c === last) same.n = lse(same.n, e.n + l);
        const from = c === last ? e.b : tot; if (from === -Infinity) continue;
        const s = step(e.s, c); if (!s) continue;
        const z = at(txt + c, s); z.n = lse(z.n, from + l);
      }
    }
    beam = new Map([...nx].sort((a, b) => lse(b[1].b, b[1].n) - lse(a[1].b, a[1].n)).slice(0, TUNE.beam));
  }
  const list = [];
  for (const [txt, e] of beam) { const c = endCost(e.s, txt); if (c != null) list.push({ txt, raw: lse(e.b, e.n), v: lse(e.b, e.n) - TUNE.prior * c }); }
  list.sort((a, b) => b.v - a.v);
  if (!list.length) return { list: [], ok: false, fit: -Infinity };
  const z = list.reduce((a, x) => lse(a, x.v), -Infinity);
  const fit = list[0].raw - free;
  // fit: 코드 문법 없이 읽은 것과의 차이. 많이 어긋나면(낙서 등) 멋대로 바꾸지 않음. 근음을 소문자처럼 쓴 경우는 후보가 뚜렷하면 봐줌
  const top = Math.exp(list[0].v - z);
  return { list: list.slice(0, 5).map(x => ({ txt: x.txt, p: Math.exp(x.v - z) })), fit, ok: fit > TUNE.ok || (top > 0.8 && fit > TUNE.ok2) };
}

// 사람이 적은 코드 다듬기 (♯♭ → #b, 근음은 대문자로) / 화면에 보이는 모양 (F#m7b5 → F♯m7♭5)
export const cleanChord = s => String(s || '').replace(/♯/g, '#').replace(/♭/g, 'b').replace(/\s+/g, ' ').trim().slice(0, 24)
  .replace(/^[a-g](?=$|[#b/\d(+°△ø-]|m|M|maj|min|dim|aug|sus|add)/, c => c.toUpperCase()).replace(/\/([a-g])(?=$|[#b])/, (m, c) => '/' + c.toUpperCase());
export const prettyChord = s => s.replace(/^([A-G])b/, '$1♭').replace(/\/([A-G])b/, '/$1♭').replace(/b(?=\d)/g, '♭').replace(/#/g, '♯');
