// RawfiRoom 진입점: 랜딩(모드 선택) → 입장 전 확인 → 룸
import { app, $, $$, h, icon, toast, store, on, emit, setSetting, copyText, roomLink, menu, isTeacher, canLead, MODE_LABEL, modeKey, promptDialog, claudeLink } from './util.js';
import { initRecorder } from './recorder.js';
import { Net } from './net.js';
import { RTC } from './rtc.js';
import { media, openCam, openMic, openDaw, setMicOn, setCamOn, blocked, refreshMicChain } from './media.js';
import { Synth } from './synth.js';
import { MidiIO } from './midi.js';
import { initClock } from './clock.js';
import { initStage } from './stage.js';
import { initPointer } from './pointer.js';
import { initInstruments } from './instruments.js';
import { initJam } from './jam.js';
import { initSonobus } from './sonobus.js';
import { initScore } from './score.js';
import { initNotes } from './notes.js';
import { initFiles } from './files.js';
import { initSchedule } from './schedule.js';
import { initSettings } from './settings.js';
import { initMetro } from './metro.js';
import { initShare } from './share.js';
import { initArchive } from './archive.js';
import { initDawSync } from './dawsync.js';
import { initGlp } from './glp.js';
import { initLayout } from './layout.js';
import { initQuick, initKeysTab } from './quick.js';
import { initRelay, checkNetwork, showNetHelp } from './relay.js';
import { initLessonLog } from './lessonlog.js';
import { initCourse } from './course.js';
window.__rfBooted = true; // 모든 모듈을 받았음 (index.html의 "불러오지 못했어요" 안내 끄기)
document.getElementById("bootFail")?.remove();

const TABS = [
  { id: 'score', label: '악보', short: '악보', icon: 'score' },
  { id: 'notes', label: '가사노트', short: '가사', icon: 'note' },
  { id: 'inst', label: '악기·MIDI', short: '악기', icon: 'keys' },
  { id: 'glp', label: '기타 로직 프로', short: '기타', icon: 'guitar' }, // 숫자 단축키 = 보이는 순서
  { id: 'jam', label: '합주', short: '합주', icon: 'metronome' },
  { id: 'files', label: '자료함', short: '자료', icon: 'folder' },
  { id: 'sched', label: '일정', short: '일정', icon: 'calendar' },
  { id: 'settings', label: '설정', short: '설정', icon: 'gear' },
  { id: 'keys', label: '단축키', short: '단축키', icon: 'bolt' },
];
const MODE_TEXT = {
  teacher: { title: '선생님 모드로 입장', desc: 'Logic Pro 연결, 레슨생 필기·페이지·저장 권한을 내가 이끌어요.' },
  student: { title: '레슨생 모드로 입장', desc: '선생님이 띄운 악보·가사에 함께 쓰고, 건반으로 연주하고, 다음 레슨 일정을 정해요.' },
  jam: { title: '합주 모드로 입장', desc: '저지연 오디오(10ms 프레임)·악기 원음·영상 최소화가 자동으로 켜지고, 메트로놈과 마디 싱크로 함께 연주해요. 헤드폰·유선 랜 권장.' },
  meeting: { title: '미팅 모드로 입장', desc: '모두 같은 권한으로 화면 공유·가사노트·자료함을 함께 써요. 대화하기 좋게 에코 제거가 켜져요.' },
};

// 처음 화면 방 목록용 (페이지 시작 전에 준비)
const roomInfo = new Map();
const fmtNext = n => new Date(n.start).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' });
const m = location.pathname.match(/^\/r\/([a-z0-9-]+)\/?$/);
if (m) prejoin(m[1]); else landing();

// ── 랜딩 ─────────────────────────────────────
function landing() {
  $('#landing').hidden = false;
  for (const btn of $$('[data-create]')) btn.onclick = async () => {
    const kind = btn.dataset.create;
    btn.disabled = true;
    try {
      const r = await fetch('/api/rooms', { method: 'POST' }).then(r => r.json());
      store.set('lr.host.' + r.room, r.hostKey);
      store.set('lr.mode.' + r.room, kind === 'lesson' ? 'teacher' : kind);
      const mine = store.get('lr.myRooms', []).filter(x => x.room !== r.room);
      mine.unshift({ room: r.room, ts: Date.now(), kind });
      store.set('lr.myRooms', mine.slice(0, 20));
      try { sessionStorage.setItem('lr.fresh', r.room); } catch {} // 입장 전에 뒤로 가면 목록에서 정리
      location.href = '/r/' + r.room;
    } catch { toast('방을 만들지 못했어요. 서버를 확인하세요.', { kind: 'warn' }); btn.disabled = false; }
  };
  $('#joinForm').onsubmit = e => {
    e.preventDefault();
    const v = $('#joinCode').value.trim();
    const code = (v.match(/\/r\/([a-z0-9-]+)/i)?.[1] || v).toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (code) location.href = '/r/' + code; else toast('초대 링크나 코드를 입력하세요');
  };
  renderRoomLists();
  // 목록 방마다 '다음 수업'·'지금 접속 중'을 받아와서 가까운 수업 순으로 정렬
  const rooms = [...store.get('lr.myRooms', []), ...store.get('lr.joined', [])].map(r => r.room);
  Promise.all(rooms.map(id => fetch('/api/rooms/' + id).then(r => r.ok ? r.json() : null).then(j => j && roomInfo.set(id, j)).catch(() => {})))
    .then(() => renderRoomLists());
  // 방금 수업에서 나왔다면: 다시 들어가기 (실수로 나간 경우)
  let left = null; try { left = JSON.parse(sessionStorage.getItem('lr.left') || 'null'); sessionStorage.removeItem('lr.left'); } catch {}
  if (left && Date.now() - left.ts < 120e3) toast('수업에서 나왔어요', { timeout: 10000, actions: [{ label: '다시 들어가기', fn: () => { location.href = `/r/${left.room}#go`; } }] });
}

