// 수업 기록을 내 기기에 저장 + 백업 + 레슨 비서 전달
// - Chrome·Edge(맥 Dock 앱 포함): 방마다 저장 폴더를 한 번 연결하면 수업 중 자동 저장
//     RawfiRoom/2026-12-02 방코드/ 수업 요약.md · 가사노트/ · 악보 필기/ · 자료/ · 녹화/ · 다음 레슨.ics
// - Safari·iPad: ZIP 한 파일로 저장
// - 수업을 마칠 때 "저장할까요?" 안내 → 저장 후 파일 크기까지 다시 읽어 확인(검증)
// - 백업: 이 기기에 시점별 기록을 계속 보관 → 잘못 저장되거나 지워져도 이전 시점에서 복원
// - 레슨 비서(선생님 전용): 수업 요약을 Claude 레슨 비서로 전달 (레슨생에게는 보이지도 전송되지도 않음)
// 가사노트는 선생님이 저장을 허용한 노트만 레슨생 기기에 저장돼요.
import { app, $, h, icon, claudeLink as okLink, on, toast, menu, download, setSetting, isTeacher, canLead, fmtBytes, copyText, promptDialog, store } from './util.js';
import { kv, Y } from './net.js';
import { today } from './lessonlog.js';

const safe = s => String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '_').trim().slice(0, 120) || '이름없음';
const fsSupported = () => 'showDirectoryPicker' in window;
const isRecName = n => /^RawfiRoom-\d/.test(n);
const MAX_SNAPS = 60;
// '2026-12-02 김민수 3주차' (주차·학생 정보가 없으면 날짜 + 방 코드)
const label = () => app.course?.label() || `${today()} ${app.roomId}`;

