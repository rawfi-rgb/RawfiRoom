// 악보 탭: PDF/이미지/빈 오선지 + 실시간 공동 필기 (Apple Pencil 지원)
import { app, h, icon, uid, toast, menu, closeMenu, on, emit, confirmDialog, promptDialog, setSetting, download, isTeacher, canLead } from './util.js';

// 선생님이 정하는 권한 (Y 'perm'): studentInk(레슨생 필기 허용), lockPages(레슨생 페이지 고정)
import { uploadFile, addFileRecord } from './files.js';
import { loadChordNet, readChord, cleanChord, prettyChord } from './chordread.js'; // 손글씨 코드 읽기 (이 기기 안에서만)

let pdfjsReady;
function loadPdfJs() {
  if (!pdfjsReady) pdfjsReady = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
    s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'; res(window.pdfjsLib); };
    s.onerror = () => { pdfjsReady = null; rej(new Error('PDF 뷰어를 불러오지 못했어요')); };
    document.head.append(s);
  });
  return pdfjsReady;
}

const COLORS = ['#e5484d', '#2f6fed', '#18a058', '#111111', '#f59e0b', '#a855f7'];

import * as Y from '/vendor/yjs/dist/yjs.mjs'; // 우리 서버에서 (CDN이 막혀도 열리게)