// 처음 화면의 방 목록: 내가 만든 방 / 최근 들어간 방 — 이름 붙이기·목록에서 빼기
function renderRoomLists() {
  const KL = { lesson: '레슨', jam: '합주', meeting: '미팅' };
  const box = $('#myRooms');
  const section = (key, title, hint) => {
    const soon = r => { const n = roomInfo.get(r.room)?.next; return n ? new Date(n.start).getTime() : Infinity; };
    const list = store.get(key, []).slice().sort((a, b) => soon(a) - soon(b) || b.ts - a.ts);
    if (!list.length) return [];
    return [h('div', { class: 'rooms-head' }, h('span', {}, title), h('span', { class: 'muted small' }, hint)),
      ...list.map(r => h('div', { class: 'room-row' },
        h('a', { class: 'room-link', href: '/r/' + r.room },
          h('span', { class: 'room-ico', html: icon(r.kind === 'jam' ? 'metronome' : r.kind === 'meeting' ? 'users' : 'cam', 16) }),
          h('span', { class: 'room-name' }, h('b', {}, r.label || r.room), r.label ? h('span', { class: 'muted small mono' }, r.room) : null),
          roomInfo.get(r.room)?.online ? h('span', { class: 'live-tag' }, `● 지금 ${roomInfo.get(r.room).online}명`) : null,
          roomInfo.get(r.room)?.next ? h('span', { class: 'next-tag', title: '다음 수업' }, `다음 수업 ${fmtNext(roomInfo.get(r.room).next)}`) : h('span', { class: 'mode-tag' }, KL[r.kind || 'lesson']),
          h('span', { class: 'muted small' }, new Date(r.ts).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' }))),
        h('button', { class: 'icon-btn sm', title: '이름 바꾸기', 'aria-label': '이름 바꾸기', html: icon('edit', 16), onclick: async () => {
          const v = await promptDialog({ title: '방 이름 (나만 보여요)', value: r.label || '', placeholder: '예: 김민수 기타 레슨' });
          if (v === null) return;
          store.set(key, store.get(key, []).map(x => x.room === r.room ? { ...x, label: v } : x)); renderRoomLists();
        } }),
        h('button', { class: 'icon-btn sm', title: '목록에서 빼기', 'aria-label': '목록에서 빼기', html: icon('x', 16), onclick: () => {
          const all = store.get(key, []), idx = all.findIndex(x => x.room === r.room), removed = all[idx];
          store.set(key, all.filter(x => x.room !== r.room)); renderRoomLists();
          toast(`'${r.label || r.room}'을(를) 목록에서 뺐어요 (방과 기록은 그대로)`, { actions: [{ label: '되돌리기', fn: () => { const a = store.get(key, []); a.splice(idx, 0, removed); store.set(key, a); renderRoomLists(); } }] });
        } })))];
  };
  // 지난 수업 이어서 하기 (이름·모드 기억 → 한 번에 입장)
  const last = store.get('lr.last', null);
  const resume = last && Date.now() - last.ts < 45 * 864e5 ? h('a', { class: 'resume-card', href: `/r/${last.room}#go` },
    h('span', { class: 'resume-ico', html: icon('cam', 22) }),
    h('span', { class: 'resume-txt' }, h('b', {}, '지난 수업 이어서 하기'), h('span', { class: 'muted small' }, `${last.label || last.room} · ${MODE_LABEL[last.mode] || ''} · ${store.get('lr.name', '')}`)),
    h('span', { class: 'resume-go', html: icon('chevR', 20) })) : null;
  box.replaceChildren(...[resume].filter(Boolean), ...section('lr.myRooms', '내가 만든 방', '매번 같은 링크로 다시 쓰기'), ...section('lr.joined', '최근 들어간 방', '받은 초대 링크'));
  // 다시 온 사람에겐 자주 쓰는 방이 먼저 보이게: 목록이 있으면 모드 카드 위로
  const cards = $('.mode-cards');
  if (box.children.length && cards && box.nextElementSibling !== cards) cards.before(box);
}

// ── 입장 전 ──────────────────────────────────
async function prejoin(roomId) {
  app.roomId = roomId;
  $('#pjForm').onsubmit = e => e.preventDefault(); // 준비가 끝나기 전 입장 버튼·Enter로 새로고침되지 않게
  // 선생님의 다른 기기용 링크 (#t=키)
  const hk = new URLSearchParams(location.hash.slice(1)).get('t');
  const go = location.hash === '#go'; // '이어서 하기' / '다시 들어가기': 기억한 이름·모드로 바로 입장
  if (hk) store.set('lr.host.' + roomId, hk);
  if (hk || go) history.replaceState(null, '', location.pathname);
  const hostKey = store.get('lr.host.' + roomId, null);
  let info = { mode: 'lesson', online: 0 };
  try { info = await fetch('/api/rooms/' + roomId).then(r => r.json()); } catch {}
  const stored = store.get('lr.mode.' + roomId, null);
  let mode = stored && (stored !== 'teacher' || hostKey) ? stored
    : info.mode !== 'lesson' ? info.mode : hostKey ? 'teacher' : 'student';

  $('#prejoin').hidden = false;
  $('#pjCode').textContent = roomId;
  // 뒤로: 처음 화면으로 (방금 만들고 들어가지 않은 방은 목록에서 정리)
  const back = () => {
    for (const t of [media.cam, media.mic, media.micRaw]) t?.stop();
    let fresh = null; try { fresh = sessionStorage.getItem('lr.fresh'); sessionStorage.removeItem('lr.fresh'); } catch {}
    if (fresh === roomId) store.set('lr.myRooms', store.get('lr.myRooms', []).filter(x => x.room !== roomId));
    if (history.length > 1 && document.referrer.startsWith(location.origin)) history.back(); else location.href = '/';
  };
  $('#pjBack').onclick = back;
  const escBack = e => { if (e.key === 'Escape' && !$('#prejoin').hidden && !$('#dlg').open) back(); };
  addEventListener('keydown', escBack);
  const myEntry = store.get('lr.myRooms', []).find(x => x.room === roomId);
  let asstWas = '';
  if (hostKey) {
    $('#pjCopy').hidden = false;
    $('#pjCopy').textContent = navigator.share && matchMedia('(pointer: coarse)').matches ? '초대 링크 보내기' : '초대 링크 복사';
    $('#pjCopy').onclick = async () => {
      const text = inviteText(roomId, 'lesson', info.next);
      if (navigator.share && matchMedia('(pointer: coarse)').matches) { navigator.share({ title: 'RawfiRoom 초대', text }).catch(() => {}); return; }
      toast((await copyText(text)) ? '초대 메시지를 복사했어요 — 카톡·문자에 붙여넣으세요' : '복사 실패');
    };
    $('#pjLabelWrap').hidden = false;
    $('#pjLabel').value = myEntry?.label || '';
    // 레슨비서 대화방: 이 방에 한 번 연결 (이 기기 설정에만 저장 · 레슨생·서버로 보내지 않음)
    const L = app.settings.assistantLinks || {}, own = Object.keys(L).filter(k => k.startsWith(roomId + '|'));
    asstWas = L[roomId + '|*'] || (own.length === 1 ? L[own[0]] : '');
    $('#pjAsst').value = asstWas;
    if (!asstWas) {
      const rooms = store.get('lr.myRooms', []), seen = new Map();
      for (const [k, url] of Object.entries(L)) {
        const i = k.indexOf('|'), n = k.slice(i + 1), label = n === '*' ? rooms.find(x => x.room === k.slice(0, i))?.label : n;
        if (label && !seen.has(label)) seen.set(label, url);
      }
      $('#pjAsstPick').replaceChildren(...(seen.size ? [h('span', { class: 'muted small' }, '저장해 둔 대화방:'), ...[...seen].slice(0, 8).map(([n, url]) => h('button', { class: 'btn sm', type: 'button', onclick: () => { $('#pjAsst').value = url; } }, n))] : []));
    }
  }
  const seg = $('#pjModeSel');
  seg.querySelector('[data-mode="teacher"]').hidden = !hostKey;
  const paintMode = () => {
    $('#pjAsstWrap').hidden = !(hostKey && mode === 'teacher');
    $('#pjRole').textContent = MODE_TEXT[mode].title;
    $('#pjRoleDesc').textContent = MODE_TEXT[mode].desc + (info.online && info.mode !== 'lesson' && mode !== info.mode && !hostKey ? ` (지금 이 방은 ${MODE_LABEL[info.mode]}로 진행 중이에요)` : '');
    document.body.dataset.role = mode === 'student' ? 'student' : 'teacher';
    document.body.dataset.mode = mode === 'teacher' || mode === 'student' ? 'lesson' : mode;
    for (const b of seg.children) b.classList.toggle('active', b.dataset.mode === mode);
  };
  for (const b of seg.children) b.onclick = () => { mode = b.dataset.mode; store.set('lr.mode.' + roomId, mode); paintMode(); };
  paintMode();

  const phones = $('#pjPhones');
  phones.checked = app.settings.headphones === true;
  phones.onchange = () => {
    store.set('lr.phonesTouched', true);
    setSetting('headphones', phones.checked);
    // 헤드폰 없이 스피커로 들으면 상대 소리가 내 마이크로 되돌아가므로 에코 제거를 켬
    if (mode !== 'jam') { setSetting('instrumentMode', phones.checked); openMic(); }
    $('#pjMsg').textContent = phones.checked ? '헤드폰: 악기 소리를 원음 그대로 보내요. (스피커로 들으면 상대에게 자기 목소리가 되돌아가요)' : '스피커: 상대 목소리가 되돌아가지 않게 에코 제거를 켰어요 (악기 음질은 조금 줄어요).';
  };

  const nameIn = $('#pjName');
  nameIn.value = store.get('lr.name', '');
  const video = $('#pjVideo'), pjMic = $('#pjMic'), pjCam = $('#pjCam');
  const paint = () => {
    pjMic.innerHTML = icon(media.micOn ? 'mic' : 'micOff', 22); pjMic.classList.toggle('off', !media.micOn);
    pjCam.innerHTML = icon(media.camOn ? 'cam' : 'camOff', 22); pjCam.classList.toggle('off', !media.camOn);
    video.srcObject = media.cam && media.camOn ? new MediaStream([media.cam]) : null;
    $('#pjVideoWrap').classList.toggle('novideo', !(media.cam && media.camOn));
  };
  // 장치 테스트: 마이크 소리 막대 · 스피커 테스트음 · 헤드폰 확인
  let tctx = null, meterSrc = null, an = null, raf = 0;
  const meter = $('#pjMeter i');
  const ensureCtx = () => { if (!tctx) { try { tctx = new AudioContext(); } catch {} } if (tctx?.state === 'suspended') tctx.resume(); return tctx; };
  addEventListener('pointerdown', ensureCtx, { once: true, capture: true });
  const wireMeter = () => {
    if (!ensureCtx() || !media.mic) return;
    try { meterSrc?.disconnect(); } catch {}
    meterSrc = tctx.createMediaStreamSource(new MediaStream([media.mic]));
    an = tctx.createAnalyser(); an.fftSize = 1024; meterSrc.connect(an);
    const buf = new Float32Array(an.fftSize);
    cancelAnimationFrame(raf);
    const tick = () => {
      if ($('#prejoin').hidden) { try { meterSrc.disconnect(); tctx.close(); } catch {} return; }
      an.getFloatTimeDomainData(buf); let p = 0; for (const v of buf) p = Math.max(p, Math.abs(v));
      meter.style.width = Math.min(100, Math.round(Math.sqrt(p) * 130)) + '%';
      meter.classList.toggle('hot', p > 0.9);
      raf = requestAnimationFrame(tick);
    };
    tick();
  };
  on('local-media', () => { if (!$('#prejoin').hidden) wireMeter(); });
  $('#pjSpk').onclick = async () => {
    const c = ensureCtx(); if (!c) return;
    if (app.settings.outId && c.setSinkId) await c.setSinkId(app.settings.outId).catch(() => {});
    const t = c.currentTime;
    for (const [f, d] of [[523.25, 0], [659.25, 0.18], [783.99, 0.36]]) {
      const o = c.createOscillator(), g = c.createGain();
      o.frequency.value = f; g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(0.25, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + d + 0.5);
      o.connect(g); g.connect(c.destination); o.start(t + d); o.stop(t + d + 0.55);
    }
    toast('도·미·솔 소리가 들리면 정상이에요');
  };
  async function checkOutput() {
    try {
      const outs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audiooutput');
      const cur = outs.find(d => d.deviceId === (app.settings.outId || 'default')) || outs[0];
      const label = cur?.label || '';
      const out = $('#pjOut');
      if (!label) { out.textContent = ''; return; }
      const bt = /airpods|bluetooth|buds|beats|bose|wh-1000|galaxy|jbl/i.test(label);
      // 오디오 인터페이스는 모니터 스피커에 연결된 경우가 많아서 헤드폰으로 치지 않아요 (에코 원인)
      const phonesNow = bt || /headphone|헤드폰|이어폰|earpods/i.test(label);
      const iface = !phonesNow && /usb|interface|focusrite|scarlett|apollo|audient|motu|steinberg|ur\d|external|외장/i.test(label);
      out.className = 'pj-out ' + (bt ? 'warn' : phonesNow ? 'ok' : 'idle');
      out.textContent = bt ? `🎧 ${label} — 블루투스는 0.2초쯤 늦게 들려요. 합주·연주엔 유선을 권장해요`
        : phonesNow ? `🎧 ${label}`
        : iface ? `🎛 ${label} — 모니터 스피커로 들으면 에코 제거가 켜져 있어야 해요. 헤드폰으로 들을 때만 '헤드폰' 체크`
        : `🔈 ${label} — 스피커라서 에코 제거를 켜요. 헤드폰을 쓰면 '헤드폰'을 체크하세요`;
      if (phonesNow && !store.get('lr.phonesTouched', false)) { phones.checked = true; setSetting('headphones', true); }
    } catch {}
  }
  navigator.mediaDevices?.addEventListener?.('devicechange', checkOutput);
  // 입장 화면 단축키: 1~4 모드, Enter 입장
  const pjKeys = e => {
    if ($('#prejoin').hidden || $('#dlg').open || e.metaKey || e.ctrlKey || e.altKey) return;
    const inField = e.target.closest?.('input, textarea, select');
    if (!inField && /^[1-4]$/.test(e.key)) {
      const opts = [...seg.children].filter(b => !b.hidden);
      opts[+e.key - 1]?.click();
    } else if (!inField && e.key === 'Enter') { e.preventDefault(); $('#pjForm').requestSubmit(); }
  };
  addEventListener('keydown', pjKeys);

  let mediaReady = Promise.resolve();
  // 입장: 카메라 권한·네트워크 점검이 끝나기 전에 눌러도 새로고침되지 않게 처음부터 연결해 둠
  // (예전엔 점검이 끝난 뒤에야 연결돼서, 그 전에 누르면 브라우저 기본 동작으로 페이지가 다시 열렸어요)
  let joining = false;
  $('#pjForm').onsubmit = async e => {
    e.preventDefault();
    if (joining) return;
    const name = nameIn.value.trim();
    if (!name) { nameIn.focus(); return toast('이름을 입력하세요'); }
    if (hostKey && mode === 'teacher') {
      const raw = $('#pjAsst').value.trim(), url = raw && claudeLink(raw);
      if (raw && !url) { $('#pjAsst').focus(); return toast('레슨비서 링크는 https://claude.ai/ 로 시작하는 주소만 넣을 수 있어요', { kind: 'warn' }); }
      if ((url || '') !== asstWas) {
        const L = { ...(app.settings.assistantLinks || {}) };
        for (const k of Object.keys(L)) if (k.startsWith(roomId + '|') && L[k] === asstWas) delete L[k]; // 이 방에 있던 예전 링크가 남아 먼저 쓰이지 않게
        if (url) L[roomId + '|*'] = url;
        setSetting('assistantLinks', L);
      }
    }
    joining = true;
    const sub = $('#pjEnter');
    if (sub) { sub.disabled = true; sub.dataset.label = sub.textContent; sub.textContent = '들어가는 중…'; }
    // 카메라·마이크 준비만 잠깐 기다림 (권한 창에 답하지 않으면 8초 뒤 그냥 입장 — 장치는 입장 후에도 켤 수 있어요)
    await Promise.race([mediaReady, new Promise(r => setTimeout(r, 8000))]).catch(() => {});
    removeEventListener('keydown', escBack);
    removeEventListener('keydown', pjKeys);
    try { sessionStorage.removeItem('lr.fresh'); } catch {}
    // 상대가 들어올 때 다른 화면을 보고 있어도 알림 (입장 버튼을 누른 순간에만 권한 요청 가능)
    try { if (window.Notification?.permission === 'default') Notification.requestPermission(); } catch {}
    const myLabel = hostKey ? ($('#pjLabel').value.trim() || myEntry?.label || '') : (store.get('lr.joined', []).find(x => x.room === roomId)?.label || '');
    store.set('lr.last', { room: roomId, mode, label: myLabel, ts: Date.now() });
    // 이 방에서 쓰던 화면(탭·영상 크기·건반 접힘)을 그대로
    const v = store.get('lr.view.' + roomId, null);
    if (v) for (const k of ['tab', 'focus', 'dockOpen']) if (v[k] !== undefined) setSetting(k, v[k]);
    // 방 이름 저장 / 들어간 방 기록
    if (hostKey) {
      const label = $('#pjLabel').value.trim();
      store.set('lr.myRooms', store.get('lr.myRooms', []).map(x => x.room === roomId ? { ...x, label: label || x.label, ts: Date.now() } : x));
    } else {
      const j = store.get('lr.joined', []).filter(x => x.room !== roomId);
      const prev = store.get('lr.joined', []).find(x => x.room === roomId);
      j.unshift({ room: roomId, ts: Date.now(), kind: info.mode, label: prev?.label || '' });
      store.set('lr.joined', j.slice(0, 12));
    }
    join(roomId, name, mode === 'student' ? null : hostKey, mode === 'teacher' || mode === 'student' ? 'lesson' : mode);
  };

  pjMic.onclick = () => { setMicOn(!media.micOn); paint(); };
  pjCam.onclick = async () => { await setCamOn(!media.camOn); paint(); };
  on('local-media', paint);

  if (!window.isSecureContext) $('#pjMsg').textContent = '⚠️ HTTPS가 아니어서 카메라·마이크를 쓸 수 없어요. HTTPS 주소로 접속하세요.';
  else {
    $('#pjMsg').textContent = '카메라·마이크 권한을 허용해 주세요. 헤드폰 사용을 권장해요.';
    mediaReady = Promise.all([openCam(), openMic()]);
    await mediaReady.catch(() => {});
    wireMeter(); checkOutput();
    if (go && nameIn.value.trim() && !joining) { $('#pjMsg').textContent = '지난번 설정으로 바로 들어가는 중…'; setTimeout(() => $('#pjForm').requestSubmit(), 300); }
    $('#pjMsg').textContent = blocked.camera || blocked.microphone
      ? `${[blocked.camera && '카메라', blocked.microphone && '마이크'].filter(Boolean).join('·')} 권한이 차단돼 있어요. 주소창 왼쪽 자물쇠 → 사이트 설정에서 '허용'으로 바꾼 뒤 새로고침하세요.`
      : media.cam || media.mic ? '헤드폰을 쓰면 하울링 없이 원음 그대로 들려요.' : '장치 없이도 입장할 수 있어요 (필기·가사·건반 사용 가능).';
    // 이 네트워크에서 직접 연결이 되는지 미리 점검
    const net = $('#pjNet');
    net.hidden = false; net.className = 'pj-net checking'; net.textContent = '네트워크 점검 중…';
    app.cfg = await fetch('/api/config').then(r => r.json()).catch(() => ({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }], turn: false }));
    app.netCheck = await checkNetwork(app.cfg.iceServers);
    if (app.netCheck.ok) { net.className = 'pj-net ok'; net.textContent = app.netCheck.srflx ? '✓ 네트워크 정상 — 직접 연결 가능' : '✓ 중계 서버로 연결 가능'; }
    else {
      net.className = 'pj-net bad';
      net.replaceChildren(h('span', {}, '⚠ 이 네트워크는 화상 수업용 실시간 연결을 막고 있어요. 입장은 되지만 비상 연결(음질 낮음)로 진행돼요.'),
        h('button', { type: 'button', class: 'btn sm', onclick: () => showNetHelp({ udpBlocked: true, turn: app.cfg.turn }) }, '해결 방법'));
    }
  }
  paint();
}

