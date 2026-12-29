// 빠른 전환: 단축키 + ⌘K 빠른 이동 창
//   1~9 (또는 ⌥1~9, 글 쓰는 중에도) → 탭 전환 · ⇧S 큰 화면 바꾸기 · ⇧F 영상/탭 크게 · ⇧L 보기 방식 · ⇧M 마이크 · ⇧V 카메라 · ⇧K 메트로놈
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
    { label: '보기 방식 바꾸기 (큰 화면·나란히·Logic 같이)', key: '⇧L', icon: 'viewSide', run: () => app.stage?.cycleView() },
    { label: '나란히 보기 (레슨생과 같이)', icon: 'viewSide', run: () => app.stage?.setView('side') },
    { label: 'Logic 화면과 같이 보기', icon: 'viewLogic', run: () => app.stage?.setView('logic') },
    { label: '영상 비율 바꾸기 (16:9·4:3·1:1·세로…)', icon: 'ratio', run: () => app.stage?.viewMenu() },
    { label: '내 영상 보정 (화사하게·따뜻하게·자동 밝기·피부 보정)', icon: 'cam', run: () => app.stage?.viewMenu() },
    { label: '공유 화면에 가리키기 (모두에게 빨간 점)', key: '⇧P', icon: 'pointer', run: () => app.pointer?.toggle('ptr') },
    { label: '공유 화면에 표시하기 (잠깐 그리기)', key: '⇧D', icon: 'pen', run: () => app.pointer?.toggle('pen') },
    { label: '이 순간 표시 (수업 기록·녹화에 메모)', key: '⇧B', icon: 'note', run: () => app.mark?.() },
    { label: '영상 / 탭 크게 전환', key: '⇧F', icon: 'shrink', run: () => $('#btnFocus').click() },
    { label: media.micOn && media.mic ? '마이크 끄기' : '마이크 켜기', key: '⇧M', icon: 'mic', run: () => setMicOn(!(media.micOn && media.mic)) },
    { label: media.camOn && media.cam ? '카메라 끄기' : '카메라 켜기', key: '⇧V', icon: 'cam', run: () => setCamOn(!(media.camOn && media.cam)) },
    { label: '녹화', icon: 'rec', run: () => $('#btnRec').click() },
    { label: '내 목소리가 메아리처럼 되돌아와요 (상대에게 에코 제거 요청)', icon: 'listen', run: () => app.echo?.report() },
    { label: '상대가 에코가 들린대요 (내 에코 제거 켜기)', icon: 'mic', run: () => app.echo?.fixMine() },
    { label: '수업 기록 저장', icon: 'download', run: () => app.archive?.saveNow() },
    { label: '백업 기록에서 복원', icon: 'undo', run: () => app.archive?.openBackups() },
    ...(app.me?.role === 'teacher' ? [{ label: '레슨 비서에 보내기 (나만)', icon: 'share', run: () => app.archive?.assistantDialog() }, { label: '학생별 레슨 비서 대화방 (나만)', icon: 'users', run: () => app.archive?.linksDialog() }] : []),
    { label: '수업 마치기 (저장 후 나가기)', icon: 'leave', run: () => app.archive?.endFlow() },
    { label: '초대 링크', icon: 'link', run: () => $('#btnInvite').click() },
    { label: '둘러보기 다시 보기', icon: 'bolt', run: () => app.startTour?.() },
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
    const map = { KeyS: () => app.stage?.cycle(), KeyF: () => $('#btnFocus').click(), KeyM: () => setMicOn(!(media.micOn && media.mic)), KeyV: () => setCamOn(!(media.camOn && media.cam)), KeyK: toggleMetro, KeyL: () => app.stage?.cycleView(), KeyP: () => app.pointer?.toggle('ptr'), KeyD: () => app.pointer?.toggle('pen'), KeyB: () => app.mark?.() };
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
    dlg.replaceChildren(h('div', { class: 'dlg-body pal' }, input, list, h('p', { class: 'muted small' }, `↑↓ 이동 · Enter 실행 · Esc 닫기 · 숫자 1~${tabs.length}로 탭 바로 전환`)));
    dlg.showModal();
    paint();
    setTimeout(() => input.focus(), 20);
  }
  app.palette = palette;
}

