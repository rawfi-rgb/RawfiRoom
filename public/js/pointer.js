// 공유 화면 위에 가리키기·표시하기 (Logic 화면의 "이 노브", "이 트랙"을 말 대신 손가락으로)
//  - 포인터: 내 마우스 위치가 모두의 화면에 빨간 점으로 보여요 (선생님 빨강, 레슨생 노랑)
//  - 펜: 잠깐 동그라미·화살표를 그리면 몇 초 뒤 저절로 사라져요
// 좌표는 '공유 화면 영상' 기준(0~1)이라 보는 크기·비율(꽉 채우기/원본)이 달라도 같은 곳을 가리켜요.
import { app, h, icon, toast } from './util.js';

const layers = new Map(); // 화면 주인 id → layer
let mode = null;          // 'ptr' | 'pen' | null
const FADE = 4000, PTR_LIFE = 2500;
const colorOf = id => ((id === app.me?.id ? app.me?.role : app.peers.get(id)?.role) === 'teacher' ? '#ff3b4e' : '#ffd23f');
const nameOf = id => (id === app.me?.id ? app.me?.name : app.peers.get(id)?.name) || '';

// 영상이 실제로 그려지는 영역 (object-fit: cover/contain 반영)
function contentRect(v) {
  const W = v.clientWidth, H = v.clientHeight, vw = v.videoWidth || W, vh = v.videoHeight || H;
  const fit = getComputedStyle(v).objectFit;
  if (fit === 'fill' || !vw || !vh) return { x: 0, y: 0, w: W, h: H };
  const s = fit === 'cover' ? Math.max(W / vw, H / vh) : Math.min(W / vw, H / vh);
  return { x: (W - vw * s) / 2, y: (H - vh * s) / 2, w: vw * s, h: vh * s };
}

export function screenLayer(tileEl, v, owner) {
  let L = layers.get(owner);
  if (L && L.tile === tileEl) return L;
  L?.destroy();
  const inner = tileEl.querySelector('.tile-in');
  const cv = h('canvas', { class: 'scr-ink' });
  const btn = (m, ic, title) => h('button', { class: 'scr-tool', 'data-m': m, title, html: icon(ic, 16),
    onclick: e => { e.stopPropagation(); setMode(mode === m ? null : m); } });
  const tools = h('div', { class: 'scr-tools', onclick: e => e.stopPropagation() },
    btn('ptr', 'pointer', '가리키기 (⇧P) — 내 마우스가 모두에게 빨간 점으로 보여요'),
    btn('pen', 'pen', '표시하기 (⇧D) — 그린 선은 몇 초 뒤 사라져요'));
  inner.append(cv, tools);
  const g = cv.getContext('2d');
  L = { tile: tileEl, v, owner, cv, tools, ptrs: new Map(), strokes: [], raf: 0 };
  layers.set(owner, L);

  // ── 내가 그리기·가리키기 ──
  const norm = e => { const b = v.getBoundingClientRect(), r = contentRect(v); return [(e.clientX - b.left - r.x) / r.w, (e.clientY - b.top - r.y) / r.h]; };
  let lastSend = 0, cur = null, pend = [];
  const sendPtr = (x, y) => { const now = performance.now(); if (now - lastSend < 33) return; lastSend = now; app.net.eph({ t: 'scr-ptr', s: owner, x, y }); };
  const flush = done => {
    if (!cur) return;
    if (pend.length || done) app.net.eph({ t: 'scr-ink', s: owner, id: cur.id, pts: pend, done: !!done });
    pend = [];
  };
  cv.addEventListener('pointerdown', e => {
    if (!mode) return;
    e.stopPropagation(); e.preventDefault();
    if (mode === 'pen') {
      cv.setPointerCapture(e.pointerId);
      const p = norm(e);
      cur = { id: Math.random().toString(36).slice(2, 9), from: app.me.id, pts: [p], done: false, end: 0 };
      L.strokes.push(cur); pend = [p]; kick(L);
    }
  });
  cv.addEventListener('pointermove', e => {
    if (!mode) return;
    const p = norm(e);
    if (mode === 'ptr') { showPtr(L, app.me.id, p[0], p[1]); sendPtr(p[0], p[1]); }
    else if (cur) {
      cur.pts.push(p); pend.push(p); kick(L);
      if (performance.now() - lastSend > 50) { lastSend = performance.now(); flush(false); }
    }
  });
  const up = () => { if (cur) { cur.done = true; cur.end = performance.now(); flush(true); cur = null; } };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('pointerleave', () => { if (mode === 'ptr') { L.ptrs.delete(app.me.id); app.net.eph({ t: 'scr-ptr', s: owner, x: -1, y: -1 }); kick(L); } });
  cv.addEventListener('click', e => { if (mode) e.stopPropagation(); }); // 그리는 중엔 타일 고정(핀) 안 바뀌게

  L.destroy = () => { cancelAnimationFrame(L.raf); cv.remove(); tools.remove(); layers.delete(owner); };
  L.draw = () => draw(L, g);
  paintMode();
  return L;
}