// ── 룸 ───────────────────────────────────────
async function join(roomId, name, hostKey, wantMode) {
  store.set('lr.name', name);
  $('#prejoin').hidden = true;
  $('#room').hidden = false;
  document.title = `RawfiRoom · ${roomId}`;

  // 출력 버퍼: 합주 탭에서 고른 크기, 자동이면 합주에선 가능한 가장 작게
  const ob = app.settings.outBuf;
  const hint = ob === 'auto' || ob == null ? (wantMode === 'jam' || app.settings.jamLowLatency ? 0 : 'interactive') : (+ob || 0) / 1000;
  try { app.ctx = new AudioContext({ latencyHint: hint, sampleRate: 48000 }); }
  catch { app.ctx = new AudioContext({ latencyHint: 'interactive' }); }
  app.ctx.resume();
  addEventListener('pointerdown', () => { if (app.ctx.state !== 'running') app.ctx.resume(); }, { capture: true });
  if (app.settings.outId) app.ctx.setSinkId?.(app.settings.outId).catch(() => {});
  app.synth = new Synth(app.ctx);
  refreshMicChain(); // 입력 채널·게인 설정이 있으면 이제 오디오 엔진으로 처리

  if (!app.cfg) app.cfg = await fetch('/api/config').then(r => r.json()).catch(() => ({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }], turn: false }));
  const ice = app.cfg.iceServers;
  if (!app.netCheck) checkNetwork(ice).then(r => { app.netCheck = r; });

  const net = app.net = new Net(roomId, name, hostKey);
  app.doc = net.doc;
  await net.loadCache(); // 이 기기에 보관한 방 기록 먼저 (서버 기록이 사라졌어도 복원)
  app.me = { id: null, name, role: hostKey ? 'teacher' : 'student' };
  net.on('welcome', msg => {
    const wasTeacher = isTeacher();
    app.me = { id: msg.id, name, role: msg.role };
    app.peers = new Map(msg.peers.map(p => [p.id, p]));
    document.body.dataset.role = msg.role;
    if (wasTeacher && msg.role !== 'teacher') toast('선생님 키가 이 방과 맞지 않아 레슨생 모드로 입장했어요', { kind: 'warn' });
    setConn(true); emit('peers'); emit('role');
    // 방 모드 맞추기: 레슨 중(선생님 있음)엔 선생님만 바꿀 수 있음
    const roomMap = app.doc.getMap('room'), cur = roomMap.get('mode') || 'lesson';
    const teacherHere = [...app.peers.values()].some(p => p.role === 'teacher');
    if (wantMode && wantMode !== cur) {
      if (cur !== 'lesson' || isTeacher() || !teacherHere) roomMap.set('mode', wantMode);
      else toast('선생님이 레슨 모드로 진행 중이라 레슨 모드로 들어왔어요');
    }
    wantMode = null;
    applyMode(roomMap.get('mode') || 'lesson');
  });
  // 레슨생: 최근 들어간 방 목록에 선생님 이름을 자동으로 붙임
  on('peers', () => {
    if (isTeacher()) return;
    const t = [...app.peers.values()].find(p => p.role === 'teacher');
    if (!t) return;
    const j = store.get('lr.joined', []);
    const e = j.find(x => x.room === roomId);
    if (e && !e.label) { e.label = `${t.name} 선생님 레슨`; store.set('lr.joined', j); }
  });
  net.on('peer-join', msg => { app.peers.set(msg.id, msg); emit('peers'); if (!msg.rejoin && !app.rtc?.peers.has(msg.id)) toast(`${msg.name}님이 들어왔어요`); });
  net.on('peer-leave', msg => {
    const p = app.peers.get(msg.id);
    app.peers.delete(msg.id); app.peerState.delete(msg.id);
    emit('peers'); emit('peer-left', msg.id);
    if (p) toast(`${p.name}님이 나갔어요`);
  });
  // 서버 연결이 잠깐 끊겨도(재배포·와이파이 전환) 상대와의 음성·영상은 P2P로 계속돼요
  let downToast = null, downTimer = null;
  net.on('disconnected', () => {
    setConn(false);
    clearTimeout(downTimer);
    downTimer = setTimeout(() => { if (!net.ready) downToast = toast('서버에 다시 연결하는 중… 통화는 계속돼요 (필기·가사 동기화는 연결되면 자동으로 합쳐져요)', { timeout: 0 }); }, 4000);
  });
  net.on('welcome', () => { clearTimeout(downTimer); downToast?.remove(); downToast = null; });

  app.rtc = new RTC(net, ice);
  if (media.cam) app.rtc.setTrack('cam', media.cam, 'video');
  if (media.mic) app.rtc.setTrack('cam', media.mic, 'audio');
  if (app.settings.dawId) openDaw(app.settings.dawId);
  app.midi = new MidiIO();

  setupTablet();
  buildTabs();
  initLayout();
  initClock();
  initRecorder();
  initPointer();
  initSonobus();
  initStage();
  initInstruments(pane('inst'));
  initJam(pane('jam'));
  initScore(pane('score'));
  initNotes(pane('notes'));
  initFiles(pane('files'));
  initSchedule(pane('sched'));
  initSettings(pane('settings'));
  initGlp(pane('glp'));
  initTopbar();
  initMetro();
  initShare();
  initLessonLog();
  initCourse();
  initArchive();
  initDawSync();
  initQuick(TABS);
  initKeysTab(pane('keys'), TABS);
  initRelay(app.cfg);
  initGutter();
  keepAwake();
  rememberView(roomId);
  joinAlerts();
  setTimeout(() => startTour(), 2500);
  showTab(TABS.some(t => t.id === app.settings.tab) ? app.settings.tab : 'score');

  if (app.midi.supported) app.midi.init().then(() => emit('midi-devices'));
  app.doc.getMap('room').observe(() => applyMode(app.doc.getMap('room').get('mode') || 'lesson'));
  net.connect();

  const dock = $('#dock');
  new ResizeObserver(() => document.documentElement.style.setProperty('--dock-h', dock.offsetHeight + 'px')).observe(dock);
}

