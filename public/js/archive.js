// 수업 기록을 내 기기에 바로 저장
// - Chrome·Edge(맥 Dock 앱 포함): 저장 폴더를 한 번 연결하면 수업 중 자동으로 계속 저장
//     RawfiRoom/2026-12-02 방코드/ 수업 요약.md · 가사노트/ · 악보 필기/ · 자료/ · 녹화/ · 다음 레슨.ics
// - Safari·iPad: [지금 저장]을 누르면 ZIP 한 파일로 내려받기 (파일 앱에 저장)
// - 선생님이 [레슨생 기기에 저장]을 누르면 레슨생 앱이 알아서 저장
// 가사노트는 선생님이 저장을 허용한 노트만 레슨생 기기에 저장돼요.
import { app, $, h, icon, on, toast, menu, download, setSetting, isTeacher, canLead, fmtBytes } from './util.js';
import { kv } from './net.js';

const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const safe = s => String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '_').trim().slice(0, 120) || '이름없음';
const fsSupported = () => 'showDirectoryPicker' in window;

export function initArchive() {
  const S = app.settings;
  const btn = $('#btnArchive');
  let dir = null, perm = 'none', busy = false, saved = new Set(), last = null;
  const seen = new Map(); // 오늘 함께한 사람들 (요약용)

  const paint = () => {
    const on_ = !!dir && perm === 'granted' && S.archiveAuto !== false;
    btn.classList.toggle('archiving', on_);
    btn.replaceChildren(h('span', { html: icon(on_ ? 'check' : 'download', 16) }), h('span', { class: 'hide-narrow' }, '수업 기록'));
    btn.title = on_ ? `수업 기록 자동 저장 중 → ${dir.name}` : '수업 기록을 내 기기에 저장';
  };

  (async () => {
    saved = new Set((await kv.get(`archived.${app.roomId}.${today()}`)) || []);
    dir = (await kv.get('archiveDir')) || null;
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
    if (perm === 'granted') { toast(`'${dir.name}' 폴더에 수업 기록을 자동으로 저장해요`); saveAll(); }
    return perm === 'granted';
  }
  async function pickDir() {
    try {
      dir = await window.showDirectoryPicker({ id: 'rawfiroom', mode: 'readwrite', startIn: 'documents' });
      perm = 'granted';
      await kv.set('archiveDir', dir);
      setSetting('archiveAuto', true);
      paint();
      toast(`'${dir.name}' 폴더에 연결했어요. 이제 수업 기록이 자동으로 저장돼요`);
      saveAll();
    } catch (e) { if (e.name !== 'AbortError') toast('폴더를 연결할 수 없어요: ' + e.message, { kind: 'warn' }); }
  }
  const auto = () => dir && perm === 'granted' && S.archiveAuto !== false;

  // ── 저장할 내용 모으기 ──
  function noteEntries() {
    const out = [], notes = app.doc.getMap('notes');
    for (const m of notes.values()) {
      if (!(canLead() || m.get('allowSave'))) continue;
      const title = m.get('title') || '노트', text = m.get('text')?.toString() || '';
      out.push({ path: ['가사노트', safe(m.get('folder') || '가사'), safe(title) + '.txt'], data: `${title}\n\n${text}\n` });
    }
    return out;
  }
  function summary() {
    const lessons = [...app.doc.getMap('lessons').values()].filter(l => l.status === 'confirmed' && new Date(l.start) > Date.now()).sort((a, b) => new Date(a.start) - new Date(b.start));
    const files = app.doc.getArray('files').toArray();
    const notes = [...app.doc.getMap('notes').values()];
    const L = [`# RawfiRoom 수업 기록 — ${today()}`, '', `- 방: ${app.roomId} (${location.origin}/r/${app.roomId})`, `- 저장한 사람: ${app.me?.name || ''}`,
      `- 함께한 사람: ${[...seen.values()].join(', ') || '-'}`, `- 마지막 저장: ${new Date().toLocaleString('ko-KR')}`, ''];
    L.push('## 다음 레슨', ...(lessons.length ? lessons.map(l => `- ${new Date(l.start).toLocaleString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' })} · ${l.title}${l.memo ? ` — ${l.memo}` : ''}`) : ['- (아직 없음)']), '');
    L.push('## 가사노트', ...(notes.length ? notes.map(m => `- ${m.get('folder') || '가사'} / ${m.get('title') || '노트'}${canLead() || m.get('allowSave') ? '' : ' (선생님이 저장을 허용하지 않음)'}`) : ['- (없음)']), '');
    L.push('## 자료함', ...(files.length ? files.map(f => `- ${f.name} (${fmtBytes(f.size || 0)}) · ${f.byName}`) : ['- (없음)']), '');
    return L.join('\n');
  }

  // ── 폴더에 쓰기 ──
  async function dirFor(parts) {
    let d = await (await dir.getDirectoryHandle('RawfiRoom', { create: true })).getDirectoryHandle(safe(`${today()} ${app.roomId}`), { create: true });
    for (const p of parts) d = await d.getDirectoryHandle(p, { create: true });
    return d;
  }
  async function writeFile(path, data) {
    const d = await dirFor(path.slice(0, -1));
    const fh = await d.getFileHandle(path[path.length - 1], { create: true });
    const w = await fh.createWritable();
    if (data instanceof Response) await data.body.pipeTo(w);
    else { await w.write(data); await w.close(); }
  }
  async function saveFileRecord(f) {
    if (saved.has(f.id)) return;
    const res = await fetch(f.url);
    if (!res.ok) throw new Error('서버에 파일이 없어요');
    const isRec = /^RawfiRoom-\d/.test(f.name);
    await writeFile([isRec ? '녹화' : '자료', safe(f.name)], res);
    saved.add(f.id);
    kv.set(`archived.${app.roomId}.${today()}`, [...saved]);
  }

  async function saveAll({ quiet = false } = {}) {
    if (!auto()) return false;
    if (busy) { pending = true; return true; }
    busy = true;
    try {
      await writeFile(['수업 요약.md'], summary());
      for (const n of noteEntries()) await writeFile(n.path, n.data);
      const pages = await app.scoreExport?.().catch(() => []) || [];
      for (const p of pages) await writeFile(['악보 필기', safe(p.name)], p.blob);
      const cal = await fetch(`/api/cal/${app.roomId}.ics`).then(r => r.ok ? r.text() : null).catch(() => null);
      if (cal && cal.includes('BEGIN:VEVENT')) await writeFile(['다음 레슨.ics'], cal);
      let fail = 0;
      for (const f of app.doc.getArray('files').toArray()) { try { await saveFileRecord(f); } catch { fail++; } }
      last = Date.now();
      if (!quiet) toast(`수업 기록을 '${dir.name}/RawfiRoom' 폴더에 저장했어요${fail ? ` (서버에서 사라진 파일 ${fail}개 제외)` : ''}`);
    } catch (e) {
      if (e.name === 'NotAllowedError') { perm = 'prompt'; paint(); }
      toast('수업 기록 저장 실패: ' + e.message, { kind: 'warn' });
    } finally { busy = false; }
    if (pending) { pending = false; setTimeout(() => saveAll({ quiet: true }), 1000); }
    return true;
  }
  let pending = false;

  // ── ZIP으로 내려받기 (Safari·iPad 등) ──
  async function saveZip() {
    const t = toast('수업 기록을 묶는 중…', { timeout: 0 });
    try {
      const base = safe(`RawfiRoom ${today()} ${app.roomId}`);
      const entries = [{ name: `${base}/수업 요약.md`, data: summary() }];
      for (const n of noteEntries()) entries.push({ name: [base, ...n.path].join('/'), data: n.data });
      for (const p of (await app.scoreExport?.().catch(() => []) || [])) entries.push({ name: `${base}/악보 필기/${safe(p.name)}`, data: p.blob });
      const cal = await fetch(`/api/cal/${app.roomId}.ics`).then(r => r.ok ? r.text() : null).catch(() => null);
      if (cal && cal.includes('BEGIN:VEVENT')) entries.push({ name: `${base}/다음 레슨.ics`, data: cal });
      let total = 0;
      for (const f of app.doc.getArray('files').toArray()) {
        if (total + (f.size || 0) > 1.5 * 1024 ** 3) continue; // 너무 크면 제외 (브라우저 메모리)
        const b = await fetch(f.url).then(r => r.ok ? r.blob() : null).catch(() => null);
        if (b) { total += b.size; entries.push({ name: `${base}/${/^RawfiRoom-\d/.test(f.name) ? '녹화' : '자료'}/${safe(f.name)}`, data: b }); }
      }
      download(`${base}.zip`, await zip(entries), 'application/zip');
      toast('수업 기록 ZIP을 내려받았어요 (iPad는 파일 앱 › 다운로드)');
    } catch (e) { toast('묶기 실패: ' + e.message, { kind: 'warn' }); }
    t.remove();
  }
  const saveNow = () => (auto() ? saveAll() : saveZip());

  // ── 자동 저장 시점 ──
  let t1 = null;
  app.doc.on('update', () => { if (!auto()) return; clearTimeout(t1); t1 = setTimeout(() => saveAll({ quiet: true }), 20000); });
  app.doc.getArray('files').observe(() => { if (auto()) setTimeout(() => saveAll({ quiet: true }), 1500); });
  on('recording-done', async ({ blob, name }) => {
    if (!auto()) return;
    try { await writeFile(['녹화', safe(name)], blob); toast(`녹화 파일을 '${dir.name}/RawfiRoom' 폴더에 자동 저장했어요`); }
    catch (e) { toast('녹화 자동 저장 실패: ' + e.message, { kind: 'warn' }); }
  });
  const track = () => { for (const p of app.peers.values()) seen.set(p.id, p.name); if (app.me?.name) seen.set('me', app.me.name); };
  on('peers', track);
  app.net.on('peer-leave', () => { if (auto()) setTimeout(() => saveAll({ quiet: true }), 2000); }); // 상대가 나가면(수업 끝) 정리 저장
  app.net.on('eph', m => {
    if (m.d?.t !== 'archive-now') return;
    if (auto()) saveAll();
    else toast(`${app.peers.get(m.from)?.name || '선생님'}님이 수업 기록 저장을 요청했어요`, { timeout: 0, actions: [{ label: '내 기기에 저장', fn: saveNow }] });
  });
  setInterval(() => { if (auto() && (!last || Date.now() - last > 5 * 60e3)) saveAll({ quiet: true }); }, 60e3);
  on('setting', ({ k }) => { if (k === 'archiveAuto') paint(); });

  btn.onclick = () => {
    const linked = dir && perm === 'granted';
    menu(btn, [
      { title: '수업 기록 → 내 기기' },
      fsSupported() ? (dir
        ? { label: linked ? `저장 폴더: ${dir.name}` : `'${dir.name}' 폴더 다시 허용`, icon: 'folder', hint: linked ? '바꾸기' : '', onClick: linked ? pickDir : grant }
        : { label: '저장 폴더 연결 (자동 저장)', icon: 'folder', onClick: pickDir }) : null,
      fsSupported() && dir ? { label: '수업 중 자동 저장', icon: 'check', checked: S.archiveAuto !== false, onClick: () => { setSetting('archiveAuto', S.archiveAuto === false); if (S.archiveAuto !== false && !linked) grant(); paint(); } } : null,
      { label: auto() ? '지금 저장' : '지금 ZIP으로 내려받기', icon: 'download', onClick: saveNow },
      auto() ? { label: 'ZIP으로도 내려받기', icon: 'download', onClick: saveZip } : null,
      isTeacher() && app.mode === 'lesson' ? { sep: true } : null,
      isTeacher() && app.mode === 'lesson' ? { label: '레슨생 기기에 수업 기록 저장시키기', icon: 'users', disabled: !app.peers.size, onClick: () => { app.net.eph({ t: 'archive-now' }); toast('레슨생 기기에 저장을 요청했어요'); } } : null,
      { sep: true },
      { el: h('p', { class: 'menu-note' }, fsSupported()
        ? '폴더를 한 번 연결하면 가사노트·악보 필기·자료·녹화·다음 레슨 일정이 날짜별 폴더에 자동으로 쌓여요. 가사노트는 선생님이 저장을 허용한 것만 저장돼요.'
        : '이 브라우저는 폴더 자동 저장을 지원하지 않아서 ZIP 한 파일로 저장해요. 맥에서는 Chrome(또는 Dock의 RawfiRoom 앱)을 쓰면 자동 저장돼요.') },
    ], { align: 'right' });
  };
  paint();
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