function showPtr(L, from, x, y) {
  if (x < 0) L.ptrs.delete(from); else L.ptrs.set(from, { x, y, t: performance.now() });
  kick(L);
}
function kick(L) { if (!L.raf) L.raf = requestAnimationFrame(() => { L.raf = 0; L.draw(); }); }

function draw(L, g) {
  const { cv, v } = L;
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (!W || !H) return;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  // 캔버스와 영상은 같은 칸을 덮으므로 영상 좌표 → 캔버스 좌표
  const vb = v.getBoundingClientRect(), cb = cv.getBoundingClientRect(), r = contentRect(v);
  const ox = vb.left - cb.left + r.x, oy = vb.top - cb.top + r.y;
  const X = x => ox + x * r.w, Y = y => oy + y * r.h;
  const now = performance.now();
  let alive = false;
  L.strokes = L.strokes.filter(s => !s.done || now - s.end < FADE);
  for (const s of L.strokes) {
    if (s.pts.length < 1) continue;
    const a = s.done ? Math.min(1, (FADE - (now - s.end)) / 1000) : 1;
    g.save();
    g.globalAlpha = Math.max(0, a);
    g.strokeStyle = colorOf(s.from); g.lineWidth = 4; g.lineCap = 'round'; g.lineJoin = 'round';
    g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 4;
    g.beginPath(); g.moveTo(X(s.pts[0][0]), Y(s.pts[0][1]));
    for (const p of s.pts.slice(1)) g.lineTo(X(p[0]), Y(p[1]));
    if (s.pts.length === 1) g.lineTo(X(s.pts[0][0]) + 0.1, Y(s.pts[0][1]));
    g.stroke(); g.restore();
    alive = true;
  }
  for (const [from, p] of L.ptrs) {
    const age = now - p.t;
    if (age > PTR_LIFE) { L.ptrs.delete(from); continue; }
    const a = age > PTR_LIFE - 600 ? (PTR_LIFE - age) / 600 : 1, x = X(p.x), y = Y(p.y), c = colorOf(from);
    g.save(); g.globalAlpha = a;
    g.fillStyle = c + '40'; g.beginPath(); g.arc(x, y, 16, 0, 7); g.fill();
    g.fillStyle = c; g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 7, 0, 7); g.fill(); g.stroke();
    if (from !== app.me.id) {
      const n = nameOf(from);
      g.font = '600 12px system-ui, sans-serif';
      const tw = g.measureText(n).width;
      g.fillStyle = 'rgba(0,0,0,.7)'; g.fillRect(x + 12, y + 10, tw + 10, 18);
      g.fillStyle = '#fff'; g.fillText(n, x + 17, y + 23);
    }
    g.restore();
    alive = true;
  }
  if (alive) kick(L);
}

function setMode(m) {
  if (m && !layers.size) return toast('공유 화면이 있을 때 쓸 수 있어요');
  const was = mode;
  mode = m;
  paintMode();
  if (m && !was) toast(m === 'ptr' ? '가리키기: 공유 화면 위에서 마우스를 움직이면 모두에게 보여요 (Esc로 끄기)' : '표시하기: 공유 화면에 그리면 몇 초 뒤 사라져요 (Esc로 끄기)', { timeout: 3000 });
}
function paintMode() {
  for (const L of layers.values()) {
    L.tile.classList.toggle('scr-drawing', !!mode);
    L.tile.dataset.scrMode = mode || '';
    for (const b of L.tools.children) b.classList.toggle('active', b.dataset.m === mode);
  }
}

export function initPointer() {
  app.net.on('eph', m => {
    const d = m.d || {};
    if (d.t !== 'scr-ptr' && d.t !== 'scr-ink') return;
    const L = layers.get(d.s); if (!L) return;
    if (d.t === 'scr-ptr') return showPtr(L, m.from, d.x, d.y);
    let s = L.strokes.find(x => x.id === d.id && x.from === m.from);
    if (!s) { s = { id: d.id, from: m.from, pts: [], done: false, end: 0 }; L.strokes.push(s); }
    s.pts.push(...(d.pts || []));
    if (d.done) { s.done = true; s.end = performance.now(); }
    kick(L);
  });
  addEventListener('keydown', e => { if (e.key === 'Escape' && mode) setMode(null); });
  app.pointer = { toggle: m => setMode(mode === m ? null : m), mode: () => mode, prune: keep => { for (const [k, L] of layers) if (!keep.has(k) || !L.tile.isConnected) L.destroy(); } };
}