const pane = id => $(`.tab-pane[data-pane="${id}"]`);

function buildTabs() {
  const nav = $('#tabs'), body = $('#tabBody');
  for (const t of TABS) {
    const btn = h('button', { class: 'tab', role: 'tab', 'data-tab': t.id, 'aria-label': t.label, onclick: () => showTab(t.id) },
      h('span', { html: icon(t.icon, 22) }), h('span', { class: 'tab-label' }, t.short || t.label), h('i', { class: 'dot' }));
    nav.append(btn);
    body.append(h('div', { class: 'tab-pane', 'data-pane': t.id, role: 'tabpanel' }));
  }
  nav.append(h('span', { class: 'rail-spacer' }),
    h('button', { class: 'rail-cmd', title: '빠른 이동 (⌘K)', 'aria-label': '빠른 이동', onclick: () => app.palette?.() }, '⌘K'));
  on('tab-dot', id => { if (app.settings.tab !== id) $(`.tab[data-tab="${id}"]`)?.classList.add('has-dot'); });
}
function showTab(id) {
  setSetting('tab', id);
  for (const b of $$('.tab')) { const a = b.dataset.tab === id; b.classList.toggle('active', a); b.setAttribute('aria-selected', a); if (a) b.classList.remove('has-dot'); }
  for (const p of $$('.tab-pane')) p.classList.toggle('active', p.dataset.pane === id);
  emit('tab', id);
}
app.showTab = showTab;
window.__rawfi = app; // 디버깅용

