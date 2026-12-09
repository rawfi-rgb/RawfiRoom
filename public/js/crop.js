// 영역 공유: 전체 화면을 받은 뒤 고른 부분만 잘라서 보냄
// (창 공유는 Logic 플러그인 창처럼 따로 뜬 창이 빠짐 → 전체 화면 + 영역으로 해결. 5K에서 잘라내므로 글자도 선명)
import { $, h } from './util.js';

export const cropSupported = () => 'MediaStreamTrackProcessor' in window && 'MediaStreamTrackGenerator' in window && 'VideoFrame' in window;

const even = v => Math.max(0, Math.round(v / 2) * 2);

// raw(화면 영상 트랙)에서 rect(0~1 비율 {x,y,w,h}) 부분만 잘라낸 새 트랙
export function cropTrack(raw, rect) {
  const proc = new MediaStreamTrackProcessor({ track: raw });
  const gen = new MediaStreamTrackGenerator({ kind: 'video' });
  const ac = new AbortController();
  const rs = raw.getSettings?.() || {};
  // 보낼 때 해상도 조절(rtc.tune)에 쓰는 예상 크기
  gen._size = { width: Math.round((rs.width || 1920) * rect.w), height: Math.round((rs.height || 1080) * rect.h) };
  const ts = new TransformStream({
    transform(frame, ctl) {
      const vr = frame.visibleRect || { x: 0, y: 0, width: frame.codedWidth, height: frame.codedHeight };
      const x = even(vr.width * rect.x), y = even(vr.height * rect.y);
      const w = Math.max(16, Math.min(even(vr.width * rect.w), even(vr.width - x)));
      const hh = Math.max(16, Math.min(even(vr.height * rect.h), even(vr.height - y)));
      let out;
      try { out = new VideoFrame(frame, { visibleRect: { x: vr.x + x, y: vr.y + y, width: w, height: hh }, displayWidth: w, displayHeight: hh }); }
      catch { ctl.enqueue(frame); return; } // 잘라내기 실패 시 원본 그대로
      gen._size = { width: w, height: hh };
      frame.close();
      ctl.enqueue(out);
    },
  });
  proc.readable.pipeThrough(ts, { signal: ac.signal }).pipeTo(gen.writable, { signal: ac.signal }).catch(() => {});
  gen.contentHint = 'detail';
  return { track: gen, stop() { ac.abort(); try { gen.stop(); } catch {} } };
}

// 영역 고르기 창 → {x,y,w,h} | 'full'(전체 화면 그대로) | null(취소)
export function pickRegion(raw, cur) {
  return new Promise(resolve => {
    const dlg = $('#dlg');
    const rs = raw.getSettings?.() || {};
    const v = h('video', { autoplay: true, playsInline: true, muted: true });
    v.muted = true; v.srcObject = new MediaStream([raw]);
    const box = h('div', { class: 'crop-box' }, ...['nw', 'ne', 'sw', 'se'].map(c => h('i', { 'data-c': c })));
    const shade = h('div', { class: 'crop-shade' });
    const stageEl = h('div', { class: 'crop-stage', style: `aspect-ratio:${rs.width || 16}/${rs.height || 9};width:min(100%, calc(68vh * ${(rs.width || 16) / (rs.height || 9)}))` }, v, shade, box);
    const size = h('span', { class: 'muted small' });
    let r = cur ? { ...cur } : null;
    const paint = () => {
      box.hidden = !r; shade.hidden = !r;
      okBtn.disabled = !r;
      if (!r) { size.textContent = '아직 고른 영역이 없어요'; return; }
      Object.assign(box.style, { left: r.x * 100 + '%', top: r.y * 100 + '%', width: r.w * 100 + '%', height: r.h * 100 + '%' });
      shade.style.clipPath = `polygon(0 0,0 100%,${r.x * 100}% 100%,${r.x * 100}% ${r.y * 100}%,${(r.x + r.w) * 100}% ${r.y * 100}%,${(r.x + r.w) * 100}% ${(r.y + r.h) * 100}%,${r.x * 100}% ${(r.y + r.h) * 100}%,${r.x * 100}% 100%,100% 100%,100% 0)`;
      const pw = Math.round((rs.width || 0) * r.w), ph = Math.round((rs.height || 0) * r.h);
      size.textContent = pw ? `고른 영역 ${pw}×${ph}` : '';
    };
    const pos = e => { const b = stageEl.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), Math.min(1, Math.max(0, (e.clientY - b.top) / b.height))]; };
    let drag = null;
    stageEl.addEventListener('pointerdown', e => {
      e.preventDefault();
      stageEl.setPointerCapture(e.pointerId);
      const [px, py] = pos(e), c = e.target.dataset?.c;
      if (c && r) drag = { mode: 'resize', c, start: { ...r } };
      else if (r && e.target === box) drag = { mode: 'move', px, py, start: { ...r } };
      else { drag = { mode: 'new', px, py }; r = { x: px, y: py, w: 0, h: 0 }; }
    });
    stageEl.addEventListener('pointermove', e => {
      if (!drag) return;
      const [px, py] = pos(e), s = drag.start;
      if (drag.mode === 'new') r = { x: Math.min(px, drag.px), y: Math.min(py, drag.py), w: Math.abs(px - drag.px), h: Math.abs(py - drag.py) };
      else if (drag.mode === 'move') r = { ...s, x: Math.min(1 - s.w, Math.max(0, s.x + px - drag.px)), y: Math.min(1 - s.h, Math.max(0, s.y + py - drag.py)) };
      else {
        let x1 = s.x, y1 = s.y, x2 = s.x + s.w, y2 = s.y + s.h;
        if (drag.c.includes('w')) x1 = px; else x2 = px;
        if (drag.c.includes('n')) y1 = py; else y2 = py;
        r = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
      }
      paint();
    });
    const end = () => { if (drag && r && (r.w < 0.04 || r.h < 0.04)) r = drag.start || null; drag = null; paint(); };
    stageEl.addEventListener('pointerup', end);
    stageEl.addEventListener('pointercancel', end);
    const done = val => { dlg.close(); dlg.classList.remove('dlg-wide'); v.srcObject = null; resolve(val); };
    const okBtn = h('button', { class: 'btn primary', onclick: () => done(r) }, '이 영역만 공유');
    dlg.replaceChildren(h('div', { class: 'dlg-body' },
      h('h3', {}, '공유할 영역 고르기'),
      h('p', { class: 'muted small' }, 'Logic 창과 플러그인 창이 모두 들어가게 네모를 그리세요. 레슨생에게는 이 부분만 크고 선명하게 보여요. 모서리를 끌면 크기, 안쪽을 끌면 위치가 바뀌어요.'),
      stageEl,
      h('div', { class: 'dlg-actions' }, size, h('span', { style: 'flex:1' }),
        h('button', { class: 'btn', onclick: () => done(null) }, '취소'),
        h('button', { class: 'btn', onclick: () => done('full') }, '전체 화면 그대로'),
        okBtn)));
    dlg.classList.add('dlg-wide');
    dlg.onclose = () => dlg.classList.remove('dlg-wide');
    dlg.addEventListener('cancel', () => resolve(null), { once: true });
    paint();
    dlg.showModal();
  });
}
