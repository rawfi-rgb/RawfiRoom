// 영상 무대: 참가자 카메라·화면공유 타일, 원격 오디오 재생, 하단 컨트롤
import { app, $, h, icon, on, toast, isTeacher, setSetting, canLead, menu } from './util.js';
import { LOOKS, beautySupported } from './beauty.js';
import { screenLayer } from './pointer.js';
import { media, setMicOn, setCamOn, startScreen, stopScreen, screenSupported, broadcastState, openMic, isMonitor, screenCropOn, chooseScreenRegion, setScreenCrop } from './media.js';
import { cropSupported } from './crop.js';

export function initStage() {
  const S = app.settings;
  const mainEl = $('#stageMain'), strip = $('#stageStrip');
  const remote = new Map(), tiles = new Map(), audios = new Map();
  let pinned = null, preview = null, previewTrack = null, lastItems = [], curMain = null, seenScreens = new Set(), ph = null;
  // 큰 화면에 띄울 대상을 순서대로 바꾸기 (단축키 S)
  const stageEl = $('#stage');
  const VIEWS = [
    { id: 'speaker', label: '큰 화면 + 작은 화면', hint: '한 사람 크게', icon: 'viewSpeaker' },
    { id: 'side', label: '나란히 보기', hint: '레슨생과 같은 크기로', icon: 'viewSide' },
    { id: 'logic', label: 'Logic 화면과 같이 보기', hint: '공유 화면 크게 + 얼굴', icon: 'viewLogic' },
  ];
  const RATIOS = [
    { id: 'fill', label: '꽉 채우기', hint: '가장자리 잘림' },
    { id: 'fit', label: '원본 비율', hint: '잘림 없이' },
    { id: '16:9', label: '16 : 9', hint: '가로 와이드', r: 16 / 9 },
    { id: '4:3', label: '4 : 3', hint: '가로', r: 4 / 3 },
    { id: '1:1', label: '1 : 1', hint: '정사각형', r: 1 },
    { id: '3:4', label: '3 : 4', hint: '세로', r: 3 / 4 },
    { id: '9:16', label: '9 : 16', hint: '세로 (휴대폰)', r: 9 / 16 },
  ];
  const viewNow = () => S.focus ? 'speaker' : (VIEWS.some(v => v.id === S.view) ? S.view : 'speaker');
  function setView(v, quiet) {
    setSetting('view', v); render();
    if (!quiet) toast(`보기: ${VIEWS.find(x => x.id === v).label}`, { timeout: 1500 });
    if (S.focus && !quiet) $('#btnFocus').click();
  }
  function setRatio(r) { setSetting('ratio', r); applyRatio(); }
  function applyRatio() {
    const R = RATIOS.find(x => x.id === S.ratio) || RATIOS[0];
    stageEl.dataset.ratio = R.id;
    stageEl.classList.toggle('fixed-ratio', !!R.r);
    stageEl.style.setProperty('--r', R.r || 16 / 9);
    layoutGrid();
  }
  // 나란히 보기: 화면 크기에 맞춰 칸 수를 고르기 (타일이 가장 크게 보이도록)
  function layoutGrid() {
    if (stageEl.dataset.view !== 'side') return;
    const n = mainEl.children.length || 1, W = mainEl.clientWidth, H = mainEl.clientHeight;
    if (!W || !H) return;
    const R = RATIOS.find(x => x.id === S.ratio);
    const r = R?.r || (S.ratio === 'fit' ? 16 / 9 : 4 / 3);
    let best = 1, bestA = 0;
    for (let c = 1; c <= n; c++) {
      const rows = Math.ceil(n / c), cw = (W - (c - 1) * 8) / c, ch = (H - (rows - 1) * 8) / rows;
      const w = Math.min(cw, ch * r), a = w * (w / r);
      if (a > bestA + 1) { bestA = a; best = c; }
    }
    mainEl.style.setProperty('--cols', best);
    mainEl.style.setProperty('--rows', Math.ceil(n / best));
  }
  new ResizeObserver(() => {
    stageEl.classList.toggle('wide', stageEl.clientWidth > stageEl.clientHeight * 1.15);
    layoutGrid();
  }).observe(stageEl);
  function viewMenu(anchor = $('#btnView')) {
    menu(anchor, [
      { title: '보기 방식 (⇧L)' },
      ...VIEWS.map(v => ({ label: v.label, hint: v.hint, icon: v.icon, checked: viewNow() === v.id, onClick: () => setView(v.id) })),
      { sep: true },
      { title: '영상 비율' },
      { el: (() => {
        const box = h('div', { class: 'ratio-chips' });
        const paint = () => box.replaceChildren(...RATIOS.map(r => h('button', { class: 'chip' + (S.ratio === r.id ? ' active' : ''), title: r.hint,
          onclick: () => { setRatio(r.id); paint(); } }, r.label.replace(/ /g, ''))));
        paint(); return box;
      })() },
      { sep: true }, { title: '내 영상 보정 (상대에게도 보여요)' },
      { el: (() => {
        const box = h('div', { class: 'ratio-chips' });
        if (!beautySupported()) { box.append(h('p', { class: 'menu-note' }, '이 브라우저는 영상 보정을 지원하지 않아요 (Chrome에서 돼요).')); return box; }
        const chip = (label, on, fn, title) => h('button', { class: 'chip' + (on ? ' active' : ''), title, onclick: () => { fn(); paint(); } }, label);
        const paint = () => box.replaceChildren(
          ...LOOKS.map(l => chip(l.label, S.look === l.id, () => setSetting('look', l.id))),
          h('span', { class: 'chip-sep' }),
          chip('자동 밝기', S.autoLight, () => setSetting('autoLight', !S.autoLight), '어두운 방에서 얼굴을 천천히 밝게'),
          ...[[0, '보정 없음'], [0.25, '피부 약하게'], [0.45, '피부 중간']].map(([v, l]) => chip(l, (+S.smooth || 0) === v, () => setSetting('smooth', v), '값이 클수록 기타 줄·손가락도 부드러워져요')));
        paint(); return box;
      })() },
      ...(app.setStageW && !S.focus ? [{ sep: true }, { title: '영상 영역 크기' },
        ...(S.tab === 'score' && app.scoreOpen ? [{ label: '악보를 넓게 (기본)', checked: app.isWide(), onClick: () => app.setScoreSplit(false) }] : []),
        ...[[36, '좁게'], [58, '넓게'], [null, S.tab === 'score' && app.scoreOpen ? '가장 넓게' : '가장 넓게 (기본)']].map(([p, l]) => ({ label: l, checked: !app.isWide() && (app.stageW() || 80) === (p || 80), onClick: () => { app.setStageW(p); app.setScoreSplit(true); } }))] : []),
    ], { align: 'right' });
  }
  app.stage = { cycleView() { const i = VIEWS.findIndex(v => v.id === viewNow()); setView(VIEWS[(i + 1) % VIEWS.length].id); }, viewMenu, setView, setRatio, cycle() { if (!lastItems.length) return; const i = lastItems.findIndex(x => x.key === curMain); pinned = lastItems[(i + 1) % lastItems.length].key; render(); toast(`큰 화면: ${lastItems.find(x => x.key === pinned)?.name}`, { timeout: 1500 }); } };

  on('remote-media', ({ id, media: md }) => {
    if (Object.keys(md).length) remote.set(id, md); else remote.delete(id);
    syncAudio(); render();
  });
  for (const ev of ['local-media', 'peers', 'mstate', 'mode']) on(ev, render);
  app.net.on('eph', m => {
    const d = m.d || {};
    if (d.t === 'mstate') { app.peerState.set(m.from, { mic: d.mic, cam: d.cam }); render(); }
    if (d.t === 'mute-req' && !canLead()) { setMicOn(false); toast('선생님이 마이크를 껐어요. 말할 때 다시 켜세요.'); }
    // 상대가 "내 목소리가 되돌아와요"를 누름 → 내 마이크가 스피커 소리를 다시 보내는 중이므로 에코 제거를 켬
    if (d.t === 'echo-req') {
      const who = app.peers.get(m.from)?.name || '상대';
      if (media.daw) app.guardLoopback?.(true);
      if (S.instrumentMode) app.echo.fixMine(`${who}님에게 자기 목소리가 되돌아가서 에코 제거를 켰어요. 헤드폰을 쓰면 원음 모드로 다시 바꿀 수 있어요.`);
      else if (media.daw) toast(`${who}님에게 에코가 들린대요. Logic 공유 중이에요 — Logic 입력 모니터링으로 내 마이크가 스피커 소리를 다시 담고 있을 수 있어요. 헤드폰을 쓰거나 Logic 공유 입력(BlackHole)에 브라우저 소리가 섞이지 않게 해 주세요.`, { kind: 'warn', timeout: 12000 });
      else toast(`${who}님에게 에코가 들린대요. 이미 에코 제거가 켜져 있어요 — 스피커 볼륨을 줄이거나 헤드폰을 써 주세요.`, { timeout: 9000, kind: 'warn' });
    }
    if (d.t === 'share-req') {
      toast(`${app.peers.get(m.from)?.name || '상대'}님이 화면 공유를 요청했어요`, { timeout: 15000, actions: [{ label: '화면 공유 시작', fn: startScreen }] });
    }
  });
  app.echo = {
    // 내 쪽 에코 제거 켜기 (스피커로 듣는 중일 때)
    async fixMine(msg) {
      setSetting('headphones', false);
      if (S.instrumentMode) { setSetting('instrumentMode', false); await openMic(); }
      toast(msg || '에코 제거를 켰어요. 이제 상대 목소리가 되돌아가지 않아요.', { timeout: 8000 });
    },
    // 상대에게 에코 제거 요청
    report() {
      if (!app.peers.size) return toast('아직 같이 있는 사람이 없어요');
      app.net.eph({ t: 'echo-req' });
      toast('상대에게 에코 제거를 켜 달라고 보냈어요. 상대 기기에서 바로 켜져요.', { timeout: 5000 });
    },
  };
  app.net.on('peer-join', m => broadcastState(m.id));
  app.net.on('welcome', () => broadcastState());

  function syncAudio() {
    const want = new Map();
    for (const [id, md] of remote) for (const kind of ['cam', 'daw', 'screen']) {
      const s = md[kind];
      if (s && s.getAudioTracks().length) want.set(`${id}:${kind}`, { s, kind });
    }
    for (const [k, el] of audios) if (!want.has(k) || el.srcObject !== want.get(k).s) { el.srcObject = null; el.remove(); audios.delete(k); }
    for (const [k, { s, kind }] of want) {
      if (audios.has(k)) continue;
      const el = h('audio', { autoplay: true, class: 'remote-audio', 'data-kind': kind === 'daw' ? 'daw' : 'cam', 'data-src': kind });
      el.srcObject = s;
      el.volume = kind === 'daw' ? S.dawVol : S.voiceVol;
      if (app.sono?.on() && kind !== 'screen') el.muted = true; // SonoBus 모드: 소리는 SonoBus로 (화면 공유 소리는 그대로)
      if (S.outId && el.setSinkId) el.setSinkId(S.outId).catch(() => {});
      document.body.append(el);
      el.play().catch(() => toast('소리를 켜려면 눌러주세요', { timeout: 0, actions: [{ label: '소리 켜기', fn: () => { for (const a of audios.values()) a.play().catch(() => {}); app.ctx?.resume(); } }] }));
      audios.set(k, el);
    }
  }

  function render() {
    const items = [];
    for (const [id, p] of app.peers) {
      const md = remote.get(id) || {}, ps = app.peerState.get(id) || {};
      if (md.screen?.getVideoTracks().length) items.push({ key: id + ':screen', name: `${p.name}의 화면`, stream: md.screen, screen: true });
      items.push({ key: id + ':cam', name: p.name + (p.role === 'teacher' && app.mode === 'lesson' ? ' · 선생님' : ''), stream: md.cam || null,
        video: !!md.cam?.getVideoTracks().length && ps.cam !== false, micOff: ps.mic === false, daw: !!md.daw, remote: true });
    }
    // 이 페이지의 일부(기타 로직 프로)를 보여주는 중이면 내 화면에 이미 보이므로 타일로 또 띄우지 않음 (상대 얼굴이 가려지지 않게)
    if (media.screen && !media.screenEl) items.push({ key: 'me:screen', name: '내 화면 (공유 중)', stream: media.screenView || media.screen, screen: true, local: true });
    if (previewTrack !== media.cam) { previewTrack = media.cam; preview = media.cam ? new MediaStream([media.cam]) : null; }
    items.push({ key: 'me:cam', name: `${app.me?.name || '나'} (나)`, stream: preview, video: !!media.cam && media.camOn, micOff: !media.micOn || !media.mic, mirror: true, local: true, daw: !!media.daw });

    lastItems = items;
    const keep = new Set(items.map(i => i.key));
    for (const [k, t] of tiles) if (!keep.has(k)) { t.v.srcObject = null; t.el.remove(); tiles.delete(k); }
    // 누군가 화면 공유를 새로 시작하면 'Logic 화면과 같이 보기'를 권하기
    const scr = items.filter(i => i.screen && !i.local).map(i => i.key);
    if (scr.some(k => !seenScreens.has(k)) && viewNow() !== 'logic' && !S.focus)
      toast('공유 화면이 들어왔어요', { timeout: 6000, actions: [{ label: '같이 보기로 크게', fn: () => setView('logic') }] });
    seenScreens = new Set(scr);

    const view = viewNow();
    stageEl.dataset.view = view;
    if (view === 'side') {
      // 모두 같은 크기로 나란히 (상대가 먼저, 나는 마지막, 고정한 사람은 맨 앞)
      const ord = [...items].sort((a, b) => (b.key === pinned) - (a.key === pinned));
      curMain = ord[0]?.key;
      mainEl.replaceChildren(...ord.map(i => tileFor(i, false)));
      strip.replaceChildren();
      layoutGrid();
    } else if (view === 'logic' && !items.some(i => i.screen)) {
      // Logic 보기인데 아직 공유 화면이 없으면 → 사람들을 나란히 (공유가 시작되면 자동으로 Logic 크게)
      stageEl.dataset.view = 'side';
      const ord = [...items].sort((a, b) => (b.key === pinned) - (a.key === pinned));
      curMain = ord[0]?.key;
      mainEl.replaceChildren(...ord.map(i => tileFor(i, false)));
      strip.replaceChildren();
      layoutGrid();
    } else if (view === 'logic') {
      const screens = items.filter(i => i.screen);
      const big = screens.find(i => i.key === pinned) || screens.find(i => !i.local) || screens[0];
      curMain = big?.key;
      mainEl.replaceChildren(big ? tileFor(big, true) : placeholder());
      strip.replaceChildren(...items.filter(i => i !== big).map(i => tileFor(i, false)));
    } else {
      const pick = pinned && items.find(i => i.key === pinned)
        || items.find(i => i.screen && !i.local) || items.find(i => i.remote && i.video) || items.find(i => i.remote)
        || items.find(i => i.screen) || items[items.length - 1];
      curMain = pick?.key;
      mainEl.replaceChildren(tileFor(pick, true));
      strip.replaceChildren(...items.filter(i => i !== pick).map(i => tileFor(i, false)));
    }
    app.pointer?.prune(new Set(items.filter(i => i.screen).map(i => i.local ? app.me.id : i.key.split(':')[0])));
    for (const t of tiles.values()) if (t.v.srcObject && t.v.paused) t.v.play().catch(() => {});
    stageEl.classList.toggle('has-strip', strip.children.length > 0);
    renderControls();
  }

  function tileFor(it, isMain) {
    let t = tiles.get(it.key);
    if (!t) {
      const v = h('video', { autoplay: true, playsInline: true, muted: true });
      v.muted = true; v.setAttribute('playsinline', '');
      const el = h('div', { class: 'tile', onclick: () => { pinned = pinned === it.key ? null : it.key; render(); } },
        h('div', { class: 'tile-in' }, v, h('div', { class: 'avatar' }), h('div', { class: 'tile-label' })));
      t = { el, v }; tiles.set(it.key, t);
    }
    if (t.v.srcObject !== it.stream) t.v.srcObject = it.stream || null;
    t.el.classList.toggle('main', isMain);
    t.el.classList.toggle('novideo', !it.screen && !it.video);
    t.el.classList.toggle('mirror', !!it.mirror);
    t.el.classList.toggle('screen', !!it.screen);
    t.el.classList.toggle('pinned', pinned === it.key);
    if (it.screen) screenLayer(t.el, t.v, it.local ? app.me.id : it.key.split(':')[0]); // 공유 화면 위 가리키기·표시하기
    t.el.querySelector('.avatar').textContent = (it.name || '?').trim().charAt(0);
    t.el.querySelector('.tile-label').replaceChildren(...[
      it.micOff ? h('span', { class: 'lbl-ico warn', html: icon('micOff', 14) }) : null,
      h('span', {}, it.name),
      it.daw ? h('span', { class: 'lbl-tag' }, 'DAW') : null].filter(Boolean));
    return t.el;
  }

  // Logic 보기인데 아직 공유 화면이 없을 때
  function placeholder() {
    if (!ph) ph = h('div', { class: 'tile ph' }, h('div', { class: 'tile-in' }));
    const can = screenSupported();
    const daw = $('#btnDaw');
    ph.firstChild.replaceChildren(h('div', { class: 'ph-body' },
      h('span', { class: 'ph-ico', html: icon('viewLogic', 30) }),
      h('b', {}, 'Logic 화면을 여기에 크게 띄워요'),
      h('p', { class: 'muted small' }, can ? '화면 공유에서 Logic Pro 창을 고르면 얼굴은 옆에 작게 보여요.' : '이 기기는 화면 공유가 안 돼요. 상대가 공유하면 여기에 크게 보여요.'),
      h('div', { class: 'row tight' },
        can ? h('button', { class: 'btn sm primary', onclick: e => { e.stopPropagation(); startScreen(); } }, h('span', { html: icon('screen', 15) }), 'Logic 창 공유') : null,
        isTeacher() && app.mode === 'lesson' && app.peers.size ? h('button', { class: 'btn sm', onclick: e => { e.stopPropagation(); btnReq.click(); } }, '레슨생 화면 요청') : null,
        daw && !daw.hidden && !media.daw ? h('button', { class: 'btn sm', onclick: e => { e.stopPropagation(); daw.click(); } }, h('span', { html: icon('wave', 15) }), 'Logic 소리도 같이') : null)));
    return ph;
  }

  // 컨트롤
  const btnMic = $('#btnMic'), btnCam = $('#btnCam'), btnScreen = $('#btnScreen'), btnReq = $('#btnReqScreen'), btnFocus = $('#btnFocus');
  btnMic.onclick = () => setMicOn(!(media.micOn && media.mic));
  btnCam.onclick = () => setCamOn(!(media.camOn && media.cam));
  btnScreen.onclick = () => {
    if (!media.screen) return startScreen();
    menu(btnScreen, [
      { label: '다른 창·화면으로 바꾸기', hint: '끊김 없이', icon: 'screen', onClick: startScreen },
      ...(isMonitor() && cropSupported() ? [{ label: screenCropOn() ? '공유 영역 바꾸기' : '영역 고르기 (일부만 공유)', hint: 'Logic+플러그인', icon: 'crop', onClick: chooseScreenRegion }] : []),
      ...(screenCropOn() ? [{ label: '전체 화면 보이기', icon: 'screen', onClick: () => setScreenCrop(null) }] : []),
      { label: '화면 공유 중지', icon: 'stop', danger: true, onClick: stopScreen },
    ]);
  };
  btnReq.onclick = () => {
    if (!app.peers.size) return toast('아직 들어온 레슨생이 없어요');
    app.net.eph({ t: 'share-req' }); toast('화면 공유를 요청했어요');
  };
  btnFocus.onclick = () => setFocus(!S.focus);
  const btnView = $('#btnView');
  btnView.innerHTML = icon('viewSide', 20);
  btnView.onclick = () => viewMenu(btnView);
  function setFocus(f) {
    setSetting('focus', f);
    $('#room').classList.toggle('focus', f);
    $('#stage').style.cssText = ''; applyRatio(); render();
    btnFocus.innerHTML = icon(f ? 'shrink' : 'expand', 20);
    btnFocus.title = f ? '영상 크게' : '탭 크게 (영상은 작은 창으로)';
  }
  setFocus(S.focus);
  if (!screenSupported()) btnScreen.classList.add('unsupported');
  function renderControls() {
    const micOn = media.micOn && !!media.mic, camOn = media.camOn && !!media.cam;
    btnMic.innerHTML = icon(micOn ? 'mic' : 'micOff', 20); btnMic.classList.toggle('off', !micOn); btnMic.title = micOn ? '마이크 끄기' : '마이크 켜기';
    btnCam.innerHTML = icon(camOn ? 'cam' : 'camOff', 20); btnCam.classList.toggle('off', !camOn); btnCam.title = camOn ? '카메라 끄기' : '카메라 켜기';
    btnScreen.classList.toggle('active', !!media.screen); btnScreen.title = media.screen ? '화면 공유 중지' : '내 화면 공유';
    btnReq.hidden = !(isTeacher() && app.mode === 'lesson');
    btnView.innerHTML = icon(VIEWS.find(v => v.id === viewNow()).icon, 20);
    btnView.title = `보기: ${VIEWS.find(v => v.id === viewNow()).label} · 비율 (⇧L)`;
  }
  // PiP 창 드래그 (포커스 모드, iPad는 자리가 정해져 있어 끌지 않음)
  const stage = $('#stage');
  let drag = null;
  stage.addEventListener('pointerdown', e => {
    if (app.tablet || !$('#room').classList.contains('focus') || e.target.closest('button')) return;
    const r = stage.getBoundingClientRect();
    drag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
  });
  addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return;
    drag.moved = true;
    stage.style.left = Math.max(4, Math.min(innerWidth - stage.offsetWidth - 4, e.clientX - drag.dx)) + 'px';
    stage.style.top = Math.max(4, Math.min(innerHeight - stage.offsetHeight - 4, e.clientY - drag.dy)) + 'px';
    stage.style.right = 'auto'; stage.style.bottom = 'auto';
  });
  addEventListener('pointerup', () => { drag = null; });
  applyRatio();
  render();
}