// 연결 상태 칩: 서버 연결 + 상대와의 직접 연결 지연(ms) / 비상 연결
let serverOk = false, lastRtt = null;
function setConn(ok) { serverOk = ok; paintNet(); }
function paintNet() {
  const d = $('#connDot');
  const relay = app.relay?.active();
  const peers = app.peers?.size;
  let cls = 'ok', txt = '연결됨';
  if (!serverOk) { cls = 'down'; txt = '다시 연결 중…'; }
  else if (relay) { cls = 'warn'; txt = '비상 연결 · 음질 낮음'; }
  else if (peers && lastRtt != null) { txt = `직접 연결 · ${Math.round(lastRtt / 2)}ms`; cls = lastRtt / 2 > 45 ? 'warn' : 'ok'; }
  else if (peers) { cls = 'wait'; txt = '상대와 연결 중'; }
  else { cls = 'idle'; txt = '대기 중'; }
  d.className = 'net-chip ' + cls;
  d.textContent = txt;
  d.title = relay ? '직접 연결이 막혀 서버를 거치는 중' : '내 기기 → 상대까지 오디오 편도 지연(대략)';
}
on('stats', s => { if (s.rtt != null) lastRtt = s.rtt; paintNet(); });
setInterval(() => { if (app.net) paintNet(); }, 3000);

