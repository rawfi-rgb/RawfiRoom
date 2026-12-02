// 상단 메트로놈 버튼: 어느 모드·어느 탭에서든 켜면 모두에게 공유돼요.
// 소리는 네트워크로 보내지 않고 시계를 맞춰 각자 기기에서 같은 순간에 울려요 (지연 0).
import { app, $, h, icon, on, menu, toast } from './util.js';

export function initMetro() {
  const btn = $('#btnMetro');
  const jam = app.doc.getMap('jam');
  const M = app.metro;

  const paint = () => {
    const j = M.state();
    btn.classList.toggle('running', j.running);
    btn.replaceChildren(h('span', { html: icon('metronome', 16) }), h('span', { class: 'metro-bpm' }, `${j.bpm}`),
      h('span', { class: 'metro-dots', 'aria-hidden': 'true' }, ...Array.from({ length: Math.min(j.beats, 7) }, (_, i) => h('i', { 'data-i': i }))));
    btn.title = j.running ? `메트로놈 ${j.bpm} BPM · ${j.beats}/4 (모두에게 울리는 중)` : '메트로놈 (켜면 모두에게 함께 울려요)';
  };
  on('beat', ({ idx }) => {
    btn.classList.remove('tick', 'accent'); void btn.offsetWidth;
    btn.classList.add('tick'); if (idx === 0) btn.classList.add('accent');
    for (const d of btn.querySelectorAll('.metro-dots i')) d.classList.toggle('on', +d.dataset.i === idx);
  });

  let prevRunning = !!jam.get('running');
  jam.observe(e => {
    paint();
    const j = M.state();
    if (j.running !== prevRunning && !e.transaction.local) toast(j.running ? `메트로놈이 켜졌어요 · ${j.bpm} BPM` : '메트로놈이 꺼졌어요', { timeout: 2500 });
    prevRunning = j.running;
  });
  paint();

  btn.onclick = () => {
    const j = M.state(), can = M.canControl();
    let bpm = j.bpm, beats = j.beats;
    const bpmOut = h('input', { class: 'input bpm', type: 'number', min: 30, max: 260, value: bpm, disabled: !can,
      onchange: () => { bpm = clampBpm(+bpmOut.value); apply(); } });
    const step = d => h('button', { class: 'btn sm', disabled: !can, onclick: () => { bpm = clampBpm(bpm + d); bpmOut.value = bpm; apply(); } }, d > 0 ? `+${d}` : `${d}`);
    const taps = [];
    const tap = h('button', { class: 'btn sm', disabled: !can, onclick: () => {
      const t = performance.now();
      if (taps.length && t - taps[taps.length - 1] > 2000) taps.length = 0;
      taps.push(t); if (taps.length > 5) taps.shift();
      if (taps.length >= 2) { bpm = clampBpm(Math.round(60000 / ((taps[taps.length - 1] - taps[0]) / (taps.length - 1)))); bpmOut.value = bpm; apply(); }
    } }, '탭');
    const beatSel = h('select', { class: 'select sm', disabled: !can, onchange: () => { beats = +beatSel.value; apply(); } },
      ...[2, 3, 4, 5, 6, 7].map(b => h('option', { value: b, selected: b === beats }, `${b}/4`)));
    const go = h('button', { class: 'btn primary', disabled: !can, onclick: () => { if (M.state().running) M.stop(); else M.start(bpm, beats); paintGo(); } });
    const paintGo = () => go.replaceChildren(h('span', { html: icon(M.state().running ? 'stop' : 'play', 14) }), M.state().running ? '정지' : '모두에게 시작');
    paintGo();
    const vol = h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: app.settings.metroVol, class: 'metro-vol', oninput: () => M.setVol(+vol.value) });
    function apply() { if (M.state().running) M.set(bpm, beats); }

    menu(btn, [
      { title: '공유 메트로놈' },
      { el: h('div', { class: 'metro-pop' },
        h('div', { class: 'row tight' }, step(-5), step(-1), bpmOut, step(1), step(5)),
        h('div', { class: 'row tight' }, tap, beatSel, h('span', { class: 'spacer' }), go),
        h('label', { class: 'row tight' }, h('span', { class: 'muted small' }, '내 볼륨'), vol),
        h('p', { class: 'menu-note' }, can
          ? '켜면 모든 참가자 기기에서 같은 순간에 울려요. 네트워크 지연이 없어요.'
          : '메트로놈 시작·템포는 선생님이 정해요. 볼륨은 내 기기에서만 바뀌어요.')) },
      { sep: true },
      { label: '합주 탭에서 자세히 (마디 싱크·지연 진단)', icon: 'metronome', onClick: () => app.showTab('jam') },
    ], { align: 'right' });
  };
}

const clampBpm = v => Math.max(30, Math.min(260, Math.round(v) || 90));
