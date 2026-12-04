// Logic Pro 실시간 공유 + 동시 청취
// 1) [Logic] 버튼 하나로 DAW 입력(BlackHole 등)을 원음 스테레오로 전송. 켜는 동안 오디오를 10ms 프레임(저지연)으로 자동 전환.
// 2) 동시 청취: 내 귀에 들리는 Logic 소리를 레슨생에게 도착하는 시간만큼 늦춰서, 두 사람이 같은 순간에 듣게 함.
//    - '같이 듣기': 재생·믹스 리뷰용. 둘이 정확히 같은 순간에 들음.
//    - '레슨생 연주에 맞춤': 레슨생이 내 Logic 반주에 맞춰 연주·녹음할 때. 내 귀에서 반주와 레슨생 연주가 박이 맞게 들림.
//    지연은 실제 측정값(왕복 시간·상대 지터 버퍼·상대 출력 지연)으로 2초마다 자동 보정.
// 내가 Logic으로 재녹음하거나 연주할 때: 내 연주를 Logic 입력 모니터링으로 마스터에 섞어 보내면,
//    레슨생은 반주와 내 연주를 '하나의 스트림'으로 받아서 둘 사이 어긋남이 0이에요.
import { app, $, h, icon, on, toast, menu, setSetting, isTeacher } from './util.js';
import { media, openDaw, closeDaw, listDevices } from './media.js';
import { lowLatAudio } from './rtc.js';

