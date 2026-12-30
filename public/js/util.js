// 공용 유틸: 상태, 이벤트 버스, DOM 헬퍼, 아이콘, 토스트, 메뉴, 다이얼로그
export const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

const DEFAULTS = {
  audioKbps: 510, instrumentMode: false, hd: true, headphones: null,
  camId: '', micId: '', dawId: '', outId: '',
  voiceVol: 1, dawVol: 1, micCh: 'both', micGain: 0, screenCrop: null,
  inst: 'grand', synthVol: 0.8, reverb: 0.18,
  midiInputs: null, midiOut: '',
  sendMidiIn: true, monitorMidiIn: false, remoteToSynth: true, remoteToMidiOut: false, localToMidiOut: false, letPeerSynth: true,
  penOnly: 'auto', dockView: 'keys', kbStart: 48, dockOpen: true, scoreDock: false, focus: false, tab: 'score', noteFont: 18,
  jamLowLatency: false, metroVol: 0.7, barAdj: 0,
  jamJb: 0, outBuf: 'auto', // 버퍼 크기: 수신 지터 버퍼 최소값(ms, 0=가장 작게), 내 기기 출력 버퍼('auto'|0|10|20|40 ms)
  view: 'logic', ratio: 'fill', look: 'natural', smooth: 0, autoLight: true,
};

export const app = {
  settings: Object.assign({}, DEFAULTS, store.get('lr.settings', {})),
  me: null, peers: new Map(), peerState: new Map(), roomId: null,
};
// 에코 수정(2026-12-04): 예전엔 '헤드폰'이 기본값이라 스피커로 들어도 에코 제거가 꺼져 있었어요.
// 한 번 초기화해서, 헤드폰을 직접 확인하기 전까지는 에코 제거를 켜 둬요.
if (!store.get('lr.echoFix1', false)) {
  app.settings.headphones = null; app.settings.instrumentMode = false;
  store.set('lr.settings', app.settings); store.set('lr.echoFix1', true);
}
// 헤드폰을 확인했을 때만 원음(에코 제거 끔)으로 보내요
export const phonesOn = () => app.settings.headphones === true;
export function setSetting(k, v) {
  app.settings[k] = v;
  store.set('lr.settings', app.settings);
  emit('setting', { k, v });
}
// 레슨 비서 대화방 링크: claude.ai 주소만 허용
export const claudeLink = v => { try { const u = new URL(String(v).trim()); return u.protocol === 'https:' && u.hostname === 'claude.ai' ? u.href : null; } catch { return null; } };
export const isTeacher = () => app.me?.role === 'teacher';
export const isStudent = () => app.me?.role !== 'teacher';
// 방 모드: lesson(선생님·레슨생) | jam(합주) | meeting(미팅). 합주·미팅은 모두 같은 권한.
app.mode = 'lesson';
export const canLead = () => app.mode !== 'lesson' || isTeacher();
export const MODE_LABEL = { teacher: '선생님 모드', student: '레슨생 모드', jam: '합주 모드', meeting: '미팅 모드' };
export const modeKey = () => (app.mode === 'lesson' ? (isTeacher() ? 'teacher' : 'student') : app.mode);
export const peerName = id => (id === app.me?.id ? app.me.name : app.peers.get(id)?.name) || '상대';

const bus = new EventTarget();
export function emit(type, detail) { bus.dispatchEvent(new CustomEvent(type, { detail })); }
export function on(type, fn) {
  const f = e => fn(e.detail);
  bus.addEventListener(type, f);
  return () => bus.removeEventListener(type, f);
}

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => (b % 36).toString(36)).join('');
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) {
    if (k == null || k === false) continue;
    el.append(k.nodeType ? k : document.createTextNode(String(k)));
  }
  return el;
}