// ── 종이(오선지 종류)와 음표 도장 ──
// 좌표는 모두 '페이지 폭 = 1' 기준. 기존 '오선지'(staff)는 예전과 똑같은 위치라 이전 필기가 그대로 맞아요.
export const PAPERS = [
  { id: 'staff', label: '오선지', hint: '11단' },
  { id: 'grand', label: '피아노 큰 보표', hint: '높은음·낮은음 6단' },
  { id: 'tab', label: '기타 TAB', hint: '6줄 8단' },
  { id: 'stafftab', label: '오선 + 기타 TAB', hint: '5단' },
];
const PAPER_A = 1.414;
function paperLayout(paper = 'staff', A = PAPER_A) {
  const g = 0.011, tg = 0.013, mx = 0.07, top = 0.07 * A, H = A - 0.14 * A, staves = [];
  if (paper === 'grand') { const step = H / 6; for (let i = 0; i < 6; i++) { staves.push({ y: top + i * step, n: 5, g, kind: 'treble', sys: i }); staves.push({ y: top + i * step + 7 * g, n: 5, g, kind: 'bass', sys: i }); } }
  else if (paper === 'tab') { const step = H / 8; for (let i = 0; i < 8; i++) staves.push({ y: top + i * step, n: 6, g: tg, kind: 'tab', sys: i }); }
  else if (paper === 'stafftab') { const step = H / 5; for (let i = 0; i < 5; i++) { staves.push({ y: top + i * step, n: 5, g, kind: 'treble', sys: i }); staves.push({ y: top + i * step + 7 * g, n: 6, g: tg, kind: 'tab', sys: i }); } }
  else { const step = H / 11; for (let i = 0; i < 11; i++) staves.push({ y: top + i * step, n: 5, g, kind: 'staff', sys: i }); }
  return { mx, staves };
}
const CLEF_FONT = '"Apple Symbols","Bravura","Noto Music","Segoe UI Symbol",serif';
function drawClef(ctx, ch, x, top, height) {
  ctx.font = `100px ${CLEF_FONT}`;
  const m = ctx.measureText(ch), gh = (m.actualBoundingBoxAscent || 0) + (m.actualBoundingBoxDescent || 0);
  if (!(gh > 5) || !(m.width > 5)) return;
  const sc = height / gh;
  ctx.font = `${100 * sc}px ${CLEF_FONT}`;
  ctx.fillText(ch, x, top + m.actualBoundingBoxAscent * sc);
}
export function drawPaper(ctx, w, hgt, paper = 'staff') {
  ctx.fillStyle = '#fffef9'; ctx.fillRect(0, 0, w, hgt);
  ctx.strokeStyle = '#555'; ctx.fillStyle = '#444'; ctx.lineWidth = Math.max(1, w / 900);
  const L = paperLayout(paper, hgt / w), X0 = L.mx * w, X1 = w - L.mx * w;
  for (const sv of L.staves) {
    for (let l = 0; l < sv.n; l++) { const y = (sv.y + l * sv.g) * w; ctx.beginPath(); ctx.moveTo(X0, y); ctx.lineTo(X1, y); ctx.stroke(); }
    const g = sv.g * w, y0 = sv.y * w;
    if (sv.kind === 'tab') {
      ctx.save(); ctx.font = `700 ${g * 1.35}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ['T', 'A', 'B'].forEach((c, i) => ctx.fillText(c, X0 + g * 1.1, y0 + g * (1.2 + i * 1.3)));
      ctx.restore();
      ctx.beginPath(); ctx.moveTo(X0, y0); ctx.lineTo(X0, y0 + 5 * g); ctx.moveTo(X1, y0); ctx.lineTo(X1, y0 + 5 * g); ctx.stroke();
    } else if (sv.kind === 'treble') drawClef(ctx, '\u{1D11E}', X0 + g * 0.4, y0 - 1.7 * g, 7.4 * g);
    else if (sv.kind === 'bass') drawClef(ctx, '\u{1D122}', X0 + g * 0.4, y0 - 0.05 * g, 3.4 * g);
  }
  if (paper === 'grand') for (const sv of L.staves.filter(v => v.kind === 'treble')) {
    const g = sv.g * w, y0 = sv.y * w, y1 = y0 + 11 * g;
    ctx.beginPath(); ctx.moveTo(X0, y0); ctx.lineTo(X0, y1); ctx.moveTo(X1, y0); ctx.lineTo(X1, y1); ctx.stroke();
    // 피아노 보표 묶음 괄호 {
    const bx = X0 - g * 0.5, mid = (y0 + y1) / 2;
    ctx.save(); ctx.lineWidth = g * 0.28; ctx.beginPath();
    ctx.moveTo(bx, y0); ctx.bezierCurveTo(bx - g * 1.1, y0 + g, bx + g * 0.2, mid - g * 1.2, bx - g * 0.9, mid);
    ctx.bezierCurveTo(bx + g * 0.2, mid + g * 1.2, bx - g * 1.1, y1 - g, bx, y1); ctx.stroke(); ctx.restore();
  }
}

export const SYMS = [
  { id: 'w', label: '온음표' }, { id: 'h', label: '2분음표' }, { id: 'q', label: '4분음표' }, { id: 'e', label: '8분음표' }, { id: 's', label: '16분음표' },
  { id: 'r4', label: '4분쉼표' }, { id: 'r8', label: '8분쉼표' }, { id: 'dot', label: '점' },
  { id: 'sharp', label: '샵 ♯' }, { id: 'flat', label: '플랫 ♭' }, { id: 'nat', label: '제자리 ♮' }, { id: 'bar', label: '마디선' },
];
// 마디선이 지나갈 단: y에서 가장 가까운 단(큰 보표·오선+TAB은 두 줄을 한 번에) → { y, hh, g }
function systems(paper, A) {
  const m = new Map();
  for (const sv of paperLayout(paper, A).staves) {
    const b = sv.y + (sv.n - 1) * sv.g, e = m.get(sv.sys);
    if (e) { e.y = Math.min(e.y, sv.y); e.b = Math.max(e.b, b); } else m.set(sv.sys, { y: sv.y, b, g: sv.g });
  }
  return [...m.values()].map(e => ({ y: e.y, g: e.g, hh: e.b - e.y }));
}
// ── 코드 글자 하나 그리기 (k: {txt, p:[왼쪽 x, 글자 밑줄 y], sz}) ──
const CHORD_FONT = '"Helvetica Neue", Arial, "Apple SD Gothic Neo", system-ui, sans-serif';
let mctx = null; const chordWs = new Map();
function chordW(k) { // 페이지 폭 = 1 기준 글자 폭
  let w = chordWs.get(k.txt);
  if (w == null) { mctx ||= document.createElement('canvas').getContext('2d'); mctx.font = `600 100px ${CHORD_FONT}`; w = mctx.measureText(prettyChord(k.txt)).width / 100; chordWs.set(k.txt, w); }
  return w * k.sz;
}
const chordBox = k => ({ x0: k.p[0], x1: k.p[0] + chordW(k), y0: k.p[1] - k.sz * 0.76, y1: k.p[1] + k.sz * 0.1 });
function drawChord(ctx, k, W) {
  ctx.save(); ctx.fillStyle = k.c || '#111'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.font = `600 ${k.sz * W}px ${CHORD_FONT}`; ctx.fillText(prettyChord(k.txt), k.p[0] * W, k.p[1] * W); ctx.restore();
}
// 음표 도장 하나 그리기 (k: {sym, p:[x,y], g, sd(1=기둥 위), lg:[덧줄 y…], hh(마디선 길이)})
export function drawSym(ctx, k, W) {
  const g = k.g * W, x = k.p[0] * W, y = k.p[1] * W;
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = k.c || '#111'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (k.ga) ctx.globalAlpha = k.ga;
  const line = (x1, y1, x2, y2, lw) => { ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };
  for (const ly of k.lg || []) line(x - 1.05 * g, ly * W, x + 1.05 * g, ly * W, Math.max(1, W / 900));
  const sym = k.sym;
  if ('whqes'.includes(sym) && sym.length === 1) {
    ctx.save(); ctx.translate(x, y);
    if (sym === 'w') { ctx.lineWidth = 0.2 * g; ctx.beginPath(); ctx.ellipse(0, 0, 0.72 * g, 0.42 * g, 0, 0, 7); ctx.stroke(); }
    else {
      ctx.rotate(-0.38); ctx.beginPath(); ctx.ellipse(0, 0, 0.62 * g, 0.42 * g, 0, 0, 7);
      if (sym === 'h') { ctx.lineWidth = 0.16 * g; ctx.stroke(); } else ctx.fill();
    }
    ctx.restore();
    if (sym !== 'w') {
      const up = k.sd !== -1, sx = up ? x + 0.56 * g : x - 0.56 * g, ey = up ? y - 3.4 * g : y + 3.4 * g;
      line(sx, y + (up ? -0.15 : 0.15) * g, sx, ey, 0.11 * g);
      const flags = sym === 'e' ? 1 : sym === 's' ? 2 : 0;
      ctx.lineWidth = 0.24 * g;
      for (let i = 0; i < flags; i++) {
        const fy = ey + (up ? 1 : -1) * i * 0.85 * g, d = up ? 1 : -1;
        ctx.beginPath(); ctx.moveTo(sx, fy);
        ctx.bezierCurveTo(sx + 0.15 * g, fy + d * 0.9 * g, sx + 1.25 * g, fy + d * 1.0 * g, sx + 0.85 * g, fy + d * 2.1 * g);
        ctx.stroke();
      }
    }
  } else if (sym === 'r4') {
    ctx.lineWidth = 0.26 * g; ctx.beginPath();
    ctx.moveTo(x - 0.25 * g, y - 1.5 * g); ctx.lineTo(x + 0.35 * g, y - 0.75 * g); ctx.lineTo(x - 0.25 * g, y - 0.05 * g);
    ctx.lineTo(x + 0.35 * g, y + 0.7 * g); ctx.quadraticCurveTo(x - 0.55 * g, y + 0.45 * g, x - 0.05 * g, y + 1.4 * g); ctx.stroke();
  } else if (sym === 'r8') {
    ctx.beginPath(); ctx.arc(x - 0.35 * g, y - 0.5 * g, 0.26 * g, 0, 7); ctx.fill();
    ctx.lineWidth = 0.14 * g; ctx.beginPath(); ctx.moveTo(x - 0.35 * g, y - 0.3 * g);
    ctx.quadraticCurveTo(x + 0.1 * g, y - 0.25 * g, x + 0.5 * g, y - 0.85 * g); ctx.lineTo(x - 0.05 * g, y + 1.1 * g); ctx.stroke();
  } else if (sym === 'dot') {
    ctx.beginPath(); ctx.arc(x, y, 0.2 * g, 0, 7); ctx.fill();
  } else if (sym === 'sharp') {
    line(x - 0.22 * g, y - 1.3 * g, x - 0.22 * g, y + 1.4 * g, 0.1 * g); line(x + 0.22 * g, y - 1.4 * g, x + 0.22 * g, y + 1.3 * g, 0.1 * g);
    line(x - 0.55 * g, y - 0.3 * g, x + 0.55 * g, y - 0.6 * g, 0.28 * g); line(x - 0.55 * g, y + 0.6 * g, x + 0.55 * g, y + 0.3 * g, 0.28 * g);
  } else if (sym === 'flat') {
    line(x - 0.3 * g, y - 2.3 * g, x - 0.3 * g, y + 0.55 * g, 0.12 * g);
    ctx.lineWidth = 0.2 * g; ctx.beginPath(); ctx.moveTo(x - 0.3 * g, y + 0.55 * g);
    ctx.bezierCurveTo(x + 0.9 * g, y - 0.2 * g, x + 0.4 * g, y - 1.0 * g, x - 0.3 * g, y - 0.25 * g); ctx.stroke();
  } else if (sym === 'nat') {
    line(x - 0.3 * g, y - 1.45 * g, x - 0.3 * g, y + 0.65 * g, 0.1 * g); line(x + 0.3 * g, y - 0.65 * g, x + 0.3 * g, y + 1.45 * g, 0.1 * g);
    line(x - 0.3 * g, y - 0.3 * g, x + 0.3 * g, y - 0.5 * g, 0.26 * g); line(x - 0.3 * g, y + 0.5 * g, x + 0.3 * g, y + 0.3 * g, 0.26 * g);
  } else if (sym === 'bar') {
    line(x, y, x, y + (k.hh || 4 * k.g) * W, Math.max(1.5, 0.13 * g));
  }
  ctx.restore();
}

export function initScore(pane) {
  const doc = app.doc, S = app.settings;
  const ys = doc.getMap('score');        // current, page
  const scores = doc.getMap('scores');   // id -> {name,url,kind,pages}
  const strokes = doc.getArray('strokes');
  const perm = doc.getMap('perm');
  const locked = () => !canLead() && !!perm.get('lockPages');
  const inkBlocked = () => !canLead() && perm.get('studentInk') === false;
  // 되돌리기: 내 필기·지우기·페이지 지우기만 기록 (상대 필기는 건드리지 않음) → ⌘Z / ⇧⌘Z
  const INK = { ink: true };
  const um = new Y.UndoManager(strokes, { trackedOrigins: new Set([INK]), captureTimeout: 0 });
  const st = { fit: S.scoreFit || 'width', tool: 'pen', color: COLORS[0], width: 3, zoom: 1, page: 1, follow: true, pdf: null, pdfUrl: null, imgs: new Map(),
    penOnly: S.penOnly === 'on', sym: S.scoreSym || 'q', symSize: 1, noteColor: '#111111', placing: null, ghost: null, drawing: null, live: new Map(), W: 0, H: 0, dpr: 1, token: 0, scroller: null };

  // ── 툴바 ──
  const libBtn = h('button', { class: 'btn sm', onclick: e => openLib(e.currentTarget) }, h('span', { html: icon('folder', 16) }), h('span', { class: 'lib-name' }, '악보함'), h('span', { html: icon('chevD', 14) }));
  const pageLbl = h('span', { class: 'page-lbl' }, '–');
  const prevB = h('button', { class: 'icon-btn sm', title: '이전 페이지', html: icon('chevL', 18), onclick: () => setPage(st.page - 1) });
  const nextB = h('button', { class: 'icon-btn sm', title: '다음 페이지', html: icon('chevR', 18), onclick: () => setPage(st.page + 1) });
  const followB = h('button', { class: 'chip active', title: '페이지 넘김을 서로 맞춤', onclick: () => { st.follow = !st.follow; followB.classList.toggle('active', st.follow); if (st.follow) syncFromShared(); } }, '함께 넘기기');
  const toolBtns = [['hand', '이동'], ['pen', '펜 (끝에서 잠깐 멈추면 직선)'], ['chord', '코드 펜 (쓴 코드가 글자로 바뀜)'], ['note', '음표 도장 (오선에 자동으로 맞춤 · 다시 누르면 종류 선택)'], ['bar', '마디선 (누른 단에 세로줄 · 다시 누르면 한 번에 나누기)'], ['marker', '형광펜'], ['eraser', '지우개']].map(([t, label]) =>
    h('button', { class: 'tool-btn', 'data-tool': t, title: label, 'aria-label': label, html: icon(t === 'note' ? 'quaver' : t, 20),
      onclick: e => { if (t === 'note' && st.tool === 'note') openSyms(e.currentTarget); else if (t === 'bar' && st.tool === 'bar') openBars(e.currentTarget); else { setTool(t); if (t === 'note' && !st.symHinted) { st.symHinted = true; openSyms(e.currentTarget); } } } }));
  const colorBtn = h('button', { class: 'tool-btn', title: '색·굵기', onclick: e => openColors(e.currentTarget) }, h('span', { class: 'swatch' }));
  const undoB = h('button', { class: 'tool-btn', title: '되돌리기 (⌘Z)', html: icon('undo', 20), onclick: undo });
  const redoB = h('button', { class: 'tool-btn redo', title: '다시 하기 (⇧⌘Z)', html: icon('undo', 20), onclick: redo });
  const fitB = h('button', { class: 'tool-btn', onclick: () => setFit(st.fit === 'page' ? 'width' : 'page') });
  const fullB = h('button', { class: 'tool-btn', title: '악보 전체 화면 (Esc로 닫기)', html: icon('expand', 20), onclick: () => toggleFull() });
  const moreB = h('button', { class: 'tool-btn', title: '더보기', html: icon('more', 20), onclick: e => openMore(e.currentTarget) });
  const bar = h('div', { class: 'toolbar' },
    libBtn, h('div', { class: 'pager' }, prevB, pageLbl, nextB), followB, h('span', { class: 'spacer' }),
    h('div', { class: 'tools' }, ...toolBtns, colorBtn, undoB, redoB, fitB, fullB, moreB));

  const bg = h('canvas', { class: 'page-bg' }), ink = h('canvas', { class: 'page-ink' });
  const wrap = h('div', { class: 'page-wrap' }, bg, ink);
  const view = h('div', { class: 'score-view' }, wrap);
  const fileIn = h('input', { type: 'file', accept: 'application/pdf,image/*', hidden: true, onchange: () => { if (fileIn.files[0]) openFile(fileIn.files[0]); fileIn.value = ''; } });
  const empty = h('div', { class: 'empty' },
    h('div', { class: 'empty-icon', html: icon('score', 40) }),
    h('h3', {}, '악보를 띄워 함께 필기하세요'),
    h('p', { class: 'muted' }, 'PDF·이미지 악보를 올리거나 빈 오선지를 만들면, 두 사람의 필기가 실시간으로 공유돼요.'),
    h('div', { class: 'row center wrap' },
      h('button', { class: 'btn primary', onclick: () => fileIn.click() }, h('span', { html: icon('upload', 16) }), '악보 올리기 (PDF·이미지)'),
      h('button', { class: 'btn', onclick: e => paperMenu(e.currentTarget) }, h('span', { html: icon('plus', 16) }), '빈 오선지')));
  pane.append(bar, view, empty, fileIn);

  const inkTool = () => st.tool === 'note' || st.tool === 'chord' || st.tool === 'bar'; // 검은 악보 색을 쓰는 도구
  function setTool(t) {
    if (st.tool === 'chord' && t !== 'chord') { flushChord(); hidePop(); }
    st.tool = t;
    for (const b of toolBtns) b.classList.toggle('active', b.dataset.tool === t);
    ink.classList.toggle('hand', t === 'hand');
    st.ghost = null;
    paintSwatch(); if (st.inkReady) reqInk();
    if (t === 'chord') {
      loadChordNet().catch(() => toast('코드 읽기를 불러오지 못했어요. 쓴 글씨는 그대로 남아요', { kind: 'warn' }));
      if (!st.chordHinted) { st.chordHinted = true; toast('코드를 쓰고 잠깐 멈추면 글자로 바뀌어요 · 틀리면 글자를 톡 눌러 고쳐요', { timeout: 5000 }); }
    }
    if (t === 'bar' && !st.barHinted) { st.barHinted = true; toast('누른 단에 마디선이 생겨요 · 마디선 단추를 한 번 더 누르면 2·3·4마디로 한 번에 나눠요', { timeout: 5000 }); }
  }
  function paintSwatch() { colorBtn.firstChild.style.background = inkTool() ? st.noteColor : st.color; colorBtn.firstChild.style.transform = `scale(${0.6 + st.width / 10})`; }
  paintSwatch(); setTool('pen');

  const cur = () => scores.get(ys.get('current'));
  const pageCount = () => { const s = cur(); if (!s) return 0; if (s.kind === 'pdf') return st.pdf && st.pdfUrl === s.url ? st.pdf.numPages : (s.pages || 1); return s.pages || 1; };

  // ── 악보함(폴더) ──
  function openLib(anchor) {
    const items = [{ title: '악보함' }];
    const list = [...scores.entries()].sort((a, b) => b[1].ts - a[1].ts);
    for (const [id, s] of list) items.push({ label: s.name, icon: s.kind === 'staff' ? 'score' : 'file', checked: id === ys.get('current'), onClick: () => select(id) });
    if (!list.length) items.push({ label: '아직 악보가 없어요', disabled: true });
    items.push({ sep: true },
      { label: 'PDF·이미지 올리기', icon: 'upload', onClick: () => fileIn.click() },
      { label: '빈 오선지 만들기 (오선·큰 보표·TAB)', icon: 'plus', onClick: () => paperMenu(anchor) },
      cur() ? { label: '이 악보 이름 바꾸기', icon: 'edit', onClick: renameCur } : null,
      cur() && (canLead() || cur().by === app.me.id) ? { label: '악보함에서 삭제', icon: 'trash', danger: true, onClick: removeCur } : null);
    menu(anchor, items);
  }
  function select(id) { doc.transact(() => { ys.set('current', id); ys.set('page', 1); }); }
  async function openFile(file) {
    const kind = file.type === 'application/pdf' || /\.pdf$/i.test(file.name) ? 'pdf' : 'image';
    const t = toast(`'${file.name}' 올리는 중…`, { timeout: 0 });
    try {
      const info = await uploadFile(file);
      addFileRecord(info);
      addScore({ name: file.name.replace(/\.[^.]+$/, ''), url: info.url, kind });
    } catch (e) { toast('업로드 실패: ' + e.message, { kind: 'warn' }); }
    t.remove();
  }
  function addScore(s) {
    const id = uid();
    doc.transact(() => { scores.set(id, { ...s, pages: s.pages || 1, by: app.me.id, ts: Date.now() }); ys.set('current', id); ys.set('page', 1); });
  }
  on('open-score', f => addScore({ name: f.name.replace(/\.[^.]+$/, ''), url: f.url, kind: /\.pdf$/i.test(f.name) ? 'pdf' : 'image' }));
  function newStaff(paper = 'staff') {
    const P = PAPERS.find(x => x.id === paper) || PAPERS[0];
    addScore({ name: `${P.label} ${new Date().toLocaleDateString('ko-KR')}`, kind: 'staff', paper: P.id, pages: 1 });
    if (/iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) toast('Apple Pencil로 바로 써요 · 음표 도장은 오선에 자동으로 맞춰져요 · 선 끝에서 잠깐 멈추면 직선', { timeout: 5000 });
  }
  function paperMenu(anchor) {
    menu(anchor, [{ title: '빈 종이 고르기' }, ...PAPERS.map(P => ({ label: P.label, hint: P.hint, icon: P.id === 'tab' ? 'keys' : 'score', onClick: () => newStaff(P.id) }))]);
  }
  // ── 음표 도장 고르기 ──
  function symPreview(id, size = 34) {
    const c = h('canvas', { width: size * 2, height: size * 2, style: `width:${size}px;height:${size}px` }), x = c.getContext('2d');
    const k = { sym: id, p: [0.5, id === 'bar' ? 0.2 : 0.62], g: 0.16, sd: 1, hh: 0.6, c: '#e9e9ee' };
    if ('hqes'.includes(id) && id.length === 1) k.p = [0.42, 0.78];
    drawSym(x, k, size * 2);
    return c;
  }
  function openSyms(anchor) {
    const grid = h('div', { class: 'sym-grid' }, ...SYMS.map(S2 => h('button', { class: 'sym-btn' + (st.sym === S2.id ? ' active' : ''), title: S2.label, 'aria-label': S2.label,
      onclick: () => { st.sym = S2.id; setSetting('scoreSym', S2.id); setTool('note'); closeMenu(); } }, symPreview(S2.id), h('span', {}, S2.label.replace(/ [♯♭♮]$/, '')))));
    const sizes = h('div', { class: 'ratio-chips' }, ...[[0.8, '작게'], [1, '보통'], [1.3, '크게']].map(([v, l]) => h('button', { class: 'chip' + (st.symSize === v ? ' active' : ''),
      onclick: e => { st.symSize = v; for (const b of sizes.children) b.classList.toggle('active', b === e.currentTarget); } }, l)));
    menu(anchor, [{ title: '음표 도장 — 누른 곳의 줄·칸에 맞춰 찍혀요' }, { el: grid }, { title: 'PDF·사진 악보에서 크기' }, { el: sizes },
      { el: h('p', { class: 'menu-note' }, '끌면서 위치를 고르고 떼면 찍혀요. 오선 밖은 덧줄이 자동으로 그려져요. 지우개·⌘Z로 지울 수 있어요.') }], { align: 'right' });
  }
  // ── 마디선 ──
  const canEdit = k => canLead() || k.by === app.me.id;
  const pageItems = () => { const sid = ys.get('current'); return strokes.toArray().filter(k => k.sid === sid && k.pg === st.page); };
  // 마디선 하나: 오선지면 가장 가까운 단 전체 높이, 다른 단의 마디선과 거의 같은 자리면 딱 맞춤. PDF·사진은 누른 자리(끌면 그 길이)
  function makeBar([x, y], from) {
    const s = cur(), base = { sym: 'bar', c: st.noteColor, w: 0, a: 1 };
    const near = pageItems().filter(k => k.sym === 'bar' && Math.abs(k.p[0] - x) < 0.008).sort((a, b) => Math.abs(a.p[0] - x) - Math.abs(b.p[0] - x))[0];
    if (s?.kind === 'staff') {
      const e = systems(s.paper, st.H / st.W || PAPER_A).sort((a, b) => Math.abs(y - a.y - a.hh / 2) - Math.abs(y - b.y - b.hh / 2))[0];
      return { ...base, p: [near ? near.p[0] : Math.min(0.93, Math.max(0.07, x)), e.y], g: e.g, hh: e.hh };
    }
    const g = 0.0095 * st.symSize;
    if (from && Math.abs(y - from[1]) > 0.012) { st.barH = Math.abs(y - from[1]); return { ...base, p: [from[0], Math.min(y, from[1])], g, hh: st.barH }; }
    return { ...base, p: [from ? from[0] : near ? near.p[0] : x, from ? from[1] : y], g, hh: st.barH || 4 * g };
  }
  function openBars(anchor) {
    const s = cur(), staff = s?.kind === 'staff', bars = pageItems().filter(k => k.sym === 'bar' && canEdit(k));
    const chips = h('div', { class: 'ratio-chips' }, ...[2, 3, 4].map(n => h('button', { class: 'chip', onclick: () => { closeMenu(); divideBars(n); } }, `${n}마디`)));
    menu(anchor, [
      ...(staff ? [{ title: '이 페이지 모든 단을 한 번에 나누기' }, { el: chips }] : []),
      { el: h('p', { class: 'menu-note' }, staff ? '한 줄씩 넣으려면 원하는 자리를 누르세요. 직접 넣은 마디선이 있는 단은 그대로 둬요.' : '누른 자리에 마디선이 생겨요. 위에서 아래로 끌면 그 길이로 그어지고, 다음부터는 같은 길이로 찍혀요.') },
      bars.length ? { label: '이 페이지 마디선 모두 지우기', icon: 'trash', danger: true, onClick: () => dropItems(k => bars.some(b => b.id === k.id)) } : null,
    ], { align: 'right' });
  }
  function dropItems(test) {
    doc.transact(() => { const arr = strokes.toArray(); for (let i = arr.length - 1; i >= 0; i--) if (test(arr[i])) strokes.delete(i, 1); }, INK);
  }
  function divideBars(n) {
    const s = cur(); if (s?.kind !== 'staff') return;
    if (inkBlocked()) return toast('선생님이 지금은 필기를 잠가뒀어요');
    const old = pageItems().filter(k => k.dv && canEdit(k)).map(k => k.id), keep = pageItems().filter(k => k.sym === 'bar' && !old.includes(k.id));
    const add = [], x0 = 0.07, x1 = 0.93, base = { sym: 'bar', c: st.noteColor, w: 0, a: 1, sid: ys.get('current'), pg: st.page, by: app.me.id, dv: 1 };
    for (const e of systems(s.paper, st.H / st.W || PAPER_A)) {
      if (keep.some(k => Math.abs(k.p[1] - e.y) < e.g)) continue;
      for (let i = 1; i <= n; i++) add.push({ ...base, id: uid(), p: [Math.round((x0 + (x1 - x0) * i / n) * 1e4) / 1e4, e.y], g: e.g, hh: e.hh });
    }
    if (!add.length) return toast('모든 단에 이미 마디선이 있어요. 지우고 다시 나눌 수 있어요');
    doc.transact(() => {
      const arr = strokes.toArray(); for (let i = arr.length - 1; i >= 0; i--) if (old.includes(arr[i].id)) strokes.delete(i, 1);
      strokes.push(add);
    }, INK);
  }

  // ── 코드 펜: 이 도구로 쓴 획만 모아서, 잠깐 멈추면 코드 글자로 바꿈 (보통 펜 필기는 절대 건드리지 않음) ──
  const CHORD_WAIT = 900;
  let grp = null, lastChord = null, unread = null, pop = null; // grp: 쓰는 중인 코드 { sid, pg, recs, base?, box } · lastChord: 방금 바뀐 코드(이어 쓰기·되돌리기용)
  const chordSrc = new Map(); // 코드 글자 id → 원래 손글씨 (이 기기에서 바꾼 것만)
  const boxOf = ps => { let x0 = 9, y0 = 9, x1 = -9, y1 = -9; for (const p of ps) for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); } return { x0, y0, x1, y1 }; };
  const gapTo = (a, b) => ({ x: Math.max(b.x0 - a.x1, a.x0 - b.x1, 0), y: Math.max(b.y0 - a.y1, a.y0 - b.y1, 0) });
  const joins = (box, nb) => { const hh = Math.max(box.y1 - box.y0, 0.022), g = gapTo(box, nb); return g.x < Math.max(hh, 0.028) && g.y < hh * 0.6; };
  function chordStroke(rec) {
    const nb = boxOf([rec.p]);
    if (grp && !(grp.sid === rec.sid && grp.pg === rec.pg && joins(grp.box, nb))) flushChord(); // 떨어진 곳 = 다음 코드
    if (!grp && unread && Date.now() - unread.at < 20000 && unread.g.sid === rec.sid && unread.g.pg === rec.pg && joins(unread.g.box, nb)) grp = unread.g; // 못 읽은 글씨에 이어 쓰면 합쳐서 다시
    unread = null;
    if (!grp) {
      grp = { sid: rec.sid, pg: rec.pg, recs: [], box: nb };
      // 'F'까지 쓰고 멈췄다가 '#m7'을 이어 쓴 경우: 방금 바뀐 글자와 합쳐서 다시 읽음
      const L = lastChord, k = L && Date.now() - L.at < 20000 && pageItems().find(z => z.id === L.id);
      if (k && k.sid === rec.sid && k.pg === rec.pg) {
        const tb = chordBox(k), hh = L.box.y1 - L.box.y0;
        if (nb.x0 > tb.x0 + (tb.x1 - tb.x0) * 0.5 && nb.x0 - Math.max(tb.x1, L.box.x1) < hh * 0.6 && gapTo(tb, nb).y < hh * 0.4) {
          const dx = nb.x0 < L.box.x1 ? Math.min(0, tb.x1 - L.box.x1) : 0, dy = (tb.y0 + tb.y1) / 2 - (L.box.y0 + L.box.y1) / 2; // 손글씨를 글자 자리로 옮겨서 이어 붙임
          grp.base = { id: k.id, src: L.src, ps: L.src.map(z => z.p.map((v, i) => v + (i % 2 ? dy : dx))), k };
        }
      }
    }
    grp.recs.push(rec); grp.box = boxOf(grp.recs.map(z => z.p));
    armChord();
  }
  function armChord() { if (!grp) return; clearTimeout(grp.t); const g = grp; g.t = setTimeout(() => { if (grp === g && !st.drawing) flushChord(); }, CHORD_WAIT); }
  function flushChord() { const g = grp; grp = null; if (g) { clearTimeout(g.t); convertChord(g); } }
  async function convertChord(g) {
    try { await loadChordNet(); } catch { return; }
    const live = new Set(strokes.toArray().map(k => k.id)), recs = g.recs.filter(k => live.has(k.id)); // 그 사이 지우거나 되돌린 획은 빼고
    if (!recs.length || inkBlocked() || !scores.has(g.sid)) return;
    const base = g.base && live.has(g.base.id) ? g.base : null;
    let r; try { r = readChord([...(base ? base.ps : []), ...recs.map(k => k.p)]); } catch (e) { console.warn('chord', e); return; }
    const src = [...(base ? base.src : []), ...recs], box = boxOf([...(base ? base.ps : []), ...recs.map(k => k.p)]), alt = r.list.slice(0, 4).map(z => z.txt);
    const ctx = { ids: recs.map(k => k.id), baseId: base?.id, src, box, sid: g.sid, pg: g.pg, alt, at: base ? base.k : null };
    const here = () => st.tool === 'chord' && g.sid === ys.get('current') && g.pg === st.page && !st.drawing && !grp;
    if (!r.ok) { unread = { g, at: Date.now() }; if (here()) showPop({ box, alt, title: '코드로 읽기 어려워요', pick: t => putChord(ctx, t) }); return; }
    const id = putChord(ctx, alt[0]);
    if (here()) openFix(id, true);
  }
  // 손글씨 획을 지우고 그 자리에 코드 글자를 둠 (한 번에 되돌릴 수 있게 한 묶음으로)
  function putChord(c, txt) {
    const s = scores.get(c.sid), id = uid(), all = strokes.toArray(), page = all.filter(k => k.sid === c.sid && k.pg === c.pg);
    let x = c.box.x0, y = c.box.y1, sz;
    if (c.at) { x = c.at.p[0]; y = c.at.p[1]; sz = c.at.sz; }
    else if (s?.kind === 'staff') {
      // 오선지: 크기를 고르게, 단 바로 위 같은 높이에 나란히
      sz = 0.027;
      let best = null;
      for (const e of systems(s.paper, PAPER_A)) { const d = Math.abs((c.box.y0 + c.box.y1) / 2 - (e.y - 2.5 * e.g)); if (d < 4 * e.g && (!best || d < best.d)) best = { by: e.y - 2 * e.g, d }; }
      if (best) y = best.by;
    } else {
      // PDF·사진: 쓴 크기대로, 옆 코드와 비슷하면 크기·높이를 맞춤
      sz = Math.min(0.05, Math.max(0.014, (c.box.y1 - c.box.y0) * 1.1));
      const nb = page.filter(k => k.txt && Math.abs(k.p[1] - y) < sz * 0.7 && k.sz / sz > 0.6 && k.sz / sz < 1.6).sort((a, b) => Math.abs(a.p[0] - x) - Math.abs(b.p[0] - x))[0];
      if (nb) { sz = nb.sz; y = nb.p[1]; }
    }
    const k = { id, sid: c.sid, pg: c.pg, txt, alt: c.alt, p: [x, y], sz, c: c.src[0]?.c || st.noteColor, w: 0, a: 1, by: app.me.id };
    k.p[0] = Math.max(0.005, Math.min(k.p[0], 0.995 - chordW(k)));
    doc.transact(() => {
      for (let i = all.length - 1; i >= 0; i--) if (c.ids.includes(all[i].id) || all[i].id === c.baseId) strokes.delete(i, 1);
      strokes.push([k]);
    }, INK);
    unread = null; chordSrc.set(id, c.src); lastChord = { id, src: c.src, box: c.box, at: Date.now() };
    return id;
  }
  function setChord(id, txt) {
    const i = strokes.toArray().findIndex(k => k.id === id); if (i < 0) return;
    const k = strokes.get(i); if (k.txt === txt) return;
    if (lastChord?.id === id) lastChord = null; // 고친 코드는 다시 읽지 않음
    const n = { ...k, txt, alt: [...new Set([...(k.alt || []), txt])].slice(-5) };
    doc.transact(() => { strokes.delete(i, 1); strokes.insert(i, [n]); }, INK);
  }
  function openFix(id, fresh) {
    const k = strokes.toArray().find(z => z.id === id); if (!k) return;
    const src = chordSrc.get(id);
    showPop({ id, box: chordBox(k), alt: k.alt || [], now: k.txt, auto: fresh, pick: t => setChord(id, t), type: k.txt,
      ink: src ? () => { doc.transact(() => { const i = strokes.toArray().findIndex(z => z.id === id); if (i < 0) return; strokes.delete(i, 1); strokes.push(src.map(z => ({ ...z, id: uid() }))); }, INK); lastChord = null; } : null });
  }
  // 코드 고치기 말풍선: 다른 후보 · 직접 입력 · 손글씨로
  function hidePop() { if (pop) { clearTimeout(pop.t); pop.el.remove(); pop = null; } }
  function showPop(o) {
    hidePop();
    const pick = t => { hidePop(); o.pick(t); };
    const el = h('div', { class: 'chord-pop', role: 'dialog', 'aria-label': '코드 고치기', onpointerdown: e => e.stopPropagation() });
    const row = h('div', { class: 'chord-row' },
      ...o.alt.slice(0, 5).map(t => h('button', { class: 'chip' + (t === o.now ? ' active' : ''), onclick: () => pick(t) }, prettyChord(t))),
      h('button', { class: 'chip', onclick: () => ask() }, '직접 입력'),
      o.ink ? h('button', { class: 'chip', onclick: () => { hidePop(); o.ink(); } }, '손글씨로') : null,
      h('button', { class: 'icon-btn sm', 'aria-label': '닫기', html: icon('x', 16), onclick: hidePop }));
    const ask = async () => { hidePop(); const t = cleanChord(await promptDialog({ title: '코드 입력', value: o.type || o.alt[0] || '' })); if (t) o.pick(t); };
    if (o.title) el.append(h('div', { class: 'chord-title' }, o.title));
    el.append(row); wrap.append(el);
    pop = { el, id: o.id };
    // 쓸 자리를 가리지 않게 코드 위쪽에, 위가 좁으면 아래에. 보이는 화면 안으로
    const W = st.W, w = el.offsetWidth, hh = el.offsetHeight, lo = view.scrollLeft - wrap.offsetLeft + view.offsetLeft + 4, hi = lo + view.clientWidth - w - 8;
    let top = o.box.y0 * W - hh - 10; if (top < Math.max(0, view.scrollTop - 12)) top = o.box.y1 * W + 12;
    el.style.left = Math.max(Math.min(lo, 0), Math.min(o.box.x0 * W, Math.max(0, Math.min(hi, W - w)))) + 'px'; el.style.top = top + 'px';
    if (o.auto) pop.t = setTimeout(hidePop, 7000);
  }
  const chordAt = ([x, y]) => pageItems().reverse().find(k => { if (!k.txt || !canEdit(k)) return false; const b = chordBox(k), m = 0.006; return x > b.x0 - m && x < b.x1 + m && y > b.y0 - m && y < b.y1 + m; });
  strokes.observe(() => { if (pop?.id && !strokes.toArray().some(k => k.id === pop.id)) hidePop(); });

  async function renameCur() {
    const s = cur(); if (!s) return;
    const name = await promptDialog({ title: '악보 이름', value: s.name });
    if (name) scores.set(ys.get('current'), { ...s, name });
  }
  async function removeCur() {
    const id = ys.get('current'), s = cur();
    if (!s) return;
    const keepInk = strokes.toArray().filter(k => k.sid === id);
    setTimeout(() => toast(`'${s.name}'을(를) 악보함에서 지웠어요 (원본 파일은 자료함에 있어요)`, { timeout: 10000, actions: [{ label: '되돌리기', fn: () => {
      doc.transact(() => { scores.set(id, s); if (keepInk.length) strokes.push(keepInk); ys.set('current', id); ys.set('page', 1); });
      toast('악보와 필기를 되살렸어요');
    } }] }));
    doc.transact(() => {
      const arr = strokes.toArray();
      for (let i = arr.length - 1; i >= 0; i--) if (arr[i].sid === id) strokes.delete(i, 1);
      scores.delete(id);
      const next = [...scores.keys()][0];
      if (next) ys.set('current', next); else ys.delete('current');
      ys.set('page', 1);
    });
  }

  function openColors(anchor) {
    const sw = h('div', { class: 'swatches' }, ...COLORS.map(c => h('button', { class: 'sw' + (c === (inkTool() ? st.noteColor : st.color) ? ' active' : ''), style: `background:${c}`, 'aria-label': c, onclick: e => { if (inkTool()) st.noteColor = c; else st.color = c; paintSwatch(); if (st.tool === 'hand' || st.tool === 'eraser') setTool('pen'); for (const b of sw.children) b.classList.toggle('active', b === e.currentTarget); } })));
    const wd = h('div', { class: 'widths' }, ...[1.5, 3, 5, 8].map(w => h('button', { class: 'wbtn' + (w === st.width ? ' active' : ''), onclick: e => { st.width = w; paintSwatch(); for (const b of wd.children) b.classList.toggle('active', b === e.currentTarget); } }, h('i', { style: `height:${w}px` }))));
    menu(anchor, [{ title: '색' }, { el: sw }, { title: '굵기' }, { el: wd }], { align: 'right' });
  }
  function openMore(anchor) {
    const s = cur();
    menu(anchor, [
      { label: '확대', icon: 'zoomIn', keepOpen: true, onClick: () => zoom(1.2) },
      { label: '축소', icon: 'zoomOut', keepOpen: true, onClick: () => zoom(1 / 1.2) },
      { label: '폭에 맞추기', icon: 'expand', checked: st.fit === 'width', onClick: () => setFit('width') },
      { label: '페이지 전체 보기', icon: 'shrink', checked: st.fit === 'page', onClick: () => setFit('page') },
      { label: pane.classList.contains('score-full') ? '전체 화면 닫기' : '악보 전체 화면', icon: 'expand', hint: 'Esc로 닫기', onClick: () => toggleFull() },
      { sep: true },
      { label: '펜(Apple Pencil)으로만 필기', hint: '손가락은 스크롤', checked: st.penOnly, onClick: () => { st.penOnly = !st.penOnly; setSetting('penOnly', st.penOnly ? 'on' : 'off'); } },
      s?.kind === 'staff' ? { label: '오선지 페이지 추가', icon: 'plus', onClick: () => { scores.set(ys.get('current'), { ...s, pages: (s.pages || 1) + 1 }); setPage((s.pages || 1) + 1); } } : null,
      { label: '필기 포함 이미지로 저장', icon: 'download', disabled: !s, onClick: exportPng },
      { sep: true },
      { label: canLead() ? '이 페이지 필기 모두 지우기' : '이 페이지 내 필기 지우기', icon: 'trash', danger: true, disabled: !s, onClick: clearPage },
    ], { align: 'right' });
  }
  function zoom(f) { st.zoom = Math.min(4, Math.max(0.5, st.zoom * f)); render(); }
  // ── 보기: 폭 맞춤 / 페이지 전체, 전체 화면 ──
  function setFit(f) { st.fit = f; st.zoom = 1; setSetting('scoreFit', f); paintFit(); render(); }
  function paintFit() {
    fitB.innerHTML = icon(st.fit === 'page' ? 'expand' : 'shrink', 20);
    fitB.title = st.fit === 'page' ? '폭에 맞추기 (크게)' : '페이지 전체 보기 (한 장이 다 보이게)';
    fitB.classList.toggle('active', st.fit === 'page');
  }
  let fitBeforeFull = null;
  function toggleFull(on = !pane.classList.contains('score-full')) {
    pane.classList.toggle('score-full', on);
    document.body.classList.toggle('score-full-on', on);
    if (on) {
      fitBeforeFull = st.fit; st.fit = 'page'; st.zoom = 1;
      document.documentElement.requestFullscreen?.().catch(() => {});
      toast('악보 전체 화면 · ←→ 페이지 · ⌘Z 되돌리기 · Esc 닫기', { timeout: 2500 });
    } else {
      if (fitBeforeFull) st.fit = fitBeforeFull; fitBeforeFull = null;
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    }
    fullB.innerHTML = icon(on ? 'shrink' : 'expand', 20);
    fullB.classList.toggle('active', on);
    paintFit(); render();
  }
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && pane.classList.contains('score-full')) toggleFull(false); });
  paintFit();

  // ── 페이지 ──
  function setPage(n) {
    if (locked()) { toast('선생님이 페이지를 넘겨요 (페이지 고정 중)'); return; }
    const max = pageCount();
    n = Math.max(1, Math.min(max || 1, n));
    if (n === st.page) return;
    st.page = n;
    if (st.follow) ys.set('page', n);
    render();
  }
  function syncFromShared() {
    st.page = ys.get('page') || 1;
    render();
  }
  ys.observe(e => {
    if (e.keysChanged.has('current')) { st.page = ys.get('page') || 1; render(); return; }
    if (st.follow || locked()) syncFromShared();
  });
  let prevPerm = null;
  perm.observe(() => {
    const sig = `${locked()}|${inkBlocked()}`, first = prevPerm === null || !app.peers.size;
    const changed = sig !== prevPerm; prevPerm = sig;
    if (locked()) { st.follow = true; followB.classList.add('active'); syncFromShared(); }
    followB.disabled = locked(); prevB.disabled = nextB.disabled = locked() || prevB.disabled;
    bar.classList.toggle('ink-locked', inkBlocked());
    if (!canLead() && changed && !first) toast(locked() ? '선생님이 페이지를 고정했어요' : inkBlocked() ? '선생님이 필기를 잠갔어요' : '필기·페이지 넘김이 자유로워졌어요');
  });
  scores.observe(() => render());

  // ── 렌더링 ──
  async function render() {
    const s = cur();
    if (grp && (grp.sid !== ys.get('current') || grp.pg !== st.page)) flushChord();
    hidePop();
    const token = ++st.token;
    empty.hidden = !!s; view.hidden = !s; bar.classList.toggle('disabled', !s);
    if (!!app.scoreOpen !== !!s) { app.scoreOpen = !!s; emit('score-open'); } // 악보를 띄우면 악보 칸을 넓게 (layout.js)
    libBtn.querySelector('.lib-name').textContent = s ? s.name : '악보함';
    if (!s) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    let W = Math.max(200, Math.floor((view.clientWidth - 24) * st.zoom));
    let aspect = 1.414, draw;
    try {
      if (s.kind === 'pdf') {
        if (st.pdfUrl !== s.url) {
          const lib = await loadPdfJs();
          st.pdf = await lib.getDocument(s.url).promise; st.pdfUrl = s.url;
          if (s.pages !== st.pdf.numPages) scores.set(ys.get('current'), { ...s, pages: st.pdf.numPages });
        }
        if (token !== st.token) return;
        st.page = Math.min(st.page, st.pdf.numPages);
        const page = await st.pdf.getPage(st.page);
        const vp1 = page.getViewport({ scale: 1 });
        aspect = vp1.height / vp1.width;
        draw = async ctx => {
          st.task?.cancel?.();
          st.task = page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: W * dpr / vp1.width }) });
          await st.task.promise.catch(() => {});
        };
      } else if (s.kind === 'image') {
        let img = st.imgs.get(s.url);
        if (!img) { img = new Image(); img.src = s.url; await img.decode(); st.imgs.set(s.url, img); }
        aspect = img.naturalHeight / img.naturalWidth;
        draw = ctx => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, bg.width, bg.height); ctx.drawImage(img, 0, 0, bg.width, bg.height); };
      } else {
        draw = ctx => drawPaper(ctx, bg.width, bg.height, s.paper);
      }
    } catch (e) { toast(e.message || '악보를 열 수 없어요', { kind: 'warn' }); return; }
    if (token !== st.token) return;
    // 페이지 전체 보기: 한 장이 화면 높이 안에 다 들어오게
    if (st.fit === 'page') W = Math.max(120, Math.floor(Math.min(view.clientWidth - 24, (view.clientHeight - 24) / aspect) * st.zoom));
    const H = Math.round(W * aspect);
    st.W = W; st.H = H; st.dpr = dpr;
    for (const c of [bg, ink]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.width = W + 'px'; c.style.height = H + 'px'; }
    wrap.style.width = W + 'px'; wrap.style.height = H + 'px';
    pageLbl.textContent = `${st.page} / ${pageCount()}`;
    prevB.disabled = st.page <= 1; nextB.disabled = st.page >= pageCount();
    await draw(bg.getContext('2d'));
    drawInk();
  }
  let inkRaf = 0;
  const reqInk = () => { if (!inkRaf) inkRaf = requestAnimationFrame(() => { inkRaf = 0; drawInk(); }); };
  st.inkReady = true;
  function drawInk() {
    const s = ys.get('current');
    const ctx = ink.getContext('2d');
    ctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
    ctx.clearRect(0, 0, st.W, st.H);
    for (const k of strokes.toArray()) if (k.sid === s && k.pg === st.page) drawStroke(ctx, k);
    for (const k of st.live.values()) if (k.sid === s && k.pg === st.page) drawStroke(ctx, k);
    if (st.drawing) drawStroke(ctx, st.drawing);
    const gk = st.placing?.k || st.ghost;
    if (gk) drawSym(ctx, { ...gk, ga: st.placing ? 0.75 : 0.32 }, st.W);
  }
  function drawStroke(ctx, k, W = st.W) {
    if (k.sym) return drawSym(ctx, k, W);
    if (k.txt) return drawChord(ctx, k, W);
    const p = k.p;
    if (!p || p.length < 2) return;
    // Apple Pencil 필압: 점마다 굵기가 달라짐
    if (k.f && k.a === 1 && p.length >= 6 && k.f.length * 2 === p.length) {
      const base = k.w * W / 1000, n = p.length / 2;
      ctx.save(); ctx.strokeStyle = k.c; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      let sx = p[0] * W, sy = p[1] * W;
      for (let j = 1; j < n; j++) {
        const cx = p[j * 2] * W, cy = p[j * 2 + 1] * W;
        const last = j === n - 1, ex = last ? cx : (p[j * 2] + p[j * 2 + 2]) / 2 * W, ey = last ? cy : (p[j * 2 + 1] + p[j * 2 + 3]) / 2 * W;
        ctx.lineWidth = base * (0.3 + 1.25 * Math.min(1, (k.f[j - 1] + k.f[j]) / 2));
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.quadraticCurveTo(cx, cy, ex, ey); ctx.stroke();
        sx = ex; sy = ey;
      }
      ctx.restore(); return;
    }
    ctx.save();
    ctx.globalAlpha = k.a; ctx.strokeStyle = k.c; ctx.fillStyle = k.c;
    ctx.lineWidth = k.w * W / 1000; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (k.a < 1) ctx.globalCompositeOperation = 'multiply';
    if (p.length === 2) { ctx.beginPath(); ctx.arc(p[0] * W, p[1] * W, ctx.lineWidth / 2, 0, Math.PI * 2); ctx.fill(); ctx.restore(); return; }
    ctx.beginPath(); ctx.moveTo(p[0] * W, p[1] * W);
    for (let i = 2; i < p.length - 2; i += 2) {
      const mx = (p[i] + p[i + 2]) / 2 * W, my = (p[i + 1] + p[i + 3]) / 2 * W;
      ctx.quadraticCurveTo(p[i] * W, p[i + 1] * W, mx, my);
    }
    ctx.lineTo(p[p.length - 2] * W, p[p.length - 1] * W);
    ctx.stroke(); ctx.restore();
  }
  strokes.observe(e => {
    for (const item of e.changes.added) for (const c of item.content.getContent()) st.live.delete(c.id);
    reqInk();
  });
  new ResizeObserver(() => { clearTimeout(st.rt); st.rt = setTimeout(() => { if (Math.abs(view.clientWidth - st.lastVW) > 4 || (st.fit === 'page' && Math.abs(view.clientHeight - st.lastVH) > 4)) { st.lastVW = view.clientWidth; st.lastVH = view.clientHeight; render(); } }, 120); }).observe(view);

  // ── 필기 입력 ──
  const pt = e => {
    const r = ink.getBoundingClientRect();
    return [Math.round((e.clientX - r.left) / st.W * 10000) / 10000, Math.round((e.clientY - r.top) / st.W * 10000) / 10000];
  };
  ink.addEventListener('pointerdown', e => {
    if (!cur() || st.tool === 'hand') return;
    if (inkBlocked() && !(e.pointerType === 'touch' && st.penOnly)) { toast('선생님이 지금은 필기를 잠가뒀어요'); return; }
    if (e.pointerType === 'pen' && !st.penOnly && S.penOnly === 'auto') {
      st.penOnly = true; setSetting('penOnly', 'on');
      toast('Apple Pencil 감지 — 이제 펜으로 쓰고, 손가락으로는 스크롤해요 (더보기 메뉴에서 변경)');
    }
    e.preventDefault();
    if (e.pointerType === 'touch' && st.penOnly) { // 손가락: 직접 스크롤
      st.scroller = { id: e.pointerId, x: e.clientX, y: e.clientY, sl: view.scrollLeft, stp: view.scrollTop };
      return;
    }
    if (st.drawing) return;
    try { ink.setPointerCapture(e.pointerId); } catch {}
    if (st.tool === 'eraser') { st.erasing = e.pointerId; eraseAt(pt(e)); return; }
    if (st.tool === 'note') { st.placing = { pid: e.pointerId, k: makeSym(pt(e)) }; st.ghost = null; reqInk(); return; }
    if (st.tool === 'bar') { const at = pt(e); st.placing = { pid: e.pointerId, at, k: makeBar(at) }; st.ghost = null; reqInk(); return; }
    if (st.tool === 'chord') {
      hidePop(); if (grp) clearTimeout(grp.t);
      const at = pt(e);
      st.drawing = { id: uid(), pid: e.pointerId, sid: ys.get('current'), pg: st.page, c: st.noteColor, w: 2.4, a: 1, p: at, by: app.me.id, sent: 0, f: null, t: performance.now(), chord: true, hit: grp ? null : chordAt(at)?.id };
      reqInk(); return; // 톡 누르기일 수 있어서, 움직이기 시작하면 상대에게 보냄
    }
    const marker = st.tool === 'marker';
    st.drawing = { id: uid(), pid: e.pointerId, sid: ys.get('current'), pg: st.page, c: st.color, w: marker ? st.width * 5 : st.width, a: marker ? 0.35 : 1, p: pt(e), by: app.me.id, sent: 0,
      f: !marker && e.pointerType === 'pen' ? [fq(e.pressure)] : null, t: performance.now() };
    armStraight();
    sendLive(); reqInk();
  });
  ink.addEventListener('pointermove', e => {
    if (st.scroller?.id === e.pointerId) {
      view.scrollLeft = st.scroller.sl - (e.clientX - st.scroller.x);
      view.scrollTop = st.scroller.stp - (e.clientY - st.scroller.y);
      return;
    }
    if (st.erasing === e.pointerId) { eraseAt(pt(e)); return; }
    if (st.placing?.pid === e.pointerId) { st.placing.k = st.placing.at ? makeBar(pt(e), cur()?.kind === 'staff' ? null : st.placing.at) : makeSym(pt(e)); reqInk(); return; }
    const d = st.drawing;
    if (!d) {
      // Apple Pencil 호버(지원 iPad)·마우스: 음표가 찍힐 자리를 미리 보여줌
      if ((st.tool === 'note' || st.tool === 'bar') && e.pointerType !== 'touch' && !e.buttons) { st.ghost = st.tool === 'bar' ? makeBar(pt(e)) : makeSym(pt(e)); reqInk(); }
      return;
    }
    if (d.pid !== e.pointerId) return;
    if (d.straight) { // 직선으로 바뀐 뒤엔 끝점만 따라감 (가로·세로 가까우면 딱 맞춤)
      let [x, y] = pt(e);
      const dx = x - d.p[0], dy = y - d.p[1], ang = Math.abs(Math.atan2(dy, dx));
      if (ang < 0.12 || ang > Math.PI - 0.12) y = d.p[1]; else if (Math.abs(ang - Math.PI / 2) < 0.12) x = d.p[0];
      d.p[2] = x; d.p[3] = y; d.sent = 0;
      sendLive(); reqInk(); return;
    }
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    let moved = false;
    for (const ev of evs.length ? evs : [e]) {
      const [x, y] = pt(ev), n = d.p.length;
      if (Math.hypot(x - d.p[n - 2], y - d.p[n - 1]) > 0.0012) { d.p.push(x, y); if (d.f) d.f.push(fq(ev.pressure)); moved = true; }
    }
    if (moved && !d.chord) armStraight();
    if (d.chord && !moved && d.p.length < 4) return;
    sendLive(); reqInk();
  });
  const end = e => {
    if (st.scroller?.id === e.pointerId) { st.scroller = null; return; }
    if (st.erasing === e.pointerId) { st.erasing = null; return; }
    if (st.placing?.pid === e.pointerId) {
      const k = st.placing.k; st.placing = null;
      const dup = k?.sym === 'bar' && pageItems().some(z => z.sym === 'bar' && z.p[0] === k.p[0] && z.p[1] === k.p[1]); // 같은 자리에 겹쳐 찍지 않음
      if (e.type === 'pointerup' && k && !dup) doc.transact(() => strokes.push([{ ...k, id: uid(), sid: ys.get('current'), pg: st.page, by: app.me.id }]), INK);
      reqInk(); return;
    }
    const d = st.drawing;
    if (!d || d.pid !== e.pointerId) return;
    st.drawing = null; clearTimeout(st.straightT);
    if (d.chord) {
      const b = boxOf([d.p]), tap = Math.max(b.x1 - b.x0, b.y1 - b.y0) < 0.005;
      if (tap && !grp) { app.net.eph({ t: 'ink-end', id: d.id }); reqInk(); if (d.hit) openFix(d.hit); return; } // 코드 글자를 톡 = 고치기, 빈 곳을 톡 = 아무 일 없음
      if (e.type === 'pointercancel') { app.net.eph({ t: 'ink-end', id: d.id }); armChord(); reqInk(); return; }
    }
    const rec = { id: d.id, sid: d.sid, pg: d.pg, c: d.c, w: d.w, a: d.a, p: d.p, by: d.by };
    if (d.f && d.f.length * 2 === d.p.length && Math.max(...d.f) - Math.min(...d.f) > 0.04) rec.f = d.f; // 필압이 실제로 있을 때만
    doc.transact(() => strokes.push([rec]), INK);
    app.net.eph({ t: 'ink-end', id: d.id });
    if (d.chord) chordStroke(rec);
    reqInk();
  };
  ink.addEventListener('pointerup', end);
  ink.addEventListener('pointercancel', end);
  ink.addEventListener('pointerleave', () => { if (st.ghost) { st.ghost = null; reqInk(); } });
  // iPad: Pencil로 길게 누를 때 돋보기·텍스트 선택이 뜨지 않게
  ink.addEventListener('touchstart', e => { if ([...e.touches].some(t => t.touchType === 'stylus')) e.preventDefault(); }, { passive: false });
  const fq = v => Math.round(Math.min(1, Math.max(0.05, v || 0.5)) * 100) / 100;
  // 선을 긋다 끝에서 잠깐(0.45초) 멈추면 곧은 직선으로 (기둥·마디선·꼬리 잇기)
  function armStraight() {
    clearTimeout(st.straightT);
    const d = st.drawing; if (!d || d.straight) return;
    st.straightT = setTimeout(() => {
      if (st.drawing !== d || d.straight || d.p.length < 8) return;
      const n = d.p.length, x0 = d.p[0], y0 = d.p[1], x1 = d.p[n - 2], y1 = d.p[n - 1], len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 0.015) return;
      // 거의 곧게 그은 선만 (구불구불한 글씨·동그라미는 그대로)
      let maxOff = 0;
      for (let i = 2; i < n - 2; i += 2) maxOff = Math.max(maxOff, Math.abs((x1 - x0) * (y0 - d.p[i + 1]) - (x0 - d.p[i]) * (y1 - y0)) / len);
      if (maxOff > Math.max(0.006, len * 0.12)) return;
      const fa = d.f ? d.f.reduce((a, b) => a + b, 0) / d.f.length : null;
      d.p = [x0, y0, x1, y1]; d.f = fa != null ? [fa, fa] : null; d.straight = true; d.sent = 0;
      sendLive(); reqInk();
    }, 450);
  }
  // 음표 도장: 오선지면 가장 가까운 줄·칸에 맞추고, 기둥 방향·덧줄을 정함
  function makeSym([x, y]) {
    if (st.sym === 'bar') return makeBar([x, y]);
    const s = cur(), sym = st.sym, base = { sym, c: st.noteColor, w: 0, a: 1 };
    if (s?.kind === 'staff') {
      const L = paperLayout(s.paper, st.H / st.W || PAPER_A);
      let best = null;
      for (const sv of L.staves) {
        if (sv.kind === 'tab') continue;
        const mid = sv.y + 2 * sv.g, d = Math.abs(y - mid);
        if (d < 7 * sv.g && (!best || d < best.d)) best = { sv, d };
      }
      if (best) {
        const { sv } = best, g = sv.g;
        let k = sym === 'r4' || sym === 'r8' ? 4 : Math.round((y - sv.y) / (g / 2));
        k = Math.max(-8, Math.min(16, k));
        const lg = [];
        if ('whqes'.includes(sym) && sym.length === 1) { for (let e2 = -2; e2 >= k; e2 -= 2) lg.push(sv.y + e2 * g / 2); for (let e2 = 10; e2 <= k; e2 += 2) lg.push(sv.y + e2 * g / 2); }
        return { ...base, p: [x, sv.y + k * g / 2], g, sd: k <= 4 ? -1 : 1, lg };
      }
    }
    const g = 0.0095 * st.symSize;
    return { ...base, p: [x, y], g, sd: 1, hh: 4 * g };
  }

  let liveRaf = 0;
  function sendLive() {
    if (liveRaf) return;
    liveRaf = requestAnimationFrame(() => {
      liveRaf = 0;
      const d = st.drawing; if (!d) return;
      const from = Math.max(0, d.sent - 2);
      app.net.eph({ t: 'ink', id: d.id, sid: d.sid, pg: d.pg, c: d.c, w: d.w, a: d.a, from, p: d.p.slice(from), f: d.f ? d.f.slice(from / 2) : undefined });
      d.sent = d.p.length;
    });
  }
  app.net.on('eph', m => {
    const d = m.d;
    if (d?.t === 'ink') {
      let k = st.live.get(d.id);
      if (!k) { k = { ...d, p: [] }; st.live.set(d.id, k); }
      k.p.length = Math.min(k.p.length, d.from); k.p.push(...d.p);
      if (d.f) { k.f = k.f || []; k.f.length = Math.min(k.f.length, d.from / 2); k.f.push(...d.f); } else delete k.f;
      clearTimeout(k.timer); k.timer = setTimeout(() => { st.live.delete(d.id); reqInk(); }, 8000);
      reqInk();
    } else if (d?.t === 'ink-end') { setTimeout(() => { st.live.delete(d.id); reqInk(); }, 1500); }
  });

  function eraseAt([x, y]) {
    const r = 14 / st.W, sid = ys.get('current');
    const arr = strokes.toArray(), del = [];
    arr.forEach((k, i) => {
      if (k.sid !== sid || k.pg !== st.page || (!canLead() && k.by !== app.me.id)) return;
      if (k.txt) { const b = chordBox(k); if (x > b.x0 - r && x < b.x1 + r && y > b.y0 - r && y < b.y1 + r) del.push(i); return; }
      if (k.sym) { const cy = k.sym === 'bar' ? k.p[1] + (k.hh || 0) / 2 : k.p[1]; if (Math.abs(k.p[0] - x) < r + k.g && Math.abs(cy - y) < r + (k.sym === 'bar' ? (k.hh || 0) / 2 : k.g * 1.2)) del.push(i); return; }
      for (let j = 0; j < k.p.length; j += 2) if (Math.hypot(k.p[j] - x, k.p[j + 1] - y) < r + k.w / 2000) { del.push(i); return; }
    });
    if (del.length) doc.transact(() => { for (const i of del.reverse()) strokes.delete(i, 1); }, INK);
  }
  function undo() { if (um.undoStack.length) um.undo(); else toast('되돌릴 필기가 없어요', { timeout: 1500 }); }
  function redo() { if (um.redoStack.length) um.redo(); else toast('다시 할 필기가 없어요', { timeout: 1500 }); }
  const paintUndo = () => { undoB.disabled = !um.undoStack.length; redoB.disabled = !um.redoStack.length; };
  for (const ev of ['stack-item-added', 'stack-item-popped', 'stack-cleared']) um.on(ev, paintUndo);
  paintUndo();
  async function clearPage() {
    const all = canLead();
    const sid = ys.get('current'), arr = strokes.toArray();
    const gone = arr.filter(k => k.sid === sid && k.pg === st.page && (all || k.by === app.me.id));
    if (!gone.length) return toast('지울 필기가 없어요');
    doc.transact(() => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i].sid === sid && arr[i].pg === st.page && (all || arr[i].by === app.me.id)) strokes.delete(i, 1); }, INK);
    toast(`필기 ${gone.length}획을 지웠어요`, { timeout: 10000, actions: [{ label: '되돌리기', fn: () => { strokes.push(gone); toast('필기를 되살렸어요'); } }] });
  }
  // 수업 기록용: 필기가 있는 모든 악보 페이지를 '악보 + 필기' PNG로 (화면과 별개로 그림)
  app.scoreExport = async (W = 1400) => {
    const out = [], all = strokes.toArray();
    for (const [id, s] of scores.entries()) {
      const pages = new Set(all.filter(k => k.sid === id).map(k => k.pg));
      if (s.kind === 'staff') for (let i = 1; i <= (s.pages || 1); i++) pages.add(i);
      if (!pages.size) continue; // 필기 없는 악보는 원본 파일이 자료함에 있음
      let pdf = null, img = null;
      try {
        if (s.kind === 'pdf') pdf = await (await loadPdfJs()).getDocument(s.url).promise;
        if (s.kind === 'image') { img = new Image(); img.src = s.url; await img.decode(); }
      } catch { continue; }
      for (const pg of [...pages].sort((a, b) => a - b)) {
        const c = document.createElement('canvas'), ctx = c.getContext('2d');
        let aspect = 1.414;
        try {
          if (pdf) {
            if (pg > pdf.numPages) continue;
            const page = await pdf.getPage(pg), vp1 = page.getViewport({ scale: 1 });
            aspect = vp1.height / vp1.width; c.width = W; c.height = Math.round(W * aspect);
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
            await page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: W / vp1.width }) }).promise;
          } else if (img) {
            aspect = img.naturalHeight / img.naturalWidth; c.width = W; c.height = Math.round(W * aspect);
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
          } else { c.width = W; c.height = Math.round(W * aspect); drawPaper(ctx, c.width, c.height, s.paper); }
        } catch { continue; }
        for (const k of all) if (k.sid === id && k.pg === pg) drawStroke(ctx, k, W);
        const blob = await new Promise(res => c.toBlob(res, 'image/png'));
        out.push({ name: `${s.name}${pages.size > 1 || pdf ? ` p${pg}` : ''}.png`, blob });
      }
    }
    return out;
  };

  function exportPng() {
    const c = h('canvas', { width: bg.width, height: bg.height });
    const ctx = c.getContext('2d'); ctx.drawImage(bg, 0, 0); ctx.drawImage(ink, 0, 0);
    c.toBlob(b => download(`${cur().name}-p${st.page}.png`, b), 'image/png');
  }

  // 키보드로 페이지 넘김 (블루투스 페이지 터너 호환)
  addEventListener('keydown', e => {
    if (pane.hidden || !pane.classList.contains('active') || e.target.closest?.('input,textarea,select,[contenteditable="true"]')) return;
    if (document.querySelector('#dlg')?.open) return;
    // ⌘Z 되돌리기 · ⇧⌘Z / ⌘Y 다시 하기
    if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.key.toLowerCase() === 'y' || e.shiftKey) redo(); else undo();
      return;
    }
    if (e.key === 'Escape' && pane.classList.contains('score-full')) { e.preventDefault(); toggleFull(false); return; }
    if (e.key === 'PageDown' || e.key === 'ArrowRight') { e.preventDefault(); setPage(st.page + 1); }
    if (e.key === 'PageUp' || e.key === 'ArrowLeft') { e.preventDefault(); setPage(st.page - 1); }
  });
  on('tab', t => { if (t === 'score') render(); });
  st.page = ys.get('page') || 1;
  render();
}