// ── 단축키 탭 ──
export function initKeysTab(pane, tabs) {
  const k = (...keys) => h('span', { class: 'keys' }, ...keys.flatMap((x, i) => [i ? h('span', { class: 'muted small' }, ' / ') : null, h('kbd', {}, x)]).filter(Boolean));
  const row = (keys, desc) => h('tr', {}, h('td', {}, keys), h('td', {}, desc));
  const sec = (title, ...rows) => h('div', { class: 'card keys-card' }, h('h3', { class: 'card-title' }, title), h('table', { class: 'keys-table' }, ...rows));
  const n = tabs.length;
  pane.append(h('div', { class: 'pane-scroll' },
    h('p', { class: 'muted small' }, '글을 쓰는 중(가사노트·입력창)에는 알파벳·숫자 단축키가 꺼지고, ⌥(Option)+숫자와 ⌘K만 동작해요. 알파벳 단축키는 건반 연주와 겹치지 않게 Shift와 함께 눌러요.'),
    sec('탭·화면 전환',
      row(k(`1 ~ ${n}`), `탭 바로 가기 (${tabs.map((t, i) => `${i + 1} ${t.label}`).join(' · ')})`),
      row(k(`⌥1 ~ ⌥${n}`), '글 쓰는 중에도 탭 전환'),
      row(k('⌘K', 'Ctrl+K'), '빠른 이동 — 이름으로 찾아 무엇이든 바로 실행'),
      row(k('⇧S'), '큰 화면 바꾸기 (사람 ↔ 공유 화면)'),
      row(k('⇧F'), '영상 크게 ↔ 탭 크게'),
      row(k('⇧L'), '보기 방식 바꾸기 (큰 화면 → 나란히 → Logic 화면과 같이) · 비율은 영상 아래 보기 버튼'),
      row(k('⇧P'), '공유 화면에 가리키기 (내 마우스가 모두에게 빨간 점으로)'),
      row(k('⇧D'), '공유 화면에 표시하기 (그린 선은 몇 초 뒤 사라짐)'),
      row(k('Esc'), '창·메뉴 닫기 · 가리키기/표시하기 끄기')),
    sec('수업 진행',
      row(k('⇧K'), '공유 메트로놈 시작/정지 (모두에게)'),
      row(k('⇧M'), '마이크 켜기/끄기'),
      row(k('⇧V'), '카메라 켜기/끄기'),
      row(k('⇧B'), '이 순간 표시 — 메모가 수업 기록과 녹화 시간에 남아요'),
      row(k('⌘V'), '스크린샷·사진 붙여넣기 → 바로 공유'),
      row(h('span', { class: 'muted small' }, '끌어다 놓기'), '파일을 화면 아무 곳에 놓으면 바로 공유 (사진 즉시 표시, 음원 같이 듣기, PDF 악보)')),
    sec('악보',
      row(k('⌘Z'), '필기 되돌리기 (내 필기·지우기·페이지 지우기)'),
      row(k('⇧⌘Z', '⌘Y'), '다시 하기'),
      row(k('Esc'), '악보 전체 화면 닫기'),
      row(k('→', 'PageDown'), '다음 페이지 (블루투스 페이지 터너 사용 가능)'),
      row(k('←', 'PageUp'), '이전 페이지')),
    sec('컴퓨터 키보드로 건반 연주',
      row(k('A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', ';'), '흰 건반 (도 레 미 파 솔 라 시 도 …)'),
      row(k('W', 'E', 'T', 'Y', 'U', 'O', 'P'), '검은 건반'),
      row(k('Z', 'X'), '옥타브 내리기 / 올리기'),
      row(k('Space'), '서스테인 페달 (누르는 동안)')),
  ));
}
