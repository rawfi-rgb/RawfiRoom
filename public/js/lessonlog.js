// 수업 타임라인: 오늘 수업에서 있었던 일을 시간순으로 기록 (이 기기에만 저장)
// 수업 요약·레슨 비서 전달·수업 기록 폴더에 쓰여요.
import { app, on, $, h, icon, menu, closeMenu, toast, peerName } from './util.js';
import { kv } from './net.js';

const pad = n => String(n).padStart(2, '0');
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const hm = t => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export function initLessonLog() {
  const key = () => `log.${app.roomId}.${today()}`;
  let log = [];
  let saveT = null;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => kv.set(key(), log), 1500); };
  // 입장 직후 기존 기록을 받아오는 동기화는 '오늘 일어난 일'이 아니므로 기록하지 않음
  let live = false;
  app.net.on('welcome', () => { live = false; setTimeout(() => { live = true; }, 2500); });
  const add = (type, text, force) => {
    if (!live && !force) return;
    const last = log[log.length - 1];
    if (last && last.text === text && Date.now() - last.t < 60000) return; // 같은 일 반복 기록 방지
    log.push({ t: Date.now(), type, text }); save();
  };
  kv.get(key()).then(v => { if (Array.isArray(v)) log = [...v, ...log]; add('join', `${app.me?.name || '나'} 입장`, true); });

  const doc = app.doc;
  app.net.on('peer-join', m => { if (!m.rejoin) add('join', `${m.name} 입장`); });
  const names = new Map();
  on('peers', () => { for (const p of app.peers.values()) names.set(p.id, p.name); });
  app.net.on('peer-leave', m => { const n = names.get(m.id); if (n) add('leave', `${n} 퇴장`); });

  doc.getArray('files').observe(e => {
    for (const d of e.changes.added) for (const it of d.content.getContent()) if (it?.name) add('file', `자료 공유: ${it.name} (${it.byName || ''})`);
  });
  const scores = doc.getMap('scores');
  doc.getMap('score').observe(e => {
    if (!e.keysChanged.has('current')) return;
    const s = scores.get(doc.getMap('score').get('current'));
    if (s) add('score', `악보: ${s.name}`);
  });
  const player = doc.getMap('player');
  player.observe(e => {
    if (e.keysChanged.has('url') && player.get('url')) add('listen', `같이 듣기: ${player.get('name')}`);
  });
  const jam = doc.getMap('jam');
  let lastJam = '';
  jam.observe(() => {
    const sig = jam.get('running') ? `메트로놈 ${jam.get('bpm')} BPM ${jam.get('beats') || 4}/4` : '';
    if (sig && sig !== lastJam) add('metro', sig);
    if (!sig && lastJam) add('metro', '메트로놈 정지');
    lastJam = sig;
  });
  doc.getMap('lessons').observe(e => {
    for (const k of e.keysChanged) {
      const l = doc.getMap('lessons').get(k);
      if (l?.status === 'confirmed') add('sched', `다음 레슨 확정: ${new Date(l.start).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' })}${l.memo ? ` — ${l.memo}` : ''}`);
    }
  });
  doc.getMap('notes').observe(e => {
    for (const [k, ch] of e.changes.keys) if (ch.action === 'add') add('note', `가사노트 만듦: ${doc.getMap('notes').get(k)?.get('title') || ''}`);
  });
  doc.getMap('room').observe(() => add('mode', `모드: ${{ lesson: '레슨', jam: '합주', meeting: '미팅' }[doc.getMap('room').get('mode')] || ''}`));
  on('recording-done', ({ name }) => add('rec', `녹화 저장: ${name}`));
  app.net.on('eph', m => {
    if (m.d?.t === 'rec') add('rec', `${app.peers.get(m.from)?.name || '상대'} ${m.d.on ? '녹화 시작' : '녹화 끝'}`);
    if (m.d?.t === 'share' && m.d.kind === 'image') add('file', `사진 공유: ${m.d.name} (${m.d.by})`);
  });

  // ── 이 순간 표시 (⇧B · 상단 ★ 버튼) ──
  // 누르는 순간의 시각(과 녹화 중이면 녹화 시간)을 먼저 잡아 두고, 메모는 골라서/써서 덧붙임. 상대 기록에도 같이 남음.
  const QUICK = ['좋았어요', '다시 연습', '숙제', '질문', '리듬', '음정', '코드 전환'];
  const recTag = r => r ? ` (녹화 ${Math.floor(r.sec / 60)}:${String(Math.floor(r.sec % 60)).padStart(2, '0')})` : '';
  const entries = new Map(); // mark id → { e: log entry, r: 녹화 표시 }
  function upsert(id, who, text) {
    let x = entries.get(id);
    if (!x) {
      const r = app.recorder?.mark?.(text) || null;
      const e = { t: Date.now(), type: 'mark', text: '' };
      log.push(e); x = { e, r }; entries.set(id, x);
    }
    if (x.r) x.r.text = who ? `${who}: ${text}` : text;
    x.e.text = `★ ${who ? who + ': ' : ''}${text}${recTag(x.r)}`;
    save();
  }
  function mark() {
    const id = Math.random().toString(36).slice(2, 9);
    const clock = $('#lessonTimer');
    const at = clock && !clock.hidden ? clock.lastChild.textContent : new Date().toTimeString().slice(0, 5);
    upsert(id, '', '표시');
    app.net.eph({ t: 'mark', id, text: '표시' });
    const set = text => { text = (text || '').trim() || '표시'; upsert(id, '', text); app.net.eph({ t: 'mark', id, text }); closeMenu(); toast(`★ ${at} — ${text}`, { timeout: 1800 }); };
    const input = h('input', { class: 'input', placeholder: '메모 (선택) · Enter', maxlength: 80,
      onkeydown: e => { e.stopPropagation(); if (e.key === 'Enter') set(input.value); if (e.key === 'Escape') { closeMenu(); toast(`★ ${at} 표시했어요`, { timeout: 1500 }); } } });
    const chips = h('div', { class: 'ratio-chips' }, ...QUICK.map(q => h('button', { class: 'chip', onclick: () => set(input.value ? `${q} — ${input.value}` : q) }, q)));
    menu($('#btnMark'), [
      { title: `★ 이 순간 표시 · ${at}${app.recorder?.recording() ? ' · 녹화에도 남아요' : ''}` },
      { el: h('div', { class: 'mark-pop' }, input, chips, h('p', { class: 'menu-note' }, '수업 기록·레슨 비서 문서에 시간과 함께 남아요. 녹화 중이면 나중에 그 지점으로 바로 갈 수 있어요.')) },
    ], { align: 'right' });
    input.focus(); setTimeout(() => { if (input.isConnected && document.activeElement !== input) input.focus(); }, 30);
  }
  app.net.on('eph', m => {
    if (m.d?.t !== 'mark' || !m.d.id) return;
    const first = !entries.has(m.d.id);
    upsert(m.d.id, peerName(m.from) || '상대', m.d.text || '표시');
    if (!first && m.d.text !== '표시') toast(`★ ${peerName(m.from)}님이 표시: ${m.d.text}`, { timeout: 2500 });
  });
  app.mark = mark;
  const btn = $('#btnMark');
  if (btn) { btn.innerHTML = icon('flag', 16) + '<span class="tb-lbl">표시</span>'; btn.title = '이 순간 표시 (⇧B) — 메모가 수업 기록과 녹화 시간에 남아요'; btn.onclick = mark; }

  app.lessonLog = {
    entries: () => log,
    add,
    text: () => log.map(x => `- ${hm(x.t)} ${x.text}`).join('\n'),
    span: () => (log.length ? `${hm(log[0].t)}–${hm(Date.now())}` : ''),
  };
}