export function initArchive() {
  const S = app.settings;
  const btn = $('#btnArchive');
  // 저장 폴더는 방마다 따로 기억 (예전엔 기기 전체에 하나라 다른 학생 방에서도 같은 폴더에 저장됐음)
  const dirKey = `archiveDir.${app.roomId}`;
  let other = null; // 다른 방에서 쓰던 폴더 — 자동으로 쓰지 않고 제안만
  let dir = null, perm = 'none', busy = null, saved = new Set(), last = null;
  const localRecs = []; // 이 기기에서 녹화한 파일 (ZIP·폴더 저장에 포함)
  const seen = new Map();

  const auto = () => dir && perm === 'granted' && S.archiveAuto !== false;
  const paint = () => {
    const on_ = auto();
    btn.classList.toggle('archiving', !!on_);
    btn.replaceChildren(h('span', { html: icon(on_ ? 'check' : 'download', 16) }), h('span', { class: 'tb-lbl' }, '기록'));
    btn.title = on_ ? `수업 기록 자동 저장 중 → ${dir.name}` : '수업 기록을 내 기기에 저장';
  };

  (async () => {
    saved = new Set((await kv.get(`archived.${app.roomId}.${today()}`)) || []);
    dir = (await kv.get(dirKey)) || null;
    other = (await kv.get('archiveDir')) || null;
    // 폴더를 묻거나 만들지 않음 — 폴더는 [기록] 메뉴에서 원할 때만. 방별 폴더로 바뀌기 전(2026-12-30)부터 자동 저장하던 방만 쓰던 폴더를 그대로 이어서 씀
    if (!dir && other && (await kv.keys()).some(k => k.startsWith(`archived.${app.roomId}.`) && k.slice(-10) < '2026-12-30')) { dir = other; kv.set(dirKey, dir); }
    if (dir) {
      perm = await dir.queryPermission?.({ mode: 'readwrite' }).catch(() => 'prompt') || 'prompt';
      if (perm !== 'granted' && S.archiveAuto !== false) toast(`수업 기록 자동 저장: '${dir.name}' 폴더 접근을 다시 허용해 주세요`, { timeout: 0, actions: [{ label: '허용', fn: grant }] });
    }
    paint();
  })();

  async function grant() {
    if (!dir) return false;
    perm = await dir.requestPermission({ mode: 'readwrite' }).catch(() => 'denied');
    paint();
    if (perm === 'granted') { toast(`'${dir.name}' 폴더에 수업 기록을 자동으로 저장해요`); saveAll({ quiet: true }); }
    return perm === 'granted';
  }
  // 이 방의 저장 폴더를 정함. 바꾸면 오늘 자료도 새 폴더에 빠짐없이 다시 저장
  async function connect(d) {
    await busy?.catch?.(() => {});
    dir = d; perm = 'granted';
    saved = new Set();
    kv.set(`archived.${app.roomId}.${today()}`, []);
    for (const rec of localRecs) rec.saved = false;
    await kv.set(dirKey, dir);
    if (!other) { other = dir; kv.set('archiveDir', dir); }
    setSetting('archiveAuto', true);
    paint();
    toast(`이 방의 수업 기록은 이제 '${dir.name}' 폴더에 자동으로 저장돼요`);
    saveAll({ quiet: true });
    return true;
  }
  async function useOther() {
    const ok = await other.requestPermission({ mode: 'readwrite' }).catch(() => 'denied');
    if (ok !== 'granted') { toast(`'${other.name}' 폴더 접근이 허용되지 않았어요`, { kind: 'warn' }); return false; }
    return connect(other);
  }
  async function pickDir() {
    try {
      return await connect(await window.showDirectoryPicker({ id: `rr-${app.roomId}`.slice(0, 32), mode: 'readwrite', startIn: 'documents' }));
    } catch (e) { if (e.name !== 'AbortError') toast('폴더를 연결할 수 없어요: ' + e.message, { kind: 'warn' }); return false; }
  }

  // ── 내용 모으기 ──
  function noteEntries(doc = app.doc) {
    const out = [];
    for (const m of doc.getMap('notes').values()) {
      if (!(canLead() || m.get('allowSave'))) continue;
      const title = m.get('title') || '노트', text = m.get('text')?.toString() || '';
      out.push({ path: ['가사노트', safe(m.get('folder') || '가사'), safe(title) + '.txt'], data: `${title}\n\n${text}\n` });
    }
    return out;
  }
  function soundSettings() {
    const pct = v => `${Math.round((v ?? 1) * 100)}%`;
    return [`상대 목소리 ${pct(S.voiceVol)}`, `상대 DAW ${pct(S.dawVol)}`, `메트로놈 ${pct(S.metroVol)}`, `내장 악기 ${pct(S.synthVol)} (${S.inst})`,
      `오디오 품질 ${S.audioKbps}kbps`, S.instrumentMode ? '마이크 원음 모드' : '마이크 에코 제거', S.headphones === true ? '헤드폰' : '스피커'].join(' · ');
  }
  function summary(doc = app.doc, { at = Date.now(), title = '' } = {}) {
    const lessons = [...doc.getMap('lessons').values()].filter(l => l.status === 'confirmed' && new Date(l.start) > at).sort((a, b) => new Date(a.start) - new Date(b.start));
    const files = doc.getArray('files').toArray();
    const notes = [...doc.getMap('notes').values()];
    const j = doc.getMap('jam');
    const ci = app.course?.info() || {};
    const L = [`# ${app.course?.title() || today()} 수업 기록${title}`, '', `- 날짜: ${today()}`, `- 학생: ${ci.student || '-'}`, `- 주차: ${ci.week ? `${ci.week}주차 (4주 단위)` : '-'}`, `- 방: ${app.roomId} (${location.origin}/r/${app.roomId})`, `- 저장한 사람: ${app.me?.name || ''}`,
      `- 함께한 사람: ${[...seen.values()].join(', ') || '-'}`, `- 저장 시각: ${new Date().toLocaleString('ko-KR')}`, `- 소리 설정(이 기기): ${soundSettings()}`,
      `- 메트로놈: ${j.get('bpm') || 90} BPM ${j.get('beats') || 4}/4${j.get('running') ? ' (켜짐)' : ''}`, ''];
    if (app.lessonLog?.entries().length) L.push('## 수업 타임라인', app.lessonLog.text(), '');
    L.push('## 다음 레슨', ...(lessons.length ? lessons.map(l => `- ${new Date(l.start).toLocaleString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' })} · ${l.title}${l.memo ? ` — ${l.memo}` : ''}`) : ['- (아직 없음)']), '');
    L.push('## 가사노트', ...(notes.length ? notes.map(m => `- ${m.get('folder') || '가사'} / ${m.get('title') || '노트'}${canLead() || m.get('allowSave') ? '' : ' (선생님이 저장을 허용하지 않음)'}`) : ['- (없음)']), '');
    L.push('## 자료함', ...(files.length ? files.map(f => `- ${f.name} (${fmtBytes(f.size || 0)}) · ${f.byName}`) : ['- (없음)']), '');
    if (localRecs.length) L.push('## 이 기기에서 녹화', ...localRecs.map(r => `- ${r.name} (${fmtBytes(r.blob.size)})`), '');
    return L.join('\n');
  }

  // ── 폴더에 쓰기 (+검증) ──
  async function dirFor(parts) {
    let d = await (await dir.getDirectoryHandle('RawfiRoom', { create: true })).getDirectoryHandle(safe(label()), { create: true });
    for (const p of parts) d = await d.getDirectoryHandle(p, { create: true });
    return d;
  }
  // 쓰고 나서 다시 열어 크기를 비교 → 다르면 한 번 더 시도
  async function writeFile(path, data, tries = 2) {
    const d = await dirFor(path.slice(0, -1));
    const fh = await d.getFileHandle(path[path.length - 1], { create: true });
    const blob = data instanceof Blob ? data : typeof data === 'string' ? new Blob([data]) : null;
    const w = await fh.createWritable();
    let expect;
    if (data instanceof Response) {
      expect = +data.headers.get('content-length') || null;
      await data.body.pipeTo(w);
    } else { expect = blob.size; await w.write(blob); await w.close(); }
    const got = (await fh.getFile()).size;
    if (expect != null && got !== expect) {
      if (tries > 1 && blob) return writeFile(path, blob, tries - 1);
      throw new Error(`${path[path.length - 1]}: 크기가 맞지 않아요 (${got}/${expect})`);
    }
    return got;
  }
  async function saveFileRecord(f) {
    if (saved.has(f.id)) return false;
    const res = await fetch(f.url);
    if (!res.ok) throw new Error('서버에 파일이 없어요');
    await writeFile([isRecName(f.name) ? '녹화' : '자료', safe(f.name)], res, 1);
    saved.add(f.id);
    kv.set(`archived.${app.roomId}.${today()}`, [...saved]);
    return true;
  }

  async function saveAll({ quiet = false } = {}) {
    if (!auto()) return null;
    if (busy) return busy;
    busy = (async () => {
      const r = { ok: 0, fail: [], bytes: 0 };
      const put = async (path, data) => { try { r.bytes += await writeFile(path, data); r.ok++; } catch (e) { r.fail.push(e.message); } };
      try {
        await put(['수업 요약.md'], summary());
        for (const n of noteEntries()) await put(n.path, n.data);
        for (const p of (await app.scoreExport?.().catch(() => []) || [])) await put(['악보 필기', safe(p.name)], p.blob);
        const cal = await fetch(`/api/cal/${app.roomId}.ics`).then(x => x.ok ? x.text() : null).catch(() => null);
        if (cal && cal.includes('BEGIN:VEVENT')) await put(['다음 레슨.ics'], cal);
        for (const rec of localRecs) if (!rec.saved) { await put(['녹화', safe(rec.name)], rec.blob); rec.saved = true; }
        for (const f of app.doc.getArray('files').toArray()) {
          try { if (await saveFileRecord(f)) { r.ok++; r.bytes += f.size || 0; } } catch (e) { r.fail.push(`${f.name}: ${e.message}`); }
        }
        last = Date.now();
        if (!quiet) toast(r.fail.length ? `수업 기록 ${r.ok}개 저장, ${r.fail.length}개 실패 — ${r.fail[0]}` : `✓ 수업 기록 ${r.ok}개를 '${dir.name}/RawfiRoom'에 저장하고 확인했어요`, { kind: r.fail.length ? 'warn' : '', timeout: 7000 });
      } catch (e) {
        if (e.name === 'NotAllowedError') { perm = 'prompt'; paint(); }
        r.fail.push(e.message);
        if (!quiet) toast('수업 기록 저장 실패: ' + e.message, { kind: 'warn' });
      }
      return r;
    })();
    try { return await busy; } finally { busy = null; }
  }

  async function zipEntries(doc = app.doc, base = safe(`RawfiRoom ${label()}`), { withFiles = true } = {}) {
    const entries = [{ name: `${base}/수업 요약.md`, data: summary(doc) }];
    for (const n of noteEntries(doc)) entries.push({ name: [base, ...n.path].join('/'), data: n.data });
    if (doc !== app.doc) return entries;
    for (const p of (await app.scoreExport?.().catch(() => []) || [])) entries.push({ name: `${base}/악보 필기/${safe(p.name)}`, data: p.blob });
    const cal = await fetch(`/api/cal/${app.roomId}.ics`).then(r => r.ok ? r.text() : null).catch(() => null);
    if (cal && cal.includes('BEGIN:VEVENT')) entries.push({ name: `${base}/다음 레슨.ics`, data: cal });
    for (const rec of localRecs) entries.push({ name: `${base}/녹화/${safe(rec.name)}`, data: rec.blob });
    if (withFiles) {
      let total = 0;
      for (const f of doc.getArray('files').toArray()) {
        if (total + (f.size || 0) > 1.5 * 1024 ** 3) continue;
        const b = await fetch(f.url).then(r => r.ok ? r.blob() : null).catch(() => null);
        if (b) { total += b.size; entries.push({ name: `${base}/${isRecName(f.name) ? '녹화' : '자료'}/${safe(f.name)}`, data: b }); }
      }
    }
    return entries;
  }
  async function saveZip() {
    const t = toast('수업 기록을 묶는 중…', { timeout: 0 });
    try {
      const base = safe(`RawfiRoom ${label()}`);
      const entries = await zipEntries();
      const blob = await zip(entries);
      download(`${base}.zip`, blob, 'application/zip');
      toast(`✓ 수업 기록 ${entries.length}개를 ZIP으로 내려받았어요 (${fmtBytes(blob.size)}) — iPad는 파일 앱 › 다운로드`, { timeout: 7000 });
      t.remove();
      return { ok: entries.length, fail: [], bytes: blob.size, zip: true };
    } catch (e) { t.remove(); toast('묶기 실패: ' + e.message, { kind: 'warn' }); return { ok: 0, fail: [e.message] }; }
  }
  const saveNow = () => (auto() ? saveAll() : saveZip());

  // ── 백업 (이 기기에 시점별 보관) ──
  const snapKey = () => `snaps.${app.roomId}`;
  let lastSnapState = null, lastSnapAt = 0;
  async function snapshot(reason = '자동') {
    const u = Y.encodeStateAsUpdate(app.doc);
    const sig = Y.encodeStateVector(app.doc).join(',');
    if (sig === lastSnapState && !['수업 종료', '복원 직전'].includes(reason)) return; // 바뀐 게 없으면 건너뜀
    lastSnapState = sig; lastSnapAt = Date.now();
    const list = (await kv.get(snapKey())) || [];
    list.push({ t: Date.now(), reason, u, by: app.me?.name, notes: app.doc.getMap('notes').size, files: app.doc.getArray('files').length, strokes: app.doc.getArray('strokes').length });
    await kv.set(snapKey(), list.slice(-MAX_SNAPS));
  }
  let snapPending = false;
  app.doc.on('update', () => { if (!snapPending && Date.now() - lastSnapAt > 5 * 60e3) { snapPending = true; setTimeout(() => { snapPending = false; snapshot(); }, 3000); } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') snapshot('화면 전환'); });
  setTimeout(() => snapshot('입장'), 8000);

  async function openBackups() {
    const list = ((await kv.get(snapKey())) || []).slice().reverse();
    const dlg = $('#dlg');
    const fmt = t => new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' });
    const body = h('div', { class: 'snap-list' }, ...(list.length ? list.map(s => h('button', { class: 'snap-item', onclick: () => openSnap(s) },
      h('b', {}, fmt(s.t)), h('span', { class: 'muted small' }, `${s.reason} · 노트 ${s.notes} · 자료 ${s.files} · 필기 ${s.strokes}`))) : [h('p', { class: 'muted' }, '아직 백업이 없어요. 수업 중 5분마다, 그리고 저장할 때마다 자동으로 쌓여요.')]));
    dlg.replaceChildren(h('div', { class: 'dlg-body' },
      h('h3', {}, '백업 기록 (이 기기)'),
      h('p', { class: 'muted small' }, '수업 기록이 잘못 저장되거나 지워져도, 아래 시점의 기록으로 되돌리거나 따로 내려받을 수 있어요. 최근 60개 시점을 보관해요.'),
      body, h('div', { class: 'dlg-actions' }, h('button', { class: 'btn', onclick: () => dlg.close() }, '닫기'))));
    if (!dlg.open) dlg.showModal();
  }
  function openSnap(s) {
    const old = new Y.Doc(); Y.applyUpdate(old, s.u);
    const dlg = $('#dlg'), notes = app.doc.getMap('notes');
    const rows = [...old.getMap('notes').entries()].map(([id, m]) => {
      const text = m.get('text')?.toString() || '', cur = notes.get(id), same = cur && cur.get('text')?.toString() === text && cur.get('title') === m.get('title');
      const can = canLead() || m.get('allowSave');
      return h('div', { class: 'snap-note' },
        h('div', { class: 'row between' }, h('b', {}, `${m.get('folder') || '가사'} / ${m.get('title') || '노트'}`),
          same ? h('span', { class: 'badge ok' }, '지금과 같음') : h('button', { class: 'btn sm primary', disabled: !can, title: can ? '' : '선생님이 허용한 노트만 복원할 수 있어요', onclick: e => { restoreNote(id, m); e.currentTarget.replaceWith(h('span', { class: 'badge ok' }, '복원함')); } }, cur ? '이 버전으로 복원' : '다시 만들기')),
        h('pre', { class: 'snap-text' }, can ? (text.slice(0, 400) + (text.length > 400 ? '…' : '')) || '(빈 노트)' : '(저장이 허용되지 않은 노트)'));
    });
    dlg.replaceChildren(h('div', { class: 'dlg-body' },
      h('h3', {}, new Date(s.t).toLocaleString('ko-KR') + ' 백업'),
      h('p', { class: 'muted small' }, `가사노트 ${s.notes}개 · 자료 ${s.files}개 · 필기 ${s.strokes}획. 노트는 하나씩 되돌릴 수 있고, 전체는 ZIP으로 따로 받을 수 있어요 (지금 기록은 그대로).`),
      h('div', { class: 'snap-notes' }, ...(rows.length ? rows : [h('p', { class: 'muted' }, '이 시점엔 가사노트가 없어요')])),
      h('div', { class: 'dlg-actions' },
        h('button', { class: 'btn', onclick: openBackups }, '← 목록'),
        h('button', { class: 'btn primary', onclick: async () => { const base = safe(`RawfiRoom 백업 ${new Date(s.t).toLocaleString('ko-KR').replace(/[.:]/g, '-')} ${app.roomId}`); download(`${base}.zip`, await zip(await zipEntries(old, base)), 'application/zip'); } }, h('span', { html: icon('download', 14) }), '이 시점 ZIP'))));
  }
  function restoreNote(id, m) {
    const notes = app.doc.getMap('notes');
    const text = m.get('text')?.toString() || '';
    snapshot('복원 직전');
    app.doc.transact(() => {
      let cur = notes.get(id);
      if (!cur) {
        cur = new Y.Map(); notes.set(id, cur);
        cur.set('text', new Y.Text()); cur.set('allowSave', !!m.get('allowSave')); cur.set('by', app.me.name); cur.set('ts', Date.now());
      }
      cur.set('title', m.get('title') || '노트'); cur.set('folder', m.get('folder') || '가사');
      const t = cur.get('text'); t.delete(0, t.length); t.insert(0, text);
    });
    toast(`'${m.get('title')}' 노트를 백업 시점으로 되돌렸어요 (되돌리기 전 상태도 백업해 뒀어요)`);
  }

  // ── 레슨 비서 (선생님 전용, 내 기기에서만) ──
  // 오늘 이 방에 들어온 레슨생 (이 기기에만 기록 · 새로고침해도 오늘 안에는 기억)
  const attendKey = () => `students.${app.roomId}.${today()}`;
  const attendedSet = new Set();
  kv.get(attendKey()).then(v => { if (Array.isArray(v)) for (const n of v) attendedSet.add(n); }).catch(() => {});
  function noteAttendance() {
    let added = false;
    for (const p of app.peers.values()) if (p.role !== 'teacher' && p.name && !attendedSet.has(p.name)) { attendedSet.add(p.name); added = true; }
    if (added) kv.set(attendKey(), [...attendedSet]);
  }
  // 요약의 '학생:' 줄 — 학생별 대화방도 이 기준으로 찾음.
  // 오늘 실제로 들어온 레슨생 기준 (같은 날 두 학생이 함께·이어서 들어오면 둘 다 → 보낼 때 고르게 함)
  function studentLine() {
    const here = [...app.peers.values()].filter(p => p.role !== 'teacher').map(p => p.name);
    const att = [...new Set([...attendedSet, ...here])].filter(Boolean);
    if (att.length) return att.join(', ');
    const ci = app.course?.info() || {};
    return ci.isToday ? ci.student || '' : '';
  }
  const studentNames = () => [...new Set(studentLine().split(/\s*,\s*/).map(s => s.trim()).filter(Boolean))];
  function assistantText(memo = '') {
    const notes = [...app.doc.getMap('notes').values()].map(m => {
      const t = (m.get('text')?.toString() || '').trim().split('\n').filter(Boolean).slice(0, 4).join(' / ');
      return `  - ${m.get('title') || '노트'}${t ? `: ${t.slice(0, 160)}` : ''}`;
    });
    const next = [...app.doc.getMap('lessons').values()].filter(l => l.status === 'confirmed' && new Date(l.start) > Date.now()).sort((a, b) => new Date(a.start) - new Date(b.start))[0];
    const log = (app.lessonLog?.entries() || []).filter(x => !['join', 'leave', 'week'].includes(x.type)).map(x => `  - ${x.text}`);
    const ci = app.course?.info() || {};
    return [`[RawfiRoom 레슨 기록] ${today()} ${ci.week ? `${ci.week}주차 ` : ''}${app.lessonLog?.span() || ''}`,
      `학생: ${studentLine() || '(이름 없음)'}`,
      ci.week ? `주차: ${ci.week}주차 (4주 단위)` : null,
      memo ? `선생님 메모: ${memo}` : null,
      log.length ? `수업에서 한 것:\n${log.slice(-25).join('\n')}` : null,
      notes.length ? `가사노트:\n${notes.slice(0, 8).join('\n')}` : null,
      next ? `다음 레슨: ${new Date(next.start).toLocaleString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' })}${next.memo ? ` (${next.memo})` : ''}` : '다음 레슨: 미정',
    ].filter(Boolean).join('\n');
  }
  // ── 학생별 레슨 비서 대화방: 이 기기의 설정(localStorage)에만 저장. 공유 문서(Yjs)·서버로 보내지 않음 ──
  // 키는 '방코드|학생 이름' — 방이 다르면 이름이 같아도 다른 학생으로 봐요 (동명이인이 엉뚱한 대화방으로 가지 않게)
  const links = () => ({ ...(S.assistantLinks || {}) });
  // 이름 '*' = 방에 연결한 대화방 (입장 화면에서 한 번 넣음). 오늘 온 학생이 한 명 이하일 때 씀 — 여러 명이면 직접 고름
  const ROOM = '*';
  const nameOf = n => n === ROOM ? '이 방' : n;
  const lkey = (name, room = app.roomId) => `${room}|${name}`;
  const splitKey = k => { const i = k.indexOf('|'); return i < 0 ? { room: '', name: k } : { room: k.slice(0, i), name: k.slice(i + 1) }; };
  const linkFor = name => links()[lkey(name)] || null;
  function setKey(k, url) { const L = links(); if (url) L[k] = url; else delete L[k]; setSetting('assistantLinks', L); }
  const setLink = (name, url) => setKey(lkey(name), url);
  // 다른 방(또는 예전에 방 없이 저장)한 같은 이름 — 자동으로 쓰지 않고 '이 링크 쓰기'로만 제안
  const sameNameElsewhere = name => Object.entries(links()).filter(([k]) => { const x = splitKey(k); return x.name === name && x.room !== app.roomId; }).map(([k, url]) => ({ room: splitKey(k).room, url }));
  const fallbackName = () => S.assistantUrl ? '공용 레슨 비서 주소' : '새 Claude 대화';
  const assistantUrl = (text, target) => target?.url || S.assistantUrl ||
    `https://claude.ai/new?q=${encodeURIComponent(`아래 레슨 기록을 학생 기록에 추가하고, 다음 레슨 준비할 점을 짧게 정리해 줘.\n\n${text}`.slice(0, 6000))}`;
  // 버튼을 누른 그 순간에 복사 → 새 창 (나중에 하면 새 창으로 포커스가 넘어가 복사가 실패하거나 팝업이 막혀요)
  function copyNow(text, where) {
    navigator.clipboard?.writeText(text).catch(() => {});
    const ta = h('textarea', { style: 'position:fixed;top:0;left:0;opacity:0' }); ta.value = text;
    (where || document.body).append(ta); ta.focus(); ta.select();
    try { document.execCommand('copy'); } catch {}
    ta.remove();
  }
  function openNow(memo, target, where) {
    const text = assistantText(memo);
    copyNow(text, where);
    window.open(assistantUrl(text, target), '_blank', 'noopener');
  }
  // 어느 학생 대화방으로 보낼지: 학생 1명이면 자동, 0명·여러 명이면 직접 고르기. 링크가 없으면 한 번 물어보고 저장.
  function targetPicker() {
    const cands = studentNames();
    const roomUrl = linkFor(ROOM);
    let pick = cands.length === 1 ? (!linkFor(cands[0]) && roomUrl ? ROOM : cands[0]) : !cands.length && roomUrl ? ROOM : '';
    const input = h('input', { class: 'input', type: 'url', placeholder: 'https://claude.ai/… (이 학생 레슨 비서 대화방 주소)' });
    const msg = h('div', { class: 'small warn-text' });
    const box = h('div', { class: 'asst-target' });
    let sel = null;
    if (cands.length !== 1 && !(pick === ROOM)) {
      const mine = Object.keys(links()).map(splitKey).filter(x => x.room === app.roomId).map(x => x.name).sort((a, b) => a.localeCompare(b, 'ko'));
      const names = [...new Set([...cands, ...mine])];
      sel = h('select', { class: 'input', onchange: () => { pick = sel.value; paint(); } },
        h('option', { value: '' }, `고르지 않음 — 지금처럼 ${fallbackName()}로`),
        ...names.map(n => h('option', { value: n }, `${nameOf(n)} 학생 대화방${linkFor(n) ? '' : ' (링크 없음)'}`)));
    }
    function paint() {
      const url = pick && linkFor(pick);
      const kids = [];
      if (sel) kids.push(h('label', { class: 'field' }, h('span', { class: 'field-label' },
        cands.length ? `학생이 여러 명이에요 (${cands.join(', ')}). 어느 대화방으로 보낼까요?` : '학생 이름을 알 수 없어요. 어느 학생 대화방으로 보낼까요?'), sel));
      if (!pick) kids.push(h('p', { class: 'muted small' }, `보낼 곳: ${fallbackName()}`));
      else if (url) kids.push(h('p', { class: 'small' }, '보낼 곳: ', h('b', {}, `${pick === ROOM && cands[0] ? cands[0] : nameOf(pick)} 학생 레슨 비서 대화방`), h('span', { class: 'muted' }, ' — 요약을 복사해 두고 열어요. ⌘V만 누르세요')));
      else {
        kids.push(h('p', { class: 'small' }, h('b', {}, pick), ` 학생의 레슨 비서 대화방 링크가 이 방에는 아직 없어요. 붙여 넣으면 이 기기에 저장해서 다음부터 바로 열어요. 비워 두면 지금처럼 ${fallbackName()}로 보내요.`), input);
        const other = sameNameElsewhere(pick);
        if (other.length) kids.push(h('div', { class: 'row wrap tight' }, h('span', { class: 'muted small' }, '같은 이름으로 저장한 링크:'),
          ...other.map(o => h('button', { class: 'btn sm', type: 'button', onclick: () => { input.value = o.url; } }, `${o.room ? `${o.room} 방` : '예전에 저장'}의 '${pick}' 링크 쓰기`))));
      }
      kids.push(msg);
      box.replaceChildren(...kids);
    }
    paint();
    return {
      el: box,
      // 보낼 대상 { name, url } — 잘못된 링크면 null (보내지 않음)
      get() {
        msg.textContent = '';
        if (!pick) return { name: '', url: null };
        const raw = input.value.trim();
        if (!linkFor(pick) && raw) {
          const u = okLink(raw);
          if (!u) { msg.textContent = '⚠ https://claude.ai/ 로 시작하는 주소만 넣을 수 있어요'; input.focus(); return null; }
          setLink(pick, u);
        }
        const url = linkFor(pick);
        return { name: url ? (pick === ROOM && cands[0] ? cands[0] : nameOf(pick)) : '', url };
      },
    };
  }
  // [기록] 메뉴에서 이 방 학생의 대화방을 바로 열기 (연결 전이면 연결 창)
  function openRoomChat() {
    const n = studentNames(), url = (n.length === 1 && linkFor(n[0])) || (n.length < 2 && linkFor(ROOM));
    if (url) window.open(url, '_blank', 'noopener'); else setTimeout(() => linksDialog(), 0);
  }
  // 저장한 학생 대화방 보기·바꾸기·지우기
  function linksDialog(back) {
    const dlg = $('#dlg');
    const list = h('div', { class: 'asst-links' });
    const nameIn = h('input', { class: 'input', placeholder: '학생 이름 (비우면 이 방 전체)', title: '요약의 "학생:" 줄에 나오는 이름과 같게', value: studentNames().find(n => !linkFor(n)) || '' });
    let editing = '';
    const urlIn = h('input', { class: 'input', type: 'url', placeholder: 'https://claude.ai/…' });
    const msg = h('p', { class: 'small' });
    const saveBtn = h('button', { class: 'btn primary', onclick: () => {
      const name = nameIn.value.trim() || ROOM, url = okLink(urlIn.value);
      if (!url) { msg.textContent = '⚠ https://claude.ai/ 로 시작하는 주소만 넣을 수 있어요'; return; }
      // 바꾸기: 원래 방은 그대로, 이름을 바꿨으면 예전 항목은 지움. 추가: 지금 이 방의 학생으로 저장
      const room = editing ? splitKey(editing).room || app.roomId : app.roomId;
      if (editing && editing !== lkey(name, room)) setKey(editing, '');
      setKey(lkey(name, room), url); msg.textContent = `✓ ${nameOf(name)} 학생 대화방을 저장했어요 (${room} 방)`;
      nameIn.value = urlIn.value = ''; editing = ''; saveBtn.textContent = '추가'; paint();
    } }, '추가');
    function paint() {
      const L = links();
      // 이 방 학생 먼저, 그다음 다른 방 (방 코드 · 이름 순)
      const keys = Object.keys(L).sort((a, b) => { const x = splitKey(a), y = splitKey(b); return (x.room !== app.roomId) - (y.room !== app.roomId) || x.room.localeCompare(y.room) || x.name.localeCompare(y.name, 'ko'); });
      list.replaceChildren(...(keys.length ? keys.map(k => {
        const { room, name: n } = splitKey(k);
        const del = h('button', { class: 'btn sm', onclick: () => {
          if (del.dataset.sure) { setKey(k, ''); msg.textContent = `${nameOf(n)} 학생 대화방 링크를 지웠어요`; paint(); return; }
          del.dataset.sure = '1'; del.textContent = '정말 지우기'; del.classList.add('danger');
        } }, '지우기');
        return h('div', { class: 'asst-link-row' },
          h('span', {}, h('b', {}, n === ROOM ? '방 전체' : n), h('span', { class: 'muted small block' }, room ? (room === app.roomId ? `${room} (이 방)` : room) : '방 미지정 (예전에 저장)')),
          h('a', { href: L[k], target: '_blank', rel: 'noopener', class: 'muted small' }, L[k].replace(/^https:\/\//, '')),
          h('button', { class: 'btn sm', onclick: () => { editing = k; nameIn.value = n === ROOM ? '' : n; urlIn.value = L[k]; saveBtn.textContent = '저장'; urlIn.focus(); urlIn.select(); } }, '바꾸기'),
          del);
      }) : [h('p', { class: 'muted small' }, '아직 저장한 학생 대화방이 없어요')]));
    }
    paint();
    dlg.replaceChildren(h('div', { class: 'dlg-body' },
      h('h3', {}, '학생별 레슨 비서 대화방 (나만 보여요)'),
      h('p', { class: 'muted small' }, '수업 요약을 보낼 때 그 학생의 Claude 대화방을 바로 열어요. 방마다 따로 저장해서 다른 방의 같은 이름 학생과 섞이지 않아요. 추가하면 지금 이 방의 학생으로 저장돼요. 링크는 이 기기의 설정에만 저장되고, 레슨생 화면·공유 문서·서버로 보내지 않아요.'),
      list,
      h('div', { class: 'asst-link-form' }, nameIn, urlIn, saveBtn), msg,
      h('div', { class: 'dlg-actions' }, h('button', { class: 'btn', onclick: () => back ? back() : dlg.close() }, back ? '돌아가기' : '닫기'))));
    if (!dlg.open) dlg.showModal();
  }

  // opened: 버튼을 누른 순간 이미 복사하고 대화방을 열었음 (openNow)
  async function sendToAssistant(memo, { target = null, opened = false } = {}) {
    if (!isTeacher()) return;
    const text = assistantText(memo);
    if (!opened) await copyText(text);
    // 학생별 누적 파일 (레슨 비서 프로젝트 지식에 올려두면 계속 쌓임)
    if (auto()) {
      try {
        const root = await dir.getDirectoryHandle('RawfiRoom', { create: true });
        const d = await root.getDirectoryHandle('레슨 비서', { create: true });
        const who = safe(text.match(/^학생: (.*)$/m)?.[1]?.split(',')[0] || '학생');
        const fh = await d.getFileHandle(`${who}.md`, { create: true });
        const prev = await (await fh.getFile()).text();
        const w = await fh.createWritable(); await w.write(`${prev}${prev ? '\n\n---\n\n' : `# ${who} 레슨 기록\n\n`}${text}\n`); await w.close();
      } catch {}
    }
    // 자동 기록 연결(Google 문서): 레슨 비서 프로젝트가 이 문서를 지식으로 읽어서 항상 최신 기록을 앎
    if (S.assistantHook) {
      const ok = await postToHook(text);
      toast(ok ? '✓ 레슨 비서 기록 문서(Google 문서)에 오늘 수업을 남겼어요' : '레슨 비서 기록 문서에 보내지 못했어요 — 요약은 복사해 뒀어요', { kind: ok ? '' : 'warn', timeout: 8000 });
      if (ok) return true;
    }
    if (!opened) window.open(assistantUrl(text, target), '_blank', 'noopener');
    toast(target?.url ? `레슨 요약을 복사했어요 — ${target.name} 학생 레슨 비서 대화방에 붙여넣기(⌘V) 하세요`
      : S.assistantUrl ? '레슨 요약을 복사했어요 — 레슨 비서 대화창에 붙여넣기(⌘V) 하세요' : '레슨 비서(Claude)에 요약을 담아 열었어요. 복사도 해뒀어요', { timeout: 10000 });
  }
  // Google Apps Script 웹 앱으로 전송 (응답은 못 읽는 방식이라 연결 확인은 GET으로)
  async function postToHook(text) {
    const ci = app.course?.info() || {};
    const title = `${today()} · ${ci.student || '학생'}${ci.week ? ` · ${ci.week}주차` : ''}`;
    try {
      await fetch(S.assistantHook, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ app: 'RawfiRoom', title, text }) });
      return true;
    } catch { return false; }
  }
  async function testHook(url) {
    try { const j = await fetch(url).then(r => r.json()); return j?.ok ? j.doc || '연결됨' : null; } catch { return null; }
  }
  async function hookDialog() {
    const dlg = $('#dlg');
    const input = h('input', { class: 'input', value: S.assistantHook || '', placeholder: 'https://script.google.com/macros/s/…/exec' });
    const st = h('p', { class: 'small' }, S.assistantHook ? '연결돼 있어요' : '아직 연결 전이에요');
    dlg.replaceChildren(h('div', { class: 'dlg-body' },
      h('h3', {}, '레슨 비서 자동 기록 연결 (나만)'),
      h('p', { class: 'muted small' }, '수업을 마칠 때마다 Google 문서 "RawfiRoom 레슨 기록 (레슨 비서용)"에 날짜·학생·주차·수업 내용이 자동으로 쌓여요. claude.ai 레슨 비서 프로젝트에 이 문서를 지식으로 추가해 두면 레슨 비서가 항상 최신 기록을 읽어요.'),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Apps Script 웹 앱 URL'), input), st,
      h('div', { class: 'dlg-actions' },
        S.assistantHook ? h('button', { class: 'btn', onclick: () => { setSetting('assistantHook', ''); dlg.close(); toast('자동 기록 연결을 해제했어요'); } }, '연결 해제') : null,
        h('button', { class: 'btn', onclick: () => dlg.close() }, '닫기'),
        h('button', { class: 'btn primary', onclick: async () => {
          const url = input.value.trim();
          if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) { st.textContent = '⚠ script.google.com 으로 시작하는 웹 앱 URL을 넣어 주세요'; return; }
          st.textContent = '연결 확인 중…';
          const doc = await testHook(url);
          if (!doc) { st.textContent = '⚠ 응답이 없어요. 배포할 때 "액세스: 모든 사용자"로 했는지 확인해 주세요'; return; }
          setSetting('assistantHook', url);
          st.textContent = `✓ '${doc}' 문서에 연결됐어요`;
          await postToHook(`RawfiRoom 연결 테스트 — ${new Date().toLocaleString('ko-KR')}\n이 줄이 보이면 자동 기록이 잘 동작해요.`);
          toast(`✓ 레슨 비서 자동 기록 연결 완료 — 문서에 테스트 줄을 남겼어요`, { timeout: 7000 });
        } }, '연결 확인·저장'))));
    if (!dlg.open) dlg.showModal();
  }
  async function assistantDialog(memoInit = '') {
    if (!isTeacher()) return;
    const dlg = $('#dlg');
    const memo = h('textarea', { class: 'input', rows: 3, placeholder: '오늘 수업 메모 (예: 2절 리듬 연습 필요, 숙제: 코드 전환)' });
    memo.value = typeof memoInit === 'string' ? memoInit : '';
    const preview = h('pre', { class: 'snap-text' }, assistantText(memo.value.trim()));
    memo.oninput = () => { preview.textContent = assistantText(memo.value.trim()); };
    const picker = S.assistantHook ? null : targetPicker();
    dlg.replaceChildren(h('div', { class: 'dlg-body' },
      h('h3', {}, '레슨 비서에 보내기 (나만 보여요)'), memo, preview,
      picker ? picker.el : null,
      h('div', { class: 'row wrap' }, h('span', { class: 'muted small grow' }, S.assistantHook ? '보낼 곳: 레슨 비서 기록 문서 (Google 문서, 자동)' : ''),
        h('button', { class: 'btn sm primary', onclick: hookDialog }, S.assistantHook ? '자동 기록 연결됨' : '자동 기록 연결'),
        h('button', { class: 'btn sm', onclick: () => linksDialog(() => assistantDialog(memo.value)) }, '학생 대화방'),
        h('button', { class: 'btn sm', onclick: setAssistantUrl }, '공용 주소')),
      h('div', { class: 'dlg-actions' },
        h('button', { class: 'btn', onclick: () => dlg.close() }, '취소'),
        h('button', { class: 'btn primary', onclick: () => {
          const m = memo.value.trim();
          if (S.assistantHook) { dlg.close(); sendToAssistant(m); return; }
          const target = picker.get();
          if (!target) return; // 잘못된 링크 — 고치고 다시
          openNow(m, target, dlg);
          dlg.close(); sendToAssistant(m, { target, opened: true });
        } }, S.assistantHook ? '기록 문서에 보내기' : '복사하고 열기'))));
    if (!dlg.open) dlg.showModal();
  }
  async function setAssistantUrl() {
    const v = await promptDialog({ title: '레슨 비서 주소 (Claude 프로젝트 링크)', value: S.assistantUrl || '', placeholder: 'https://claude.ai/project/…' });
    if (v === null) return;
    setSetting('assistantUrl', /^https:\/\//.test(v) ? v : '');
    toast(S.assistantUrl ? '레슨 비서 주소를 저장했어요' : '새 Claude 대화로 열게요');
  }

  // ── 수업 마치기: "저장할까요?" ──
  async function endFlow() {
    const teacherLesson = isTeacher() && app.mode === 'lesson';
    const students = [...app.peers.values()].filter(p => p.role !== 'teacher');
    const dlg = $('#dlg');
    const memo = isTeacher() ? h('textarea', { class: 'input', rows: 2, placeholder: '오늘 수업 메모 (레슨 비서용 · 나만 보여요)' }) : null;
    const tell = teacherLesson && students.length ? h('input', { type: 'checkbox', checked: true }) : null;
    const picker = isTeacher() && !S.assistantHook ? targetPicker() : null;
    const toAsst = isTeacher() ? h('input', { type: 'checkbox', checked: S.assistantOn !== false, onchange: () => { if (picker) picker.el.hidden = !toAsst.checked; saveLbl(); } }) : null;
    if (picker) picker.el.hidden = !toAsst.checked;
    const saveTxt = h('span', {});
    const saveLbl = () => { saveTxt.textContent = toAsst?.checked && !S.assistantHook ? '레슨비서로 보내고 저장하기' : '저장하고 나가기'; };
    saveLbl();
    const status = h('div', { class: 'end-status' });
    const nNotes = noteEntries().length, nFiles = app.doc.getArray('files').length;
    const where = auto() ? `'${dir.name}/RawfiRoom' 폴더` : fsSupported() && dir ? `'${dir.name}' 폴더 (허용 필요)` : 'ZIP 파일 (다운로드)';
    const saveBtn = h('button', { class: 'btn primary', onclick: () => run(true) }, h('span', { html: icon('download', 14) }), saveTxt);
    const skipBtn = h('button', { class: 'btn', onclick: () => run(false) }, '저장 없이 나가기');
    const cancelBtn = h('button', { class: 'btn', onclick: () => dlg.close() }, '취소');
    dlg.replaceChildren(h('div', { class: 'dlg-body' },
      h('h3', {}, '수업을 마칠까요?'),
      h('p', {}, `오늘 수업 기록을 이 기기의 ${where}에 저장할까요?`),
      h('p', { class: 'end-label' }, `📁 ${label()}`),
      h('ul', { class: 'end-list muted small' },
        h('li', {}, `가사노트 ${nNotes}개${!canLead() && app.doc.getMap('notes').size > nNotes ? ` (선생님이 허용하지 않은 ${app.doc.getMap('notes').size - nNotes}개 제외)` : ''}`),
        h('li', {}, `자료·녹화 ${nFiles + localRecs.length}개${app.recorder?.recording() ? ' + 지금 녹화 중인 파일' : ''}`),
        h('li', {}, '악보 필기, 다음 레슨 일정, 수업 타임라인, 소리 설정')),
      dir && !auto() && fsSupported() ? h('button', { class: 'btn sm', onclick: async () => { if (await grant()) dlg.close(), endFlow(); } }, '폴더 접근 허용 (자동 저장)') : null,
      memo, tell ? h('label', { class: 'row tight small' }, tell, '레슨생에게도 "기록 저장" 안내 보내기') : null,
      toAsst ? h('label', { class: 'row tight small' }, toAsst, S.assistantHook ? '레슨 비서 기록 문서에 자동으로 남기기 — 나만' : '레슨 비서(Claude)에 수업 요약 보내기 — 나만') : null,
      picker ? picker.el : null,
      status, h('div', { class: 'dlg-actions' }, cancelBtn, skipBtn, saveBtn)));
    if (!dlg.open) dlg.showModal();

    async function run(save) {
      // 레슨 비서: 버튼을 누른 이 순간에 요약 복사 + 학생 대화방 열기 (팝업 차단·복사 실패 방지)
      let target = null, opened = false;
      if (toAsst?.checked && picker) {
        target = picker.get();
        if (!target) return; // 잘못된 링크 — 고치고 다시 누르기
        openNow(memo?.value.trim() || '', target, dlg);
        opened = true;
      }
      for (const b of [saveBtn, skipBtn, cancelBtn]) b.disabled = true;
      const line = t => status.append(h('div', {}, t));
      if (toAsst) setSetting('assistantOn', !!toAsst.checked);
      if (tell?.checked) app.net.eph({ t: 'lesson-end' });
      if (app.recorder?.recording()) { line('녹화를 마무리하는 중…'); await app.recorder.stop({ silent: true }); }
      await snapshot('수업 종료');
      if (toAsst?.checked) {
        await sendToAssistant(memo?.value.trim() || '', { target, opened });
        line(S.assistantHook ? '✓ 레슨 비서 기록 문서에 남겼어요' : target?.url ? `✓ ${target.name} 학생 레슨 비서 대화방을 열었어요 — 요약이 복사돼 있으니 ⌘V` : '✓ 레슨 비서에 요약을 보냈어요');
      }
      if (!save) return app.leave();
      line('저장하는 중…');
      const r = auto() ? await saveAll({ quiet: true }) : await saveZip();
      if (!r || r.fail.length && !r.ok) {
        line(`✕ 저장 실패: ${r?.fail[0] || '알 수 없는 오류'}`);
        status.append(h('div', { class: 'row tight' }, h('button', { class: 'btn sm', onclick: () => { dlg.close(); } }, '머무르기'), h('button', { class: 'btn sm primary', onclick: () => saveZip() }, 'ZIP으로 다시 받기')));
        cancelBtn.disabled = skipBtn.disabled = false; skipBtn.textContent = '그래도 나가기';
        return;
      }
      line(`✓ ${r.ok}개 저장 완료${r.zip ? ' (다운로드 폴더)' : ' — 파일 크기까지 확인했어요'}${r.fail.length ? ` · ${r.fail.length}개 실패: ${r.fail[0]}` : ''}`);
      if (r.zip) { // 다운로드가 끝나기 전에 페이지를 떠나면 끊길 수 있어 직접 나가게 함
        skipBtn.disabled = false; skipBtn.textContent = '나가기'; skipBtn.onclick = () => app.leave();
      } else setTimeout(() => app.leave(), 1600);
    }
  }
  // 선생님이 수업을 마치면 레슨생에게 저장 안내
  app.net.on('eph', m => {
    const t = m.d?.t;
    if (t === 'lesson-end' || t === 'archive-now') {
      const nm = app.peers.get(m.from)?.name || '선생님', who = nm.endsWith('님') ? nm.slice(0, -1) : nm;
      if (auto()) saveAll();
      else {
        const dlg = $('#dlg');
        dlg.replaceChildren(h('div', { class: 'dlg-body' },
          h('h3', {}, t === 'lesson-end' ? `${who}님이 수업을 마쳤어요` : `${who}님이 수업 기록 저장을 요청했어요`),
          h('p', {}, '오늘 수업 기록(가사노트·필기·자료·녹화·다음 레슨)을 이 기기에 저장할까요?'),
          h('div', { class: 'dlg-actions' },
            h('button', { class: 'btn', onclick: () => dlg.close() }, '나중에'),
            fsSupported() ? h('button', { class: 'btn', onclick: async () => { dlg.close(); if (await pickDir()) saveAll(); } }, '폴더에 저장 (자동)') : null,
            h('button', { class: 'btn primary', onclick: () => { dlg.close(); saveNow(); } }, auto() ? '저장' : 'ZIP으로 저장'))));
        if (!dlg.open) dlg.showModal();
      }
    }
  });

  // ── 자동 저장 시점 ──
  let t1 = null;
  app.doc.on('update', () => { if (!auto()) return; clearTimeout(t1); t1 = setTimeout(() => saveAll({ quiet: true }), 20000); });
  app.doc.getArray('files').observe(() => { if (auto()) setTimeout(() => saveAll({ quiet: true }), 1500); });
  on('recording-done', async ({ blob, name, marks }) => {
    const rec = { blob, name, saved: false };
    localRecs.push(rec);
    if (!auto()) return;
    try {
      await writeFile(['녹화', safe(name)], blob); rec.saved = true;
      if (marks?.length) await writeFile(['녹화', safe(name.replace(/\.[^.]+$/, '') + ' 표시한 순간.txt')], new Blob([marks.map(m => `${Math.floor(m.sec / 60)}:${String(Math.floor(m.sec % 60)).padStart(2, '0')}  ${m.text}`).join('\n') + '\n'], { type: 'text/plain' })); toast(`✓ 녹화 파일을 '${dir.name}/RawfiRoom' 폴더에 저장했어요`); }
    catch (e) { toast('녹화 자동 저장 실패: ' + e.message, { kind: 'warn' }); }
  });
  const track = () => { for (const p of app.peers.values()) seen.set(p.id, p.name); if (app.me?.name) seen.set('me', app.me.name); if (isTeacher()) noteAttendance(); };
  on('peers', track);
  app.net.on('peer-leave', () => { if (auto()) setTimeout(() => saveAll({ quiet: true }), 2000); });
  setInterval(() => { if (auto() && (!last || Date.now() - last > 5 * 60e3)) saveAll({ quiet: true }); }, 60e3);
  on('setting', ({ k }) => { if (k === 'archiveAuto') paint(); });

  btn.onclick = () => {
    const linked = dir && perm === 'granted';
    menu(btn, [
      { title: '수업 기록 → 내 기기' },
      fsSupported() ? (dir
        ? { label: linked ? `이 방 저장 폴더: ${dir.name}` : `'${dir.name}' 폴더 다시 허용`, icon: 'folder', hint: linked ? '바꾸기' : '', onClick: linked ? pickDir : grant }
        : { label: '이 방 저장 폴더 연결 (자동 저장)', icon: 'folder', onClick: pickDir }) : null,
      fsSupported() && !dir && other ? { label: `다른 방에서 쓰던 '${other.name}' 폴더 쓰기`, icon: 'folder', onClick: useOther } : null,
      fsSupported() && dir ? { label: '수업 중 자동 저장', icon: 'check', checked: S.archiveAuto !== false, onClick: () => { setSetting('archiveAuto', S.archiveAuto === false); if (S.archiveAuto !== false && !linked) grant(); paint(); } } : null,
      { label: auto() ? '지금 저장 (확인 포함)' : '지금 ZIP으로 내려받기', icon: 'download', onClick: saveNow },
      auto() ? { label: 'ZIP으로도 내려받기', icon: 'download', onClick: saveZip } : null,
      { label: '백업 기록에서 복원', icon: 'undo', onClick: openBackups },
      isTeacher() && app.mode === 'lesson' ? { label: `이번 수업: ${app.course?.info().week ? app.course.info().week + '주차' : '주차 미정'}`, hint: '바꾸기', icon: 'calendar', onClick: () => setTimeout(() => app.course.pick(), 0) } : null,
      isTeacher() ? { sep: true } : null,
      isTeacher() ? { label: '레슨비서 대화방 열기', hint: '나만', icon: 'link', onClick: openRoomChat } : null,
      isTeacher() ? { label: '레슨 비서에 보내기', hint: '나만', icon: 'share', onClick: assistantDialog } : null,
      isTeacher() ? { label: '학생별 레슨 비서 대화방', hint: '나만', icon: 'users', onClick: () => setTimeout(() => linksDialog(), 0) } : null,
      isTeacher() && app.mode === 'lesson' ? { label: '레슨생 기기에 수업 기록 저장시키기', icon: 'users', disabled: !app.peers.size, onClick: () => { app.net.eph({ t: 'archive-now' }); toast('레슨생 기기에 저장을 요청했어요'); } } : null,
      { sep: true },
      { label: '수업 마치기 (저장 후 나가기)', icon: 'leave', onClick: endFlow },
      { el: h('p', { class: 'menu-note' }, fsSupported()
        ? '방마다 폴더를 한 번 연결하면 가사노트·악보 필기·자료·녹화·다음 레슨이 날짜별 폴더에 자동으로 쌓이고, 저장 후 파일을 다시 읽어 확인해요. 가사노트는 선생님이 허용한 것만 저장돼요.'
        : '이 브라우저는 폴더 자동 저장을 지원하지 않아서 ZIP 한 파일로 저장해요. 맥에서는 Chrome(또는 Dock의 RawfiRoom 앱)을 쓰면 자동 저장돼요.') },
    ], { align: 'right' });
  };
  paint();
  app.archive = { saveAll, saveZip, saveNow, endFlow, snapshot, openBackups, assistantDialog, hookDialog, linksDialog: () => linksDialog() };
}

// ── 압축 없는 ZIP 만들기 (외부 라이브러리 없이, 한글 파일명 UTF-8) ──
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8, c = 0xffffffff) { for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return c; }
async function zip(entries) {
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)), dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate());
  for (const e of entries) {
    const name = enc.encode(e.name);
    const data = e.data instanceof Blob ? new Uint8Array(await e.data.arrayBuffer()) : enc.encode(e.data);
    const crc = (crc32(data) ^ 0xffffffff) >>> 0;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, dt, true); lh.setUint16(12, dd, true); lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
    lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(lh.buffer, name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, dt, true); ch.setUint16(14, dd, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
    ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
    central.push(ch.buffer, name);
    offset += 30 + name.length + data.length;
  }
  const csize = central.reduce((s, p) => s + (p.byteLength ?? p.length), 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, csize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}