// ── 모드 적용 ────────────────────────────────
let appliedMode = null;
function applyMode(mode) {
  app.mode = mode;
  document.body.dataset.mode = mode;
  emit('mode', mode); emit('role');
  if (appliedMode === mode) return;
  const first = appliedMode === null;
  appliedMode = mode;
  const S = app.settings;
  const renego = v => { if (S.jamLowLatency !== v) { setSetting('jamLowLatency', v); app.rtc.renegotiate(); } };
  if (mode === 'jam') {
    renego(true);
    if (!S.instrumentMode) { setSetting('instrumentMode', true); openMic(); }
    showTab('jam');
    $('#dock').classList.remove('closed'); app.paintDock?.();
    toast(S.headphones !== true ? '합주 모드는 헤드폰이 꼭 필요해요 — 스피커면 상대에게 소리가 되돌아가요. 헤드폰을 연결하세요.' : '합주 모드: 저지연 오디오·악기 원음·영상 최소화를 켰어요. 헤드폰과 유선 랜을 쓰세요.', { timeout: 7000, kind: S.headphones !== true ? 'warn' : '' });
  } else if (mode === 'meeting') {
    renego(false);
    if (S.instrumentMode) { setSetting('instrumentMode', false); openMic(); }
    showTab('notes');
    toast('미팅 모드: 모두 같은 권한이에요. 대화용으로 에코 제거를 켰어요 (악기 소리를 보낼 땐 설정에서 원음 모드).', { timeout: 6000 });
  } else {
    renego(false);
    const raw = S.headphones === true; // 헤드폰을 확인했을 때만 원음, 아니면 에코 제거
    if (S.instrumentMode !== raw) { setSetting('instrumentMode', raw); openMic(); }
    if (!first) { showTab('score'); toast('레슨 모드로 바뀌었어요'); }
  }
}

function modeMenu(anchor) {
  const roomMap = app.doc.getMap('room');
  const teacherHere = isTeacher() || [...app.peers.values()].some(p => p.role === 'teacher');
  const can = app.mode !== 'lesson' || isTeacher() || !teacherHere;
  const set = m => () => roomMap.set('mode', m);
  menu(anchor, [
    { title: `지금: ${MODE_LABEL[modeKey()]}` },
    { label: '레슨 모드 (선생님·레슨생)', icon: 'crown', checked: app.mode === 'lesson', disabled: !can, onClick: set('lesson') },
    { label: '합주 모드', hint: '최저 지연', icon: 'metronome', checked: app.mode === 'jam', disabled: !can, onClick: set('jam') },
    { label: '미팅 모드', hint: '함께 작업', icon: 'users', checked: app.mode === 'meeting', disabled: !can, onClick: set('meeting') },
    !can ? { el: h('p', { class: 'menu-note' }, '레슨 중에는 선생님만 모드를 바꿀 수 있어요.') } : null,
    { sep: true },
    { el: h('p', { class: 'menu-note' }, '모드는 방 전체에 함께 적용돼요. 선생님↔레슨생 화면 전환은 나갔다가 입장 화면에서 고르세요.') },
  ], { align: 'left' });
}

function initTopbar() {
  const people = $('#people');
  const render = () => {
    const teacher = isTeacher();
    $('#modeBadge').textContent = MODE_LABEL[modeKey()];
    $('#modeBadge').dataset.m = modeKey();
    const list = [{ ...app.me, me: true }, ...app.peers.values()];
    people.replaceChildren(...list.map(p => h('span', { class: 'person ' + (p.role || ''), title: `${p.name}${p.role === 'teacher' ? ' (선생님)' : ' (레슨생)'}` },
      h('span', { class: 'p-avatar' }, (p.name || '?').charAt(0)), h('span', { class: 'p-name' }, p.me ? '나' : p.name))));
    $('#waiting').hidden = app.peers.size > 0;
    $('#waitingText').textContent = app.mode !== 'lesson' ? '함께할 사람을 기다리는 중…' : teacher ? '레슨생을 기다리는 중…' : '선생님을 기다리는 중…';
    $('#waitingInvite').hidden = !canLead();
  };
  on('peers', render); on('role', render); render();
  $('#modeBadge').onclick = e => modeMenu(e.currentTarget.offsetWidth ? e.currentTarget : $('.sess')); // 좁은 화면에선 표시가 숨어 있어 이름 아래에 엶
  // 좁은 화면(아이패드 세로 등): 모드·주차 표시는 감추고, 이름을 누르면 나오게 → '수업 마치기'가 늘 보임
  const sess = $('.sess'), narrow = matchMedia('(max-width: 1100px)');
  const paintSessBtn = () => { for (const [k, v] of [['role', 'button'], ['tabindex', '0'], ['aria-label', '수업 정보와 모드']]) narrow.matches ? sess.setAttribute(k, v) : sess.removeAttribute(k); };
  narrow.addEventListener?.('change', paintSessBtn); paintSessBtn();
  const sessMenu = () => {
    if (!narrow.matches) return;
    const ci = app.course?.info() || {};
    menu(sess, [
      { title: $('#sessSub').textContent },
      app.mode === 'lesson' && ci.week ? { label: `이번 수업: ${ci.week}주차 / 4`, hint: isTeacher() ? '바꾸기' : '', icon: 'calendar', disabled: !isTeacher(), onClick: () => app.course?.pick() } : null,
      { label: `지금: ${MODE_LABEL[modeKey()]}`, hint: '모드 바꾸기', icon: 'users', onClick: () => setTimeout(() => modeMenu(sess), 0) },
    ]);
  };
  sess.onclick = sessMenu;
  sess.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sessMenu(); } };
  // 왼쪽 위 로고: 수업 중에 잘못 눌러도 바로 나가지 않게 '수업을 마칠까요?'를 먼저 물음 (iPad Safari는 나가기 확인 창을 지원하지 않음)
  $('.rail-logo').onclick = e => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); app.archive ? app.archive.endFlow() : app.leave(); };
  $('#connDot').onclick = () => { if (app.relay?.active()) showNetHelp({ udpBlocked: app.netCheck?.udpBlocked !== false, turn: app.cfg?.turn }); };

  // 세션 정보: 누구와 · 몇 주차 · 날짜 / 수업 진행 시간
  const paintSess = () => {
    const peers = [...app.peers.values()];
    const other = isTeacher() ? peers.find(p => p.role !== 'teacher') : peers.find(p => p.role === 'teacher') || peers[0];
    const ci = app.course?.info() || {};
    let name;
    if (app.mode === 'lesson') name = isTeacher() ? (other?.name || ci.student || '레슨생 기다리는 중') : (other?.name ? `${other.name} 선생님` : '선생님 기다리는 중');
    else name = app.mode === 'jam' ? `합주 · ${peers.length + 1}명` : `미팅 · ${peers.length + 1}명`;
    $('#sessName').textContent = name;
    const wk = $('#weekChip');
    wk.hidden = !(app.mode === 'lesson' && ci.week);
    wk.textContent = ci.week ? `${ci.week}주차 / 4` : '';
    wk.title = isTeacher() ? '눌러서 주차 바꾸기' : '이번 수업 주차';
    wk.onclick = isTeacher() ? () => app.course?.pick() : null;
    const d = new Date();
    $('#sessSub').textContent = `${d.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' })} · ${app.roomId}`;
  };
  on('peers', paintSess); on('mode', paintSess); on('role', paintSess);
  app.doc.getMap('course').observe(paintSess);
  paintSess();
  let started = null;
  const timer = $('#lessonTimer');
  setInterval(() => {
    if (!started && app.peers.size) started = Date.now();
    timer.hidden = !started;
    if (!started) return;
    const s = Math.floor((Date.now() - started) / 1000), hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = s % 60;
    timer.lastChild.textContent = `${hh ? hh + ':' : ''}${String(mm).padStart(hh ? 2 : 1, '0')}:${String(ss).padStart(2, '0')}`;
  }, 1000);

  const tools = $('#btnTeacherTools');
  tools.replaceChildren(h('span', { html: icon('crown', 16) }), h('span', { class: 'tb-lbl' }, '도구'));
  tools.title = '선생님 도구'; tools.setAttribute('aria-label', '선생님 도구');
  tools.onclick = () => teacherMenu(tools);
  const hand = $('#btnHand');
  hand.replaceChildren(h('span', { html: icon('handUp', 16) }), h('span', { class: 'tb-lbl' }, '손들기'));
  hand.onclick = () => { app.net.eph({ t: 'hand' }); toast('선생님에게 질문 신호를 보냈어요'); };
  app.net.on('eph', msg => {
    if (msg.d?.t === 'hand' && isTeacher()) {
      chime();
      toast(`🙋 ${app.peers.get(msg.from)?.name || '레슨생'}님이 질문이 있어요`, { timeout: 12000 });
    }
  });

  const inv = $('#btnInvite');
  inv.classList.add('teacher-only');
  inv.replaceChildren(h('span', { html: icon('link', 16) }), h('span', { class: 'tb-lbl' }, '초대'));
  inv.title = '초대 링크 보내기';
  inv.onclick = openInvite;
  $('#waitingInvite').onclick = openInvite;
  app.leave = () => {
    leaving = true;
    try { sessionStorage.setItem('lr.left', JSON.stringify({ room: app.roomId, ts: Date.now() })); } catch {}
    app.net.close();
    for (const t of [media.cam, media.mic, media.micRaw, media.daw, ...(media.screen?.getTracks() || [])]) t?.stop();
    location.href = '/';
  };
  // 나가기 = 수업 마치기: "기록을 저장할까요?" 안내 후 나감
  $('#btnLeave').onclick = () => (app.archive ? app.archive.endFlow() : app.leave());
}

