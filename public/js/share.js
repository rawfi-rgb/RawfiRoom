// 빠른 공유: 어디서든 파일을 끌어다 놓기·붙여넣기·[공유] 버튼
// - 사진: 올리는 즉시 상대 화면에 바로 뜸 (큰 사진은 가벼운 미리보기부터 먼저 보냄)
// - 음원: 모두의 기기에서 같은 순간에 재생되는 '같이 듣기' 플레이어 (원본 파일을 각자 받아서 재생 → 음질 손실 0)
// - 악보 PDF: 모두 악보 탭에 바로 열림
import { app, $, h, icon, on, emit, toast, fmtBytes, download } from './util.js';
import { uploadFile, addFileRecord, saveUrl, initReshare } from './files.js';
import { clock } from './clock.js';
import { media, closeMic, setMicOn, BT } from './media.js';

const kindOf = (name, type = '') => {
  if (/^image\//.test(type) || /\.(png|jpe?g|gif|webp|heic|heif|bmp)$/i.test(name)) return 'image';
  if (/^audio\//.test(type) || /\.(wav|aiff?|flac|mp3|m4a|caf|ogg|aac)$/i.test(name)) return 'audio';
  if (/^video\//.test(type) || /\.(mp4|mov|webm|m4v)$/i.test(name)) return 'video';
  if (type === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf';
  return 'file';
};

export function initShare() {
  const player = app.doc.getMap('player');
  initReshare();
  app.saveUrl = saveUrl;

  // ── 보내기 ──
  const input = h('input', { type: 'file', multiple: true, hidden: true, accept: 'image/*,audio/*,video/*,application/pdf,.mid,.midi,.wav,.aif,.aiff,.flac,.m4a,.mp3',
    onchange: () => { shareFiles([...input.files]); input.value = ''; } });
  document.body.append(input);
  const btn = $('#btnShare');
  btn.replaceChildren(h('span', { html: icon('share', 16) }), h('span', { class: 'hide-narrow' }, '공유'));
  btn.title = '사진·음원·악보 바로 공유 (끌어다 놓기·붙여넣기도 돼요)';
  btn.onclick = () => input.click();

  // 방 어디에든 끌어다 놓기 (자료함 탭은 자체 업로드)
  const room = $('#room');
  let overlay = null;
  const showDrop = on => {
    if (on && !overlay) { overlay = h('div', { class: 'drop-overlay' }, h('div', {}, h('span', { html: icon('share', 34) }), h('b', {}, '놓으면 바로 공유돼요'), h('span', { class: 'muted small' }, '사진은 상대 화면에 바로 뜨고, 음원은 같이 듣기로 재생돼요'))); room.append(overlay); }
    if (!on && overlay) { overlay.remove(); overlay = null; }
  };
  const inFiles = e => e.target.closest?.('.tab-pane[data-pane="files"]');
  room.addEventListener('dragover', e => { if (inFiles(e) || !e.dataTransfer?.types?.includes('Files')) return; e.preventDefault(); showDrop(true); });
  room.addEventListener('dragleave', e => { if (!e.relatedTarget || !room.contains(e.relatedTarget)) showDrop(false); });
  room.addEventListener('drop', e => {
    showDrop(false);
    if (inFiles(e) || !e.dataTransfer?.files?.length) return;
    e.preventDefault(); shareFiles([...e.dataTransfer.files]);
  });
  // 스크린샷·사진 붙여넣기 (글 쓰는 중이 아닐 때)
  addEventListener('paste', e => {
    if (room.hidden || e.target.closest?.('input, textarea, [contenteditable]')) return;
    const fs = [...(e.clipboardData?.files || [])];
    if (fs.length) { e.preventDefault(); shareFiles(fs.map((f, i) => f.name && f.name !== 'image.png' ? f : new File([f], `붙여넣은 이미지 ${new Date().toLocaleTimeString('ko-KR')}${i ? '-' + i : ''}.png`, { type: f.type }))); }
  });

  async function shareFiles(fs) {
    for (const f of fs) {
      const kind = kindOf(f.name, f.type);
      const t = toast(`'${f.name}' 공유 중…`, { timeout: 0 });
      const msg = t.querySelector('.toast-msg');
      const prog = p => { msg.textContent = `'${f.name}' 공유 중… ${Math.round(p * 100)}%`; };
      try {
        if (kind === 'image') {
          // 큰 사진·HEIC는 가벼운 미리보기를 먼저 보내서 상대가 바로 보게 함
          const pv = await previewJpeg(f).catch(() => null);
          let shown = null;
          if (pv) {
            const info = await uploadFile(pv, prog);
            shown = { url: info.url, name: f.name };
            app.net.eph({ t: 'share', kind: 'image', url: info.url, name: f.name, by: app.me.name });
            msg.textContent = `'${f.name}' 상대에게 보였어요 · 원본 올리는 중…`;
          }
          const orig = await uploadFile(f, prog);
          addFileRecord(orig, pv ? { preview: shown.url } : {});
          if (!pv) app.net.eph({ t: 'share', kind: 'image', url: orig.url, name: f.name, by: app.me.name });
          toast(`사진을 공유했어요: ${f.name}`);
        } else {
          const info = await uploadFile(f, prog);
          addFileRecord(info);
          if (kind === 'audio') { play({ url: info.url, name: f.name, file: f }); toast(`같이 듣기: 모두 불러오면 바로 시작해요 — ${f.name}`); }
          else if (kind === 'pdf') { emit('open-score', info); app.showTab('score'); app.net.eph({ t: 'share', kind: 'pdf', name: f.name, by: app.me.name }); toast(`악보로 열었어요: ${f.name}`); }
          else { app.net.eph({ t: 'share', kind, url: info.url, name: f.name, size: info.size, by: app.me.name }); toast(`공유했어요: ${f.name}`); }
        }
      } catch (e) { toast(`공유 실패: ${f.name} (${e.message})`, { kind: 'warn' }); }
      t.remove();
    }
  }

  // ── 받기 ──
  app.net.on('eph', m => {
    const d = m.d || {};
    if (d.t !== 'share') return;
    if (d.kind === 'image') view({ url: d.url, name: d.name, by: d.by });
    else if (d.kind === 'pdf') { app.showTab('score'); toast(`${d.by}님이 악보를 띄웠어요: ${d.name}`); }
    else if (d.kind === 'video') view({ url: d.url, name: d.name, by: d.by, video: true });
    else toast(`${d.by}님이 파일을 보냈어요: ${d.name}${d.size ? ` (${fmtBytes(d.size)})` : ''}`, { timeout: 0, actions: [{ label: '받기', fn: () => saveUrl(d.url, d.name) }] });
  });

  // ── 사진·영상 보기 창 (화면을 가리지 않는 떠 있는 창) ──
  let viewer = null;
  function view(f, { broadcast = false } = {}) {
    viewer?.remove();
    const media = f.video ? h('video', { src: f.url, controls: true, playsInline: true, autoplay: true }) : h('img', { src: f.url, alt: f.name });
    viewer = h('div', { class: 'viewer' },
      h('div', { class: 'viewer-head' },
        h('b', { class: 'viewer-name', title: f.name }, f.name), f.by ? h('span', { class: 'muted small' }, `· ${f.by}`) : null, h('span', { class: 'spacer' }),
        !f.video ? h('button', { class: 'btn sm', title: '악보 탭에 띄워서 함께 필기', onclick: () => { emit('open-score', { name: f.name.replace(/\.(heic|heif)$/i, '.jpg'), url: f.url }); app.showTab('score'); close(); } }, h('span', { html: icon('pen', 14) }), '필기') : null,
        h('button', { class: 'icon-btn sm', title: '크게 보기', html: icon('expand', 16), onclick: () => viewer.classList.toggle('big') }),
        h('a', { class: 'icon-btn sm', title: '다운로드', href: f.url + '?dl=1', html: icon('download', 16) }),
        h('button', { class: 'icon-btn sm', title: '닫기', html: icon('x', 16), onclick: () => close() })),
      h('div', { class: 'viewer-body', ondblclick: () => viewer.classList.toggle('big') }, media));
    const close = () => { viewer?.remove(); viewer = null; };
    document.body.append(viewer);
    if (broadcast) app.net.eph({ t: 'share', kind: f.video ? 'video' : 'image', url: f.url, name: f.name, by: app.me.name });
  }

  // ── 같이 듣기 플레이어 (Y 'player': url,name,playing,pos,at) ──
  const audio = new Audio(); audio.preload = 'auto'; audio.crossOrigin = 'anonymous';
  // 음원은 브라우저 기본 재생으로 (악기용 저지연 오디오 엔진을 거치면 느린 기기에서 지지직·끊김)
  // 녹화할 때만 소리를 따로 떠서 섞음
  app.playerTap = ctx => {
    try { const s = audio.captureStream?.(); return s?.getAudioTracks().length ? ctx.createMediaStreamSource(s) : null; } catch { return null; }
  };
  // 재생 기준점: 시작할 때 한 번만 시계를 읽어 내 기기 시간으로 고정
  // (계속 시계를 다시 읽으면 네트워크로 잰 시계가 수십 ms씩 흔들려서, 그때마다 속도 조절·건너뛰기 → 끊김)
  let anchor = null;
  function anchorFor(p) {
    const key = `${p.url}|${p.at}|${p.pos}`;
    if (!anchor || anchor.key !== key) anchor = { key, start: clock.toLocalPerf(p.at), pos: p.pos };
    return anchor;
  }
  // 구간 반복(A–B)과 느리게 재생: 모두 같은 기준점에서 같은 공식으로 계산 → 기기마다 같은 위치
  const looping = p => p.b > p.a + 0.2;
  const wrap = (p, t) => (looping(p) && p.pos < p.b && t >= p.b) ? p.a + ((t - p.b) % (p.b - p.a)) : t;
  const target = p => { if (!p.playing) return p.pos; const a = anchorFor(p); return wrap(p, a.pos + Math.max(0, performance.now() - a.start) / 1000 * p.rate); };
  let startTimer = null;
  // 새 음원: 먼저 '정지' 상태로 모두에게 알리고, 모두 다 받으면(최대 8초) 동시에 시작
  const ready = new Map(); // url → Set(peer id)
  let pendingStart = null;
  function play(f, pos = 0) {
    if (f.file && !cache.has(f.url)) cache.set(f.url, URL.createObjectURL(f.file)); // 내 파일은 다시 받지 않음
    clearTimeout(pendingStart?.timer);
    app.doc.transact(() => { player.set('url', f.url); player.set('name', f.name); player.set('pos', pos); player.set('at', clock.now()); player.set('playing', false); player.set('by', app.me.name); player.set('a', 0); player.set('b', 0); player.set('rate', 1); });
    const go = () => { if (pendingStart?.url !== f.url) return; clearTimeout(pendingStart.timer); pendingStart = null; if (P().url === f.url) setState(true, pos); };
    pendingStart = { url: f.url, go, timer: setTimeout(go, 8000) };
    checkReady();
  }
  function checkReady() {
    const ps = pendingStart; if (!ps || loadedUrl !== ps.url) return;
    const got = ready.get(ps.url) || new Set();
    const ids = [...app.peers.keys()];
    timeEl.textContent = ids.length ? `모두 불러오는 중… (${ids.filter(i => got.has(i)).length}/${ids.length})` : '';
    if (ids.every(i => got.has(i))) ps.go();
  }
  app.net.on('eph', m => {
    if (m.d?.t !== 'player-ready') return;
    if (!ready.has(m.d.url)) ready.set(m.d.url, new Set());
    ready.get(m.d.url).add(m.from);
    checkReady();
  });
  const P = () => ({ url: player.get('url'), name: player.get('name'), pos: player.get('pos') || 0, at: player.get('at') || 0, playing: !!player.get('playing'), by: player.get('by'),
    rate: Math.max(0.5, Math.min(1, +player.get('rate') || 1)), a: +player.get('a') || 0, b: +player.get('b') || 0 });
  function setState(playing, pos, extra = {}) { app.doc.transact(() => { for (const [k, v] of Object.entries(extra)) player.set(k, v); player.set('pos', pos); player.set('at', clock.now() + (playing ? 400 : 0)); player.set('playing', playing); }); }
  const nowPos = () => { const p = P(); return p.playing ? target(p) : (audio.ended ? 0 : audio.currentTime || p.pos); };

  const bar = h('div', { class: 'player', hidden: true });
  const nameEl = h('b', { class: 'player-name' });
  const playBtn = h('button', { class: 'round-btn sm', onclick: () => { const p = P(); let pos = nowPos(); if (!p.playing && looping(p) && (pos < p.a || pos >= p.b)) pos = p.a; setState(!p.playing, pos); } });
  const seek = h('input', { type: 'range', min: 0, max: 1, step: 0.001, value: 0, class: 'player-seek' });
  let seeking = false;
  seek.addEventListener('input', () => { seeking = true; timeEl.textContent = fmt(seek.value * (audio.duration || 0)) + ' / ' + fmt(audio.duration); });
  seek.addEventListener('change', () => { seeking = false; const p = P(); setState(p.playing, seek.value * (audio.duration || 0)); });
  const timeEl = h('span', { class: 'muted small player-time' }, '0:00');
  const band = h('i', { class: 'player-loop', hidden: true });
  const seekWrap = h('div', { class: 'player-seekwrap' }, band, seek);
  // ── 연습 도구: 속도 · A–B 구간 반복 ──
  const RATES = [0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 1];
  const rateSel = h('select', { class: 'player-rate', title: '모두 같이 느리게 듣기 (음 높이는 그대로)', onchange: () => setRate(+rateSel.value) },
    ...RATES.map(r => h('option', { value: r }, r === 1 ? '1×' : `${r}×`)));
  function setRate(r) { const p = P(); setState(p.playing, nowPos(), { rate: r }); toast(r === 1 ? '원래 속도로 들어요' : `모두 ${Math.round(r * 100)}% 속도로 들어요 (음 높이 그대로)`, { timeout: 1800 }); }
  const aBtn = h('button', { class: 'btn sm ab-btn', title: '구간 시작점 (A) — 지금 위치', onclick: () => setPoint('a') }, 'A');
  const bBtn = h('button', { class: 'btn sm ab-btn', title: '구간 끝점 (B) — 지금 위치, 찍으면 A~B 반복', onclick: () => setPoint('b') }, 'B');
  const loopBtn = h('button', { class: 'icon-btn sm ab-clear', title: '구간 반복 끄기', html: icon('x', 14), onclick: () => clearLoop() });
  function setPoint(k) {
    const p = P(), t = nowPos();
    let a = k === 'a' ? t : p.a, b = k === 'b' ? t : p.b;
    if (k === 'a' && b && b <= a + 0.2) b = 0; // A를 B 뒤로 옮기면 B는 다시 찍기
    if (k === 'b' && b < a) [a, b] = [b, a];
    if (k === 'b' && b <= a + 0.2) return toast('B는 A보다 조금 뒤에서 찍어 주세요');
    const on = b > a + 0.2;
    // 반복을 켜는 순간: 재생 중이면 A부터 다시 (모두 같이)
    setState(p.playing, on && k === 'b' ? a : t, { a, b });
    if (on) toast(`${fmt(a)} ~ ${fmt(b)} 구간을 모두 같이 반복해요`, { timeout: 2200 });
    else toast(`A = ${fmt(a)} · 이제 끝나는 곳에서 B를 누르세요`, { timeout: 2200 });
  }
  function clearLoop() { const p = P(); setState(p.playing, nowPos(), { a: 0, b: 0 }); }
  const practice = h('div', { class: 'player-practice' }, rateSel, aBtn, bBtn, loopBtn);
  const volIn = h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: 1, class: 'player-vol', title: '내 볼륨', oninput: () => { audio.volume = +volIn.value; } });
  // ── 고음질로 듣기: 마이크를 잠깐 완전히 놓아 줌 ──
  // 블루투스 이어폰·iPhone/iPad는 마이크가 켜져 있는 동안 '통화 음질'(모노·좁은 대역)로 재생해서 음원이 나쁘게 들려요.
  let hq = false;
  const hqBtn = h('button', { class: 'btn sm hq-btn', onclick: () => setHQ(!hq) });
  function paintHQ() {
    hqBtn.classList.toggle('active', hq);
    hqBtn.textContent = hq ? '고음질 듣는 중' : '고음질';
    hqBtn.title = hq ? '마이크를 잠깐 놓고 듣는 중 · 말하려면 눌러서(또는 마이크 버튼) 다시 켜기' : '마이크를 잠깐 놓고 고음질로 듣기 (블루투스 이어폰·iPad·iPhone에서 효과가 커요)';
  }
  async function setHQ(v) {
    if (v === hq) return;
    hq = v;
    if (hq) { closeMic(); toast('고음질로 듣는 중이에요 — 마이크를 잠깐 놓았어요. 말할 땐 마이크 버튼을 누르세요.', { timeout: 6000 }); }
    else if (!media.mic) await setMicOn(true);
    paintHQ();
  }
  on('mic-reopen', () => { if (hq) { hq = false; paintHQ(); } });
  paintHQ();
  // 음질이 나빠지기 쉬운 환경이면 처음 재생할 때 한 번 권하기
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let hqAsked = null;
  async function suggestHQ(url) {
    if (hq || hqAsked === url || !media.mic) return;
    hqAsked = url;
    let bt = BT.test((media.micRaw || media.mic).label || '');
    try { const out = (await navigator.mediaDevices.enumerateDevices()).find(d => d.kind === 'audiooutput' && d.deviceId === (app.settings.outId || 'default')); bt = bt || (BT.test(out?.label || '') && BT.test((media.micRaw || media.mic).label || '')); } catch {}
    if (ios || bt) toast(ios ? 'iPad·iPhone은 마이크가 켜져 있으면 음원이 통화 음질로 들려요.' : '블루투스 이어폰 마이크가 켜져 있어서 음원이 통화 음질로 들려요.', { timeout: 12000, actions: [{ label: '고음질로 듣기', fn: () => setHQ(true) }] });
  }
  const closeBtn = h('button', { class: 'icon-btn sm', title: '모두에게서 닫기', html: icon('x', 16), onclick: () => app.doc.transact(() => { player.set('playing', false); player.delete('url'); }) });
  bar.append(h('span', { class: 'player-ico', html: icon('wave', 18) }), h('div', { class: 'player-main' }, h('div', { class: 'row tight' }, nameEl, h('span', { class: 'badge ok' }, '같이 듣기')), h('div', { class: 'row tight' }, seekWrap, timeEl), practice), playBtn, volIn,
    h('a', { class: 'icon-btn sm', title: '원본 다운로드', html: icon('download', 16), onclick: () => { const p = P(); if (p.url) saveUrl(p.url, p.name); } }), hqBtn, closeBtn);
  ($('.panel') || $('#room')).append(bar); // 오른쪽 탭 패널 아래에 붙여서 영상·컨트롤을 가리지 않게

  // 음원을 먼저 기기에 통째로 받아 두고 재생 (서버에서 흘려받으며 재생하면 끊김 → 위치 맞춤 → 또 끊김이 반복됨)
  const cache = new Map(); // url → objectURL (최근 3개)
  let loading = null, loadedUrl = null;
  async function load(url) {
    if (cache.has(url)) return cache.get(url);
    if (loading?.url === url) return loading.promise;
    const ctrl = new AbortController();
    loading?.ctrl.abort();
    const promise = (async () => {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error(res.status);
      const total = +res.headers.get('content-length') || 0;
      const reader = res.body.getReader(), parts = []; let got = 0, lastPaint = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value); got += value.length;
        if (performance.now() - lastPaint > 150) { lastPaint = performance.now(); timeEl.textContent = total ? `불러오는 중 ${Math.round(got / total * 100)}%` : `불러오는 중 ${(got / 1048576).toFixed(1)}MB`; }
      }
      const obj = URL.createObjectURL(new Blob(parts, { type: res.headers.get('content-type') || 'audio/mpeg' }));
      cache.set(url, obj);
      while (cache.size > 3) { const [k, v] = cache.entries().next().value; if (k === loadedUrl) break; URL.revokeObjectURL(v); cache.delete(k); }
      return obj;
    })();
    loading = { url, ctrl, promise };
    try { return await promise; } finally { if (loading?.promise === promise) loading = null; }
  }

  function sync() {
    const p = P();
    bar.hidden = !p.url;
    if (!p.url) { audio.pause(); if (hq) setHQ(false); return; }
    if (p.playing) suggestHQ(p.url);
    nameEl.textContent = p.name || '';
    if (loadedUrl !== p.url) {
      audio.pause();
      bar.classList.add('loading');
      timeEl.textContent = '불러오는 중…';
      const url = p.url;
      load(url).then(obj => {
        if (P().url !== url) return;
        loadedUrl = url; audio.src = obj; bar.classList.remove('loading');
        audio.addEventListener('loadedmetadata', () => { sync(); app.net.eph({ t: 'player-ready', url }); checkReady(); }, { once: true });
      }).catch(e => {
        if (e?.name === 'AbortError' || P().url !== url) return;
        loadedUrl = url; audio.src = url; bar.classList.remove('loading'); // 실패하면 예전처럼 바로 재생
        audio.addEventListener('loadedmetadata', () => { sync(); app.net.eph({ t: 'player-ready', url }); checkReady(); }, { once: true });
      });
      return;
    }
    paintPractice(p);
    playBtn.innerHTML = icon(p.playing ? 'stop' : 'play', 16);
    playBtn.title = p.playing ? '모두 정지' : '모두 재생';
    clearTimeout(startTimer);
    if (!p.playing) { audio.pause(); try { audio.currentTime = p.pos; } catch {} return; }
    const waitMs = anchorFor(p).start - performance.now();
    if (waitMs > 5) {
      try { audio.currentTime = p.pos; } catch {}
      audio.pause();
      startTimer = setTimeout(() => audio.play().catch(blocked), waitMs);
    } else {
      // 이미 재생 중이고 위치가 거의 맞으면 건드리지 않음 (재접속 등으로 다시 불려도 끊기지 않게)
      const want = target(p);
      if (audio.paused || Math.abs(audio.currentTime - want) > 0.3) { try { audio.currentTime = want; } catch {} }
      if (audio.paused) audio.play().catch(blocked);
    }
  }
  function paintPractice(p) {
    audio.preservesPitch = true;
    if (Math.abs(audio.playbackRate - p.rate) > 0.001) audio.playbackRate = p.rate;
    rateSel.value = String(RATES.reduce((x, y) => Math.abs(y - p.rate) < Math.abs(x - p.rate) ? y : x));
    rateSel.classList.toggle('active', p.rate < 1);
    const on = looping(p), d = audio.duration || 0;
    aBtn.classList.toggle('active', p.a > 0 || on); bBtn.classList.toggle('active', on);
    aBtn.textContent = p.a > 0 || on ? `A ${fmt(p.a)}` : 'A';
    bBtn.textContent = on ? `B ${fmt(p.b)}` : 'B';
    loopBtn.hidden = !(on || p.a > 0);
    bar.classList.toggle('looping', on);
    band.hidden = !(d && (on || p.a > 0));
    if (d) { band.style.left = `${p.a / d * 100}%`; band.style.width = on ? `${(p.b - p.a) / d * 100}%` : '2px'; }
  }
  // 구간 끝(B)에 닿으면 A로 (기기마다 같은 공식이라 따로 맞추지 않아도 같이 돌아감)
  setInterval(() => {
    const p = P();
    if (!p.url || !p.playing || audio.paused || !looping(p) || p.pos >= p.b) return;
    if (audio.currentTime >= p.b - 0.03) { try { audio.currentTime = target(p); } catch {} }
  }, 20);
  function blocked() { toast('같이 듣기 소리를 켜려면 눌러주세요', { timeout: 0, actions: [{ label: '소리 켜기', fn: () => { app.ctx?.resume(); audio.play().catch(() => {}); } }] }); }
  // 기기마다 재생 위치가 벌어지지 않게 계속 맞춤
  // 속도는 건드리지 않음. 시작 때 맞춘 뒤 0.3초 넘게 벌어졌을 때만(20초에 한 번까지) 한 번 다시 맞춤
  let lastJump = performance.now();
  setInterval(() => {
    const p = P();
    if (!p.url || !p.playing || audio.paused || !audio.duration || audio.seeking || audio.readyState < 3) return;
    if (performance.now() - lastJump < 20000) return;
    if (Math.abs(audio.currentTime - target(p)) < 0.3 * p.rate + 0.05) return;
    if (looping(p) && Math.abs(audio.currentTime - p.a) < 0.4) return; // 막 A로 돌아간 순간은 건너뜀
    anchor = null; // 그동안 더 정확해진 시계로 기준점을 다시 잡음
    const want = target(p);
    if (want < audio.duration) { lastJump = performance.now(); audio.currentTime = want; }
  }, 2000);
  audio.addEventListener('timeupdate', () => {
    if (seeking || !audio.duration || bar.classList.contains('loading')) return;
    seek.value = audio.currentTime / audio.duration;
    timeEl.textContent = `${fmt(audio.currentTime)} / ${fmt(audio.duration)}`;
  });
  audio.addEventListener('ended', () => {
    const p = P();
    if (p.playing && looping(p) && p.pos < p.b) { try { audio.currentTime = target(p); } catch {} audio.play().catch(() => {}); return; }
    if (p.playing && p.by === app.me.name) setState(false, 0);
  });
  player.observe(e => {
    sync();
    if (!e.transaction.local && player.get('url') && e.keysChanged.has('url')) toast(`${player.get('by') || '상대'}님이 음원을 틀었어요: ${player.get('name')}`, { timeout: 3500 });
  });
  app.net.on('welcome', () => setTimeout(sync, 300));
  on('clock', () => { /* 시계가 맞춰지면 위치 재계산 */ });
  sync();

  app.share = { files: shareFiles, play, view, kindOf, audio };
}

// 큰 사진은 2400px JPEG 미리보기로 (HEIC·4MB 이상·기타 형식)
async function previewJpeg(f) {
  const light = /\.(jpe?g|png|webp|gif)$/i.test(f.name) && f.size < 2.5 * 1024 * 1024;
  if (light) return null;
  const bmp = await createImageBitmap(f);
  const sc = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.88));
  return new File([blob], f.name.replace(/\.[^.]+$/, '') + ' (미리보기).jpg', { type: 'image/jpeg' });
}
const fmt = s => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