const P = {
  mic: '<path d="M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3"/>',
  micOff: '<path d="M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3M4 4l16 16"/>',
  cam: '<path d="M3 7h12v10H3zM15 11l6-3v8l-6-3"/>',
  camOff: '<path d="M3 7h12v10H3zM15 11l6-3v8l-6-3M3 3l18 18"/>',
  screen: '<path d="M3 4h18v12H3zM8 20h8M12 16v4"/>',
  screenReq: '<path d="M3 4h18v12H3zM8 20h8M12 16v4M12 13V7M9 10l3 3 3-3"/>',
  link: '<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>',
  leave: '<path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10"/>',
  expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
  shrink: '<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/>',
  hand: '<path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8a8 8 0 0 0 16 0v-3a2 2 0 0 0-4 0"/>',
  pen: '<path d="M4 20l4-1 11-11-3-3L5 16zM14 6l3 3"/>',
  chord: '<path d="M12.5 8.6a5.2 5.2 0 1 0 0 7.8"/><path d="M15 5h5.5L17 12.5"/>',
  bar: '<path d="M3 7h18M3 12h18M3 17h18" stroke-width="1.1"/><path d="M12 7v10" stroke-width="2.6"/>',
  marker: '<path d="M9 11l-6 6v3h9l3-3"/><path d="M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>',
  eraser: '<path d="M8 20h12M5 15l9-9 5 5-9 9H7z"/>',
  undo: '<path d="M4 12a8 8 0 1 0 3-6.2M4 4v4h4M12 8v4l3 2"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M4 19h16"/>',
  upload: '<path d="M12 15V3M7 8l5-5 5 5M4 14v6h16v-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chevL: '<path d="M15 18l-6-6 6-6"/>',
  chevR: '<path d="M9 18l6-6-6-6"/>',
  chevD: '<path d="M6 9l6 6 6-6"/>',
  chevU: '<path d="M6 15l6-6 6 6"/>',
  calendar: '<path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  unlock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  score: '<path d="M3 7h18M3 11h18M3 15h10M17 18V8M15 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0"/>',
  quaver: '<path d="M9 18V5l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="15" r="2.5"/>',
  pointer: '<path d="M5 3l14 7.5-6.2 1.7L10 19z"/>',
  crop: '<path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14"/>',
  flag: '<path d="M5 21V4M5 4h12l-2.5 4L17 12H5"/>',
  note: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h5"/>',
  keys: '<path d="M3 5h18v14H3zM9 13v6M15 13v6M7.5 5v8h3V5M13.5 5v8h3V5"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  share: '<path d="M12 15V3M7 8l5-5 5 5M4 14v6h16v-6"/>',
  zoomIn: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3M11 8v6M8 11h6"/>',
  zoomOut: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3M8 11h6"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  more: '<circle cx="5" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19" cy="12" r="1.5" fill="currentColor"/>',
  gear: '<path d="M4 7h9M17 7h3M15 5v4M4 17h3M11 17h9M9 15v4"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  record: '<circle cx="12" cy="12" r="6" fill="currentColor" stroke="none"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor" stroke="none"/>',
  play: '<path d="M7 4l13 8-13 8z" fill="currentColor"/>',
  panic: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
  users: '<path d="M5.5 8a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M3 20a6 6 0 0 1 12 0M16 4.5a3.5 3.5 0 0 1 0 7M21 20a6 6 0 0 0-3.5-5.4"/>',
  listen: '<path d="M4 15v-3a8 8 0 0 1 16 0v3M4 15h3v5H4zM17 15h3v5h-3z"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  print: '<path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
  wave: '<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2"/>',
  rec: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5" fill="currentColor" stroke="none"/>',
  crown: '<path d="M2 18l2-11 5 5 3-7 3 7 5-5 2 11z"/><path d="M4 21h16"/>',
  handUp: '<path d="M8 12V5a1.5 1.5 0 0 1 3 0v6M11 10V4a1.5 1.5 0 0 1 3 0v6M14 10V5a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-14 0v-2a1.5 1.5 0 0 1 3 0"/>',
  viewSpeaker: '<rect x="3" y="4" width="18" height="11" rx="1.5"/><path d="M4 19h4M10 19h4M16 19h4"/>',
  viewSide: '<rect x="3" y="5" width="8" height="14" rx="1.5"/><rect x="13" y="5" width="8" height="14" rx="1.5"/>',
  viewLogic: '<rect x="3" y="4" width="13" height="16" rx="1.5"/><rect x="18" y="4" width="3" height="7" rx="1"/><rect x="18" y="13" width="3" height="7" rx="1"/>',
  ratio: '<rect x="3" y="6" width="18" height="12" rx="1.5"/><path d="M7 11V9h3M17 13v2h-3"/>',
  guitar: '<path d="M20 3l-8 8M18 2l4 4M12.6 9.4a3.6 3.6 0 0 0-5 .6c-.6.8-1.5 1-2.4 1.3a4.6 4.6 0 1 0 7.5 7.5c.3-.9.5-1.8 1.3-2.4a3.6 3.6 0 0 0 .6-5z"/><circle cx="9.2" cy="14.8" r="1.4"/>',
  metronome: '<path d="M9 3h6l4 18H5zM12 16l5-9M8 16h8"/>',
  bolt: '<path d="M9 9V6a3 3 0 1 0-3 3h3zm0 0v6m0-6h6m-6 6H6a3 3 0 1 0 3 3v-3zm0 0h6m0-6V6a3 3 0 1 1 3 3h-3zm0 0v6m0 0h3a3 3 0 1 1-3 3v-3z"/>',
  edit: '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z"/>',
};
export function icon(name, size = 20) {
  return `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
}
export const iconEl = (name, size) => h('span', { class: 'ico-wrap', html: icon(name, size) });

export function toast(msg, { actions = [], timeout = 4200, kind = '' } = {}) {
  const box = $('#toasts');
  const t = h('div', { class: 'toast ' + kind, role: 'status' }, h('span', { class: 'toast-msg' }, msg));
  for (const a of actions) t.append(h('button', { class: 'btn sm primary', onclick: () => { t.remove(); a.fn(); } }, a.label));
  t.append(h('button', { class: 'icon-btn sm', 'aria-label': '닫기', html: icon('x', 16), onclick: () => t.remove() }));
  box.append(t);
  if (timeout) setTimeout(() => t.remove(), timeout + actions.length * 5000);
  return t;
}

// 팝오버 메뉴 (폴더처럼 옵션을 숨겨둠)
let openMenuEl = null, openAnchor = null, closedAt = 0, closedAnchor = null;
export function menu(anchor, items, { align = 'left', className = '' } = {}) {
  if (closedAnchor === anchor && performance.now() - closedAt < 250) return;
  closeMenu();
  const m = h('div', { class: 'menu ' + className, role: 'menu' });
  for (const it of items) {
    if (!it) continue;
    if (it.sep) { m.append(h('div', { class: 'menu-sep' })); continue; }
    if (it.title) { m.append(h('div', { class: 'menu-title' }, it.title)); continue; }
    if (it.el) { m.append(it.el); continue; }
    m.append(h('button', {
      class: 'menu-item' + (it.danger ? ' danger' : '') + (it.checked ? ' checked' : ''), role: 'menuitem', disabled: !!it.disabled,
      onclick: () => { if (!it.keepOpen) closeMenu(); it.onClick?.(); },
    }, h('span', { class: 'mi-icon', html: it.icon ? icon(it.icon, 18) : '' }), h('span', { class: 'mi-label' }, it.label),
    it.hint ? h('span', { class: 'mi-hint' }, it.hint) : null,
    it.checked ? h('span', { class: 'mi-check', html: icon('check', 16) }) : null));
  }
  document.body.append(m);
  const r = anchor.getBoundingClientRect();
  let x = align === 'right' ? r.right - m.offsetWidth : r.left;
  x = clamp(x, 8, innerWidth - m.offsetWidth - 8);
  let y = r.bottom + 6;
  if (y + m.offsetHeight > innerHeight - 8) y = Math.max(8, r.top - m.offsetHeight - 6);
  m.style.left = x + 'px'; m.style.top = y + 'px';
  openMenuEl = m; openAnchor = anchor;
  setTimeout(() => document.addEventListener('pointerdown', outside, true));
  document.addEventListener('keydown', escMenu);
  return m;
}
function outside(e) {
  if (openMenuEl && !openMenuEl.contains(e.target)) {
    if (openAnchor?.contains(e.target)) { closedAnchor = openAnchor; closedAt = performance.now(); }
    closeMenu();
  }
}
// Esc로 메뉴 닫기 (창보다 먼저, 누르던 버튼으로 돌아감)
function escMenu(e) {
  if (e.key !== 'Escape' || !openMenuEl) return;
  e.preventDefault(); e.stopPropagation();
  const back = openAnchor; closeMenu(); back?.focus?.({ preventScroll: true });
}
export function closeMenu() {
  openMenuEl?.remove(); openMenuEl = null; openAnchor = null;
  document.removeEventListener('pointerdown', outside, true);
  document.removeEventListener('keydown', escMenu);
}

// 간단한 입력/확인 다이얼로그 (iPad에서도 깔끔하게)
export function promptDialog({ title, value = '', placeholder = '', ok = '확인', type = 'text' }) {
  return new Promise(resolve => {
    const dlg = $('#dlg');
    const input = h('input', { class: 'input', type, value, placeholder });
    const form = h('form', { method: 'dialog', class: 'dlg-body' },
      h('h3', {}, title), input,
      h('div', { class: 'dlg-actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { dlg.close(); resolve(null); } }, '취소'),
        h('button', { class: 'btn primary', type: 'submit' }, ok)));
    form.addEventListener('submit', e => { e.preventDefault(); dlg.close(); resolve(input.value.trim() || null); });
    dlg.replaceChildren(form);
    dlg.showModal();
    setTimeout(() => { input.focus(); input.select(); }, 30);
  });
}
export function confirmDialog(msg, { ok = '확인', danger = false } = {}) {
  return new Promise(resolve => {
    const dlg = $('#dlg');
    dlg.replaceChildren(h('div', { class: 'dlg-body' }, h('p', {}, msg),
      h('div', { class: 'dlg-actions' },
        h('button', { class: 'btn', onclick: () => { dlg.close(); resolve(false); } }, '취소'),
        h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), onclick: () => { dlg.close(); resolve(true); } }, ok))));
    dlg.showModal();
  });
}

export function download(filename, data, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const ta = h('textarea', { style: 'position:fixed;opacity:0' }); ta.value = text; document.body.append(ta);
    ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok;
  }
}
export function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  const u = ['KB', 'MB', 'GB']; let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < 2);
  return n.toFixed(n < 10 ? 1 : 0) + ' ' + u[i];
}
export function fmtWhen(ts) {
  const d = new Date(ts);
  return d.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
export const isTouch = () => matchMedia('(pointer: coarse)').matches;
export const roomLink = () => `${location.origin}/r/${app.roomId}`;