// iPad 등 터치 태블릿: 큰 터치 영역, 처음엔 '탭 크게'(악보 넓게 + 떠 있는 영상) 모드
function setupTablet() {
  const ipadOS = navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent); // iPad는 맥처럼 보고함
  const tablet = ipadOS || /iPad|Android(?!.*Mobile)/.test(navigator.userAgent) || matchMedia('(pointer: coarse) and (min-width: 701px)').matches;
  document.body.classList.toggle('tablet', tablet);
  app.tablet = tablet;
  if (!tablet) return;
  if (!store.get('lr.tabletInit', false)) { setSetting('focus', true); store.set('lr.tabletInit', true); }
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (!standalone && !store.get('lr.a2hsTip', false)) {
    store.set('lr.a2hsTip', true);
    setTimeout(() => toast('iPad 팁: Safari 공유 버튼 → "홈 화면에 추가"를 하면 주소창 없이 앱처럼 전체 화면으로 써요', { timeout: 12000 }), 4000);
  }
}

// 수업 중 화면 꺼짐 방지(iPad·노트북) + 실수로 창을 닫을 때 확인
let leaving = false;
function keepAwake() {
  let lock = null;
  const req = async () => { try { if (document.visibilityState === 'visible' && !lock) { lock = await navigator.wakeLock?.request('screen'); lock?.addEventListener('release', () => { lock = null; }); } } catch {} };
  req();
  document.addEventListener('visibilitychange', req);
  // 캘린더 구독 같은 외부 앱 열기는 페이지를 떠나는 게 아니므로 묻지 않음 (app.noLeaveAsk 잠깐 켬)
  addEventListener('beforeunload', e => { if (!leaving && !app.noLeaveAsk && app.peers.size) { e.preventDefault(); e.returnValue = ''; } });
}

function chime() {
  const c = app.ctx, t = c.currentTime;
  for (const [f, d] of [[880, 0], [1320, 0.12]]) {
    const o = c.createOscillator(), g = c.createGain();
    o.frequency.value = f; g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(0.15, t + d + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + d + 0.4);
    o.connect(g); g.connect(c.destination); o.start(t + d); o.stop(t + d + 0.5);
  }
}

// 선생님 도구: 레슨 진행 권한을 한 곳에 모음
function teacherMenu(anchor) {
  const perm = app.doc.getMap('perm'), notes = app.doc.getMap('notes');
  const hasStudent = [...app.peers.values()].some(p => p.role !== 'teacher');
  const allAllowed = notes.size && [...notes.values()].every(n => n.get('allowSave'));
  menu(anchor, [
    { title: '레슨 진행' },
    { label: '레슨생 화면 공유 요청', icon: 'screenReq', disabled: !hasStudent, onClick: () => { app.net.eph({ t: 'share-req' }); toast('화면 공유를 요청했어요'); } },
    { label: '레슨생 마이크 끄기', icon: 'micOff', disabled: !hasStudent, onClick: () => { app.net.eph({ t: 'mute-req' }); toast('레슨생 마이크를 껐어요'); } },
    { sep: true },
    { title: '악보' },
    { label: '레슨생 페이지 고정 (내 페이지를 따라옴)', icon: 'lock', checked: !!perm.get('lockPages'), onClick: () => perm.set('lockPages', !perm.get('lockPages')) },
    { label: '레슨생 필기 허용', icon: 'pen', checked: perm.get('studentInk') !== false, onClick: () => perm.set('studentInk', perm.get('studentInk') === false) },
    { sep: true },
    { title: '가사노트' },
    { label: allAllowed ? '모든 노트 저장 잠금' : '모든 노트 레슨생 저장 허용', icon: allAllowed ? 'lock' : 'unlock', disabled: !notes.size,
      onClick: () => app.doc.transact(() => { for (const n of notes.values()) n.set('allowSave', !allAllowed); }) },
    { sep: true },
    { label: '내 다른 기기(iPad)에서 선생님으로 입장', icon: 'link', hint: '링크 복사', onClick: async () => {
      const key = store.get('lr.host.' + app.roomId);
      const ok = await copyText(`${roomLink()}#t=${key}`);
      toast(ok ? '선생님 전용 링크를 복사했어요. 내 기기에서만 여세요 (레슨생에게 보내면 안 돼요)' : '복사 실패', { timeout: 7000 });
    } },
  ], { align: 'right' });
}

function openInvite() {
  const link = roomLink();
  const dlg = $('#dlg');
  const what = { lesson: '레슨', jam: '합주', meeting: '미팅' }[app.mode];
  const msg = inviteText(app.roomId, app.mode, nextLessonOf());
  dlg.replaceChildren(h('div', { class: 'dlg-body' },
    h('h3', {}, app.mode === 'lesson' ? '레슨생 초대하기' : `${what}에 초대하기`),
    h('p', { class: 'muted small' }, app.mode === 'lesson' ? '이 링크로 들어오면 레슨생 모드로 입장해요. 매주 같은 링크를 다시 쓸 수 있어요.' : `이 링크로 들어오면 ${what} 모드로 함께 입장해요.`),
    h('div', { class: 'invite-link' }, h('input', { class: 'input', value: link, readOnly: true, onfocus: e => e.target.select() }),
      h('button', { class: 'btn primary', onclick: async () => toast((await copyText(link)) ? '링크를 복사했어요' : '복사 실패') }, h('span', { html: icon('copy', 16) }), '복사')),
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn', onclick: async () => toast((await copyText(msg)) ? '초대 메시지를 복사했어요 — 카톡·문자에 붙여넣으세요' : '복사 실패') }, '초대 메시지 복사'),
      navigator.share ? h('button', { class: 'btn', onclick: () => navigator.share({ title: 'RawfiRoom 초대', text: msg }).catch(() => {}) }, h('span', { html: icon('share', 16) }), '공유…') : null),
    h('div', { class: 'dlg-actions' }, h('button', { class: 'btn', onclick: () => dlg.close() }, '닫기'))));
  dlg.showModal();
}

