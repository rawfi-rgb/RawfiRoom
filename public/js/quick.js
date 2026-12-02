// 빠른 전환: 단축키 + ⌘K 빠른 이동 창
//   1~7 (또는 ⌥1~7, 글 쓰는 중에도) → 탭 전환 · ⇧S 큰 화면 바꾸기 · ⇧F 영상/탭 크게 · ⇧M 마이크 · ⇧V 카메라 · ⇧K 메트로놈
//   (알파벳 단독 키는 컴퓨터 키보드 건반 연주에 쓰이므로 Shift와 함께)
//   ⌘K / Ctrl+K → 무엇이든 이름으로 찾아 바로 실행
import { app, $, $$, h, icon, toast } from './util.js';
import { media, setMicOn, setCamOn, startScreen } from './media.js';

export function initQuick(tabs) {
  const typing = e => e.target.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
  const actions = () => [
    ...tabs.map((t, i) => ({ label: `${t.label} 탭`, key: String(i + 1), icon: t.icon, run: () => app.showTab(t.id) })),
    { label: app.metro?.state().running ? '메트로놈 정지' : '메트로놈 시작 (모두에게)', key: '⇧K', icon: 'metronome', run: toggleMetro },
    { label: '파일·사진·음원 공유', icon: 'share', run: () => $('#btnShare').click() },
    { label: 'Logic 실시간 공유', icon: 'wave', run: () => $('#btnDaw').click() },
    { label: media.screen ? '공유 화면 바꾸기' : '내 화면 공유', icon: 'screen', run: startScreen },
    { label: '큰 화면 바꾸기 (사람·공유 화면)', key: '⇧S', icon: 'expand', run: () => app.stage?.cycle() },
    { label: '영상 / 탭 크게 전환', key: '⇧F', icon: 'shrink', run: () => $('#btnFocus').click() },
    { label: media.micOn ? '마이크 끄기' : '마이크 켜기', key: '⇧M', icon: 'mic', run: () => setMicOn(!media.micOn) },
    { label: media.camOn && media.cam ? '카메라 끄기' : '카메라 켜기', key: '⇧V', icon: 'cam', run: () => setCamOn(!(media.camOn && media.cam)) },
    { label: '녹화', icon: 'rec', run: () => $('#btnRec').click() },
    { label: '수업 기록 저장', icon: 'download', run: () => $('#btnArchive').click() },
    { label: '초대 링크', icon: 'link', run: () => $('#btnInvite').click() },
    { label: '모드 바꾸기 (레슨·합주·미팅)', icon: 'users', run: () => $('#modeBadge').click() },
  ];
  function toggleMetro() {
    const M = app.metro; if (!M) return;
    if (!M.canControl()) return toast('메트로놈은 선생님이 켜고 꺼요');
    M.state().running ? M.stop() : M.start();
  }

  addEventListener('keydown', e => {
    if ($('#room').hidden || $('#dlg').open) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); palette(); return; }
    // ⌥+숫자: 글 쓰는 중에도 탭 전환
    if (e.altKey && /^Digit[1-9]$/.test(e.code)) {
      const t = tabs[+e.code.slice(5) - 1];
      if (t) { e.preventDefault(); app.showTab(t.id); }
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || typing(e)) return;
    if (!e.shiftKey && /^Digit[1-9]$/.test(e.code)) { const t = tabs[+e.code.slice(5) - 1]; if (t) app.showTab(t.id); return; }
    if (!e.shiftKey) return;
    const map = { KeyS: () => app.stage?.cycle(), KeyF: () => $('#btnFocus').click(), KeyM: () => setMicOn(!media.micOn), KeyV: () => setCamOn(!(media.camOn && media.cam)), KeyK: toggleMetro };
    if (map[e.code]) { e.preventDefault(); e.stopImmediatePropagation(); map[e.code](); }
  });

  // 탭에 단축키 안내
  tabs.forEach((t, i) => { const b = $(`.tab[data-tab="${t.id}"]`); if (b) b.title = `${t.label} (${i + 1} 또는 ⌥${i + 1})`; });

  // 태블릿: 탭 목록을 좌우로 쓸어서 옆 탭으로
  const nav = $('#tabs');
  let sx = null;
  nav.addEventListener('touchstart', e => { sx = e.touches[0].clientX; }, { passive: true });
  nav.addEventListener('touchend', e => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx; sx = null;
    if (Math.abs(dx) < 60) return;
    const i = tabs.findIndex(t => t.id === app.settings.tab);
    const n = tabs[Math.max(0, Math.min(tabs.length - 1, i + (dx < 0 ? 1 : -1)))];
    if (n) app.showTab(n.id);
  });

  // ── ⌘K 빠른 이동 ──
  function palette() {
    const dlg = $('#dlg');
    const input = h('input', { class: 'input lg', placeholder: '무엇이든 찾기… (예: 악보, 메트로놈, 공유)', autocomplete: 'off' });
    const list = h('div', { class: 'pal-list' });
    let items = [], sel = 0;
    const paint = () => {
      const q = input.value.trim().toLowerCase();
      items = actions().filter(a => !q || a.label.toLowerCase().includes(q));
      sel = Math.min(sel, Math.max(0, items.length - 1));
      list.replaceChildren(...items.map((a, i) => h('button', { class: 'pal-item' + (i === sel ? ' active' : ''), onclick: () => run(a) },
        h('span', { class: 'mi-icon', html: icon(a.icon, 18) }), h('span', { class: 'grow' }, a.label), a.key ? h('kbd', {}, a.key) : null)));
    };
    const run = a => { dlg.close(); setTimeout(() => a.run(), 10); };
    input.addEventListener('input', () => { sel = 0; paint(); });
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); paint(); e.preventDefault(); }
      if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); paint(); e.preventDefault(); }
      if (e.key === 'Enter' && items[sel]) { e.preventDefault(); run(items[sel]); }
    });
    dlg.replaceChildren(h('div', { class: 'dlg-body pal' }, input, list, h('p', { class: 'muted small' }, '↑↓ 이동 · Enter 실행 · Esc 닫기 · 숫자 1~7로 탭 바로 전환')));
    dlg.showModal();
    paint();
    setTimeout(() => input.focus(), 20);
  }
  app.palette = palette;
}