export function initDawSync() {
  const S = app.settings, ctx = app.ctx;
  const btn = $('#btnDaw');
  const reports = new Map(); // 받는 쪽이 알려준 수신 지연: peerId -> {jb, out, rtt, ts}
  let stats = new Map();     // peerId -> 내 쪽에서 본 통계
  on('stats', s => stats.set(s.id, s));

  // ── DAW 켜기/끄기 + 저지연 자동 전환 ──
  function setLive(v) {
    const before = lowLatAudio();
    app.dawLive = v;
    if (lowLatAudio() !== before) app.rtc.renegotiate();
  }
  async function start(id = S.dawId || S.dawDev) {
    if (!id) { toast('먼저 Logic 소리가 들어올 입력 장치(BlackHole 등)를 골라주세요', { kind: 'warn' }); openPop(); return; }
    const t = await openDaw(id);
    if (!t) return;
    setSetting('dawId', id); setSetting('dawDev', id);
    setLive(true);
    toast('Logic 실시간 공유를 켰어요 — 원음 스테레오 · 저지연 10ms 프레임');
    guardLoopback(true);
    // 화면 공유가 Mac 소리를 같이 보내고 있으면 끊음 (Logic 소리가 두 번 + 상대 목소리 되돌아감)
    if (media.screen?.getAudioTracks().length) { app.rtc?.setTrack('screen', null, 'audio'); for (const t of media.screen.getAudioTracks()) t.stop(); }
    if (S.headphones !== true) toast('스피커로 듣는 중이면: Logic에서 마이크 입력 모니터링을 켜 두면 레슨생 목소리가 마이크로 다시 들어가 되돌아가요. Logic 공유 중엔 헤드폰을 써 주세요.', { kind: 'warn', timeout: 12000 });
  }
  // ── 에코 방지: 상대 목소리가 BlackHole(=Logic 공유 입력)로 흘러 들어가지 않게 ──
  // Mac 출력이 'BlackHole 포함 다중 출력 기기'면 브라우저에서 나오는 레슨생 목소리도 BlackHole로 들어가서
  // Logic 공유 트랙(에코 제거 없음)에 실려 그대로 되돌아가요 → 상대 소리는 실제 스피커·인터페이스로만 내보냄.
  const LOOP = /blackhole|loopback|soundflower|multi-?output|다중 출력|aggregate|통합|virtual|가상/i;
  async function guardLoopback(announce) {
    if (!('setSinkId' in HTMLMediaElement.prototype)) return;
    try {
      const outs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audiooutput');
      const cur = outs.find(d => d.deviceId === (S.outId || 'default')) || outs[0];
      if (!cur || !LOOP.test(cur.label)) return;
      const real = outs.filter(d => !['default', 'communications'].includes(d.deviceId) && d.label && !LOOP.test(d.label));
      // 오디오 인터페이스(헤드폰·모니터가 연결된 곳)를 먼저, 없으면 내장 스피커
      const safe = real.find(d => !/built-?in|내장|speakers?$|스피커/i.test(d.label)) || real[0];
      if (!safe) {
        if (announce) toast(`소리 출력이 '${cur.label}'이라 레슨생 목소리가 Logic 공유로 되돌아갈 수 있어요. Mac 소리 출력을 스피커·인터페이스로 바꿔 주세요.`, { kind: 'warn', timeout: 12000 });
        return;
      }
      setSetting('outId', safe.deviceId);
      for (const el of document.querySelectorAll('audio.remote-audio')) el.setSinkId?.(safe.deviceId).catch(() => {});
      app.ctx?.setSinkId?.(safe.deviceId).catch(() => {});
      toast(`에코 방지: 소리 출력이 '${cur.label}'(BlackHole 포함)이라 레슨생 목소리가 Logic 공유로 되돌아가고 있었어요. 상대 소리는 '${safe.label}'로만 나오게 바꿨어요.`, { timeout: 12000 });
    } catch {}
  }
  app.guardLoopback = guardLoopback;
  navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (media.daw) guardLoopback(false); });

  function stop() { closeDaw(); setLive(false); setSetting('dawId', ''); toast('Logic 공유를 껐어요'); }
  on('local-media', () => { const live = !!media.daw; if (live !== !!app.dawLive) setLive(live); paint(); syncMonitor(); });

  // ── 받는 쪽: 내가 상대 소리를 얼마나 늦게 듣는지 보내는 사람에게 알려줌 ──
  const outMs = () => ((ctx.outputLatency || ctx.baseLatency || 0.01) * 1000);
  setInterval(() => {
    for (const [id, s] of stats) {
      if (!app.peers.has(id)) { stats.delete(id); continue; }
      app.net.eph({ t: 'lat', jb: s.jb ?? 20, out: outMs(), rtt: s.rtt }, id);
    }
  }, 2000);
  app.net.on('eph', m => { if (m.d?.t === 'lat') reports.set(m.from, { ...m.d, ts: Date.now() }); });
  app.net.on('peer-leave', m => { reports.delete(m.id); stats.delete(m.id); });

  // ── 내 모니터 지연 계산 ──
  const enc = () => (lowLatAudio() ? 10 : 20) + 3;   // Opus 프레임 + 룩어헤드
  const CAPTURE = 10;                                  // 상대 기기 입력 캡처(브라우저) 대략값
  function monitorDelay() {
    let best = null;
    for (const [id, r] of reports) {
      if (Date.now() - r.ts > 8000 || !app.peers.has(id)) continue;
      const mine = stats.get(id) || {};
      const rtt = mine.rtt ?? r.rtt ?? 40;
      const sync = enc() + rtt / 2 + (r.jb ?? 20) + (r.out ?? 10) - outMs();
      const along = enc() + rtt / 2 + (r.jb ?? 20) + (r.out ?? 10) + CAPTURE + enc() + rtt / 2 + (mine.jb ?? 20);
      const d = S.dawMonitor === 'along' ? along : sync;
      best = Math.max(best ?? 0, d);
    }
    return best == null ? null : Math.max(0, best + (S.dawMonAdj || 0));
  }

  // ── 지연된 모니터 (내 헤드폰으로) ──
  let mon = null;
  function syncMonitor() {
    const want = S.dawMonitor && S.dawMonitor !== 'off' && media.daw;
    if (!want) { if (mon) { try { mon.src.disconnect(); mon.gain.disconnect(); } catch {} mon = null; } return; }
    if (!mon || mon.track !== media.daw) {
      if (mon) { try { mon.src.disconnect(); mon.gain.disconnect(); } catch {} }
      const src = ctx.createMediaStreamSource(new MediaStream([media.daw]));
      const delay = ctx.createDelay(3), gain = ctx.createGain();
      gain.gain.value = S.dawMonVol ?? 1;
      src.connect(delay); delay.connect(gain); gain.connect(ctx.destination);
      mon = { src, delay, gain, track: media.daw };
    }
    const d = monitorDelay();
    const sec = Math.min(2.9, (d ?? 80) / 1000);
    mon.delay.delayTime.setTargetAtTime(sec, ctx.currentTime, 0.15);
    mon.ms = d;
  }
  setInterval(() => { syncMonitor(); if (pop?.isConnected) paintPop(); }, 2000);

  // ── UI ──
  function paint() {
    const live = !!media.daw;
    btn.classList.toggle('active', live);
    btn.innerHTML = icon('wave', 20);
    btn.title = live ? 'Logic 실시간 공유 중 (눌러서 설정)' : 'Logic Pro 소리 실시간 공유';
  }
  let pop = null, latLine = null;
  function paintPop() {
    if (!latLine) return;
    const d = monitorDelay(), lat = [...reports.values()][0];
    latLine.textContent = !media.daw ? '공유를 켜면 레슨생 쪽 수신 지연을 측정해요'
      : d == null ? '상대 측정값을 기다리는 중…'
      : `레슨생 귀까지 약 ${Math.round(enc() + (lat?.rtt ?? 40) / 2 + (lat?.jb ?? 20) + (lat?.out ?? 10))}ms · 내 모니터 지연 ${S.dawMonitor === 'off' ? '없음 (Logic 직접)' : Math.round(d) + 'ms'}`;
  }
  async function openPop() {
    const d = await listDevices();
    const sel = h('select', { class: 'select' }, h('option', { value: '' }, '입력 장치 선택…'),
      ...d.mics.map(m => h('option', { value: m.deviceId, selected: m.deviceId === (S.dawId || S.dawDev) }, m.label || '입력 장치')));
    const guess = d.mics.find(m => /blackhole|loopback|soundflower|aggregate|통합/i.test(m.label));
    if (!S.dawId && !S.dawDev && guess) sel.value = guess.deviceId;
    const live = !!media.daw;
    const go = h('button', { class: 'btn ' + (live ? '' : 'primary'), onclick: async () => { if (media.daw) stop(); else await start(sel.value); openPop(); } },
      h('span', { html: icon(live ? 'stop' : 'play', 14) }), live ? '공유 끄기' : 'Logic 공유 시작');
    sel.onchange = () => { if (media.daw && sel.value) start(sel.value); };
    const modes = [['off', 'Logic 직접 (내 귀 지연 0)'], ['sync', '레슨생과 같은 순간에 듣기'], ['along', '레슨생 연주에 맞춰 듣기']];
    const seg = h('div', { class: 'seg vertical' }, ...modes.map(([v, l]) => h('button', { class: 'seg-btn' + ((S.dawMonitor || 'off') === v ? ' active' : ''), onclick: e => {
      setSetting('dawMonitor', v); for (const b of seg.children) b.classList.toggle('active', b === e.currentTarget); syncMonitor(); paintPop();
      if (v !== 'off') toast('Logic 출력은 BlackHole로만 보내고(헤드폰 출력 끄기), 내 헤드폰은 RawfiRoom이 늦춰서 들려줘요', { timeout: 7000 });
    } }, l)));
    const adj = h('input', { type: 'range', min: -60, max: 120, step: 1, value: S.dawMonAdj || 0 });
    const adjOut = h('span', { class: 'muted small' }, `${S.dawMonAdj > 0 ? '+' : ''}${S.dawMonAdj || 0}ms`);
    adj.oninput = () => { setSetting('dawMonAdj', +adj.value); adjOut.textContent = `${+adj.value > 0 ? '+' : ''}${adj.value}ms`; syncMonitor(); };
    latLine = h('p', { class: 'small lat-line' });
    pop = h('div', { class: 'daw-pop' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Logic 소리 입력 (BlackHole·통합 기기)'), sel),
      h('div', { class: 'row end' }, go),
      latLine,
      h('div', { class: 'field-label' }, '내 귀에 들리는 Logic 소리'), seg,
      h('label', { class: 'row tight' }, h('span', { class: 'muted small' }, '미세 보정'), adj, adjOut),
      h('ul', { class: 'tips small' },
        h('li', {}, h('b', {}, '재생·믹스 같이 듣기: '), '"레슨생과 같은 순간에 듣기" → 둘이 같은 순간에 들어요.'),
        h('li', {}, h('b', {}, '내가 연주·재녹음할 때: '), '"Logic 직접"으로 두고 내 기타·보컬을 Logic 입력 모니터링(버퍼 64)으로 마스터에 섞어 보내세요. 레슨생은 반주와 내 연주를 한 덩어리로 받아 둘 사이 어긋남이 0이에요.'),
        h('li', {}, h('b', {}, '레슨생이 반주에 맞춰 칠 때: '), '"레슨생 연주에 맞춰 듣기" → 내 귀에서 반주와 레슨생 연주의 박이 맞아요.')));
    menu(btn, [{ title: 'Logic Pro 실시간 공유' }, { el: pop }], { align: 'left', className: 'menu-wide' });
    paintPop();
  }
  btn.onclick = () => openPop();
  btn.hidden = false;
  paint();
  if (media.daw) { setLive(true); guardLoopback(true); }
}