// 이 방에서 쓰던 화면을 기억 (탭·영상 크게/탭 크게·건반 접힘·영상 폭)
function rememberView(roomId) {
  const key = 'lr.view.' + roomId;
  on('setting', ({ k, v }) => {
    if (!['tab', 'focus', 'dockOpen'].includes(k)) return;
    store.set(key, { ...store.get(key, {}), [k]: v });
  });
}

// 상대가 들어오면: 다른 탭·앱을 보고 있어도 알림 + 소리 + 탭 제목 깜빡임
function joinAlerts() {
  let flash = null;
  const stopFlash = () => { clearInterval(flash); flash = null; document.title = `RawfiRoom · ${app.roomId}`; };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) stopFlash(); });
  app.net.on('peer-join', m => {
    if (m.rejoin || !document.hidden) return;
    chime();
    try { if (window.Notification?.permission === 'granted') new Notification(`${m.name}님이 들어왔어요`, { body: 'RawfiRoom 수업을 시작하세요', icon: '/icon-192.png', tag: 'rawfi-join' }); } catch {}
    let on_ = false; clearInterval(flash);
    flash = setInterval(() => { on_ = !on_; document.title = on_ ? `● ${m.name}님 입장` : `RawfiRoom · ${app.roomId}`; }, 1000);
  });
}

// 처음 쓰는 사람을 위한 30초 둘러보기 (한 번만, ⌘K에서 다시 보기 가능)
function startTour(force = false) {
  if (!force && store.get('lr.tourDone', false)) return;
  const steps = [
    ['#tabs', '이 줄에서 악보·가사·악기·기타·합주·자료·일정을 오가요. 숫자 1~9로도 바로 가요.'],
    ['#btnMetro', '메트로놈을 켜면 모두의 기기에서 같은 순간에 울려요.'],
    ['#btnShare', '사진·음원·악보를 바로 보내요. 화면에 끌어다 놓거나 붙여넣기(⌘V)도 돼요.'],
    ['.controls', '마이크·카메라·화면 공유·Logic 공유는 여기서 켜고 꺼요.'],
    ['#btnArchive', '오늘 수업 기록(가사·필기·자료·녹화)을 내 기기에 저장해요.'],
    ['#btnLeave', '수업이 끝나면 여기를 눌러요. 기록을 저장할지 물어봐요.'],
  ].filter(([sel]) => { const el = $(sel); return el && el.offsetParent !== null; });
  if (!steps.length) return;
  let i = 0;
  const ring = h('div', { class: 'tour-ring' }), tip = h('div', { class: 'tour-tip', role: 'dialog', 'aria-label': '둘러보기' });
  document.body.append(ring, tip);
  const end = () => { ring.remove(); tip.remove(); store.set('lr.tourDone', true); removeEventListener('resize', show); };
  function show() {
    const [sel, text] = steps[i], r = $(sel).getBoundingClientRect();
    Object.assign(ring.style, { left: r.left - 6 + 'px', top: r.top - 6 + 'px', width: r.width + 12 + 'px', height: r.height + 12 + 'px' });
    tip.replaceChildren(h('div', { class: 'tour-step' }, `${i + 1} / ${steps.length}`), h('p', {}, text),
      h('div', { class: 'tour-actions' },
        h('button', { class: 'btn sm', onclick: end }, '건너뛰기'),
        h('button', { class: 'btn sm primary', onclick: () => { i++; i < steps.length ? show() : end(); } }, i < steps.length - 1 ? '다음' : '시작하기')));
    const tw = Math.min(300, innerWidth - 24), tall = r.height > innerHeight * 0.6, below = r.bottom + 14 + 140 < innerHeight;
    tip.style.width = tw + 'px';
    if (tall) { tip.style.left = Math.min(innerWidth - tw - 12, r.right + 18) + 'px'; tip.style.top = Math.max(12, r.top + 80) + 'px'; return; } // 세로로 긴 줄은 옆에 (설명하는 줄을 가리지 않게)
    tip.style.left = Math.max(12, Math.min(innerWidth - tw - 12, r.left + r.width / 2 - tw / 2)) + 'px';
    tip.style.top = (below ? r.bottom + 14 : Math.max(12, r.top - 14 - tip.offsetHeight)) + 'px';
  }
  addEventListener('resize', show);
  show();
}
app.startTour = () => startTour(true);

// 초대 메시지 (다음 수업 시간 포함)
function inviteText(roomId, mode, next) {
  const what = { lesson: '레슨', jam: '합주', meeting: '미팅' }[mode] || '레슨';
  const when = next ? `\n다음 수업: ${new Date(next.start).toLocaleString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' })}` : '';
  return `🎵 RawfiRoom ${what} 초대${when}\n아래 링크를 눌러 입장하세요 (Chrome·Safari, 헤드폰 권장)\n${location.origin}/r/${roomId}`;
}
function nextLessonOf() {
  return [...(app.doc?.getMap('lessons').values() || [])].filter(l => l.status === 'confirmed' && new Date(l.start) > Date.now() - 3600e3).sort((a, b) => new Date(a.start) - new Date(b.start))[0] || null;
}

// 영상/탭 경계 드래그로 크기 조절
function initGutter() {
  const g = $('#gutter'), main = $('.main');
  const SW = 'lr.stageW.' + app.roomId;
  const saved = store.get(SW, store.get('lr.stageW', null));
  if (saved) main.style.setProperty('--stage-w', saved);
  let drag = false;
  g.addEventListener('pointerdown', e => { drag = true; if (app.settings.tab === 'glp') $('#room').classList.remove('glp-wide'); g.setPointerCapture(e.pointerId); });
  g.addEventListener('pointermove', e => {
    if (!drag) return;
    const r = main.getBoundingClientRect();
    const pct = Math.max(20, Math.min(80, (e.clientX - r.left) / r.width * 100));
    app.setScoreSplit?.(true); // 악보 탭에서 끌면 이 방에선 고른 크기를 따름 (두 번 누르면 기본)
    main.style.setProperty('--stage-w', pct + '%');
  });
  g.addEventListener('pointerup', () => { if (!drag) return; drag = false; store.set(SW, main.style.getPropertyValue('--stage-w')); });
  g.addEventListener('dblclick', () => { app.setStageW(null); app.setScoreSplit?.(false); });
  // 보기 메뉴에서: 영상 영역 크기 (null = 기본)
  app.setStageW = pct => {
    if (pct === 80) pct = null; // 가장 넓게 = 기본값
    if (pct == null) main.style.removeProperty('--stage-w'); else main.style.setProperty('--stage-w', pct + '%');
    store.set(SW, pct == null ? null : pct + '%');
  };
  app.stageW = () => parseFloat(main.style.getPropertyValue('--stage-w')) || null;
}
