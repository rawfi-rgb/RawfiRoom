// RawfiRoom 서버: 정적 파일 + WebRTC 시그널링 + Yjs 실시간 동기화 + 원본(무손실) 파일 보관
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import * as Y from 'yjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const PORT = Number(process.env.PORT) || 8787;
const MAX_UPLOAD = 2 * 1024 ** 3; // 2GB (Logic 바운스 WAV/AIFF 원본)

fs.mkdirSync(path.join(DATA, 'rooms'), { recursive: true });
fs.mkdirSync(path.join(DATA, 'files'), { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.heic': 'image/heic',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.wav': 'audio/wav', '.aif': 'audio/aiff', '.aiff': 'audio/aiff', '.flac': 'audio/flac', '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4', '.caf': 'audio/x-caf', '.mid': 'audio/midi', '.midi': 'audio/midi',
  '.zip': 'application/zip', '.xml': 'application/xml', '.musicxml': 'application/vnd.recordare.musicxml+xml',
};

// 브라우저용 Yjs: 'lib0/…' 같은 패키지 이름 import를 /vendor/lib0/… 경로로 바꿔서 그대로 제공
// (import map 없이도 돼서 오래된 iPad Safari에서도 동작)
const LIB0_EXPORTS = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', 'lib0', 'package.json'), 'utf8')).exports || {}; } catch { return {}; } })();
const pickExport = e => typeof e === 'string' ? e : e && pickExport(e.browser || e.module || e.import || e.default);
const vendorCache = new Map();
async function vendorSource(fp) {
  if (vendorCache.has(fp)) return vendorCache.get(fp);
  let src;
  try { src = await fsp.readFile(fp, 'utf8'); } catch { return null; }
  src = src.replace(/(^|\n)(\s*(?:import|export)\s[^;]*?from\s*|\s*import\s*)(['"])lib0\/([a-z0-9-]+)\3/g, (all, nl, pre, q, name) => {
    const t = pickExport(LIB0_EXPORTS['./' + name]);
    return t ? `${nl}${pre}${q}/vendor/lib0/${t.replace(/^\.\//, '')}${q}` : all;
  });
  vendorCache.set(fp, src);
  return src;
}

const ROOM_RE = /^[a-z0-9]{3,10}(-[a-z0-9]{3,10}){0,3}$/;
const rooms = new Map();

function roomPaths(id) {
  return { bin: path.join(DATA, 'rooms', id + '.bin'), meta: path.join(DATA, 'rooms', id + '.json') };
}

function getRoom(id) {
  let r = rooms.get(id);
  if (r) return r;
  const p = roomPaths(id);
  const doc = new Y.Doc();
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(p.meta, 'utf8')); } catch {}
  try { Y.applyUpdate(doc, fs.readFileSync(p.bin)); } catch {}
  r = { id, doc, hostKey: meta.hostKey || null, created: meta.created || Date.now(), clients: new Map(), timer: null };
  rooms.set(id, r);
  return r;
}

function persist(room) {
  clearTimeout(room.timer);
  room.timer = setTimeout(() => {
    const p = roomPaths(room.id);
    fs.writeFile(p.bin, Y.encodeStateAsUpdate(room.doc), () => {});
    fs.writeFile(p.meta, JSON.stringify({ hostKey: room.hostKey, created: room.created }), () => {});
  }, 800);
}

// ── 선생님 키 ──
// Render 무료 서버는 잠들거나 다시 배포되면 data/가 지워져서, 예전엔 그 뒤 '아무 키(#t=…)'로 먼저 들어온 사람이
// 선생님이 됐어요. HOST_SECRET(Render 환경 변수)이 있으면 선생님 키를 방 코드에서 서명으로 만들어서,
// 서버가 아무것도 기억하지 못해도 진짜 선생님 키인지 확인할 수 있어요.
const HOST_SECRET = process.env.HOST_SECRET || '';
const CODE_ABC = 'abcdefghijkmnopqrstuvwxyz';
const hmac = s => crypto.createHmac('sha256', HOST_SECRET).update(s).digest();
const hostKeyFor = id => hmac('host:' + id).toString('base64url').slice(0, 32);
// 새 방 코드의 마지막 3글자 = 앞부분의 서명 → 서버가 기록을 잃어도 '서명된 방'인지 알 수 있음 (서명된 방은 먼저 온 사람에게 선생님을 주지 않음)
const codeSig = head => Array.from(hmac('code:' + head).subarray(0, 3), b => CODE_ABC[b % CODE_ABC.length]).join('');
const isSignedRoom = id => !!HOST_SECRET && /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(id) && codeSig(id.slice(0, 8)) === id.slice(9);
const sameKey = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

function newRoomCode() {
  const pick = n => Array.from(crypto.randomBytes(n), b => CODE_ABC[b % CODE_ABC.length]).join('');
  const head = `${pick(3)}-${pick(4)}`;
  return `${head}-${HOST_SECRET ? codeSig(head) : pick(3)}`;
}

// ICE 서버: STUN + (설정돼 있으면) TURN 중계.
// TURN은 학교·회사 와이파이처럼 직접 연결(UDP)이 막힌 곳에서도 443 포트(TLS)로 통과시켜 줘요.
// Render 환경 변수 중 하나만 넣으면 자동으로 켜져요:
//   - Cloudflare (무료 월 1TB): CF_TURN_KEY_ID + CF_TURN_API_TOKEN
//   - Metered (무료 월 20GB):   METERED_DOMAIN(예: rawfi.metered.live) + METERED_API_KEY
//   - 직접 운영:                 TURN_URL(쉼표로 여러 개) + TURN_USER + TURN_PASS
const STUN = { urls: (process.env.STUN_URLS || 'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302,stun:stun.cloudflare.com:3478').split(',') };
let turnCache = { at: 0, list: [] };
async function fetchTurn() {
  const E = process.env;
  try {
    if (E.CF_TURN_KEY_ID && E.CF_TURN_API_TOKEN) {
      const base = `https://rtc.live.cloudflare.com/v1/turn/keys/${E.CF_TURN_KEY_ID}/credentials`;
      for (const ep of ['generate-ice-servers', 'generate']) {
        const r = await fetch(`${base}/${ep}`, { method: 'POST', headers: { Authorization: `Bearer ${E.CF_TURN_API_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttl: 86400 }) });
        if (!r.ok) continue;
        const j = await r.json();
        const ice = Array.isArray(j.iceServers) ? j.iceServers : j.iceServers ? [j.iceServers] : [];
        if (ice.length) return ice;
      }
    }
    if (E.METERED_DOMAIN && E.METERED_API_KEY) {
      const r = await fetch(`https://${E.METERED_DOMAIN}/api/v1/turn/credentials?apiKey=${encodeURIComponent(E.METERED_API_KEY)}`);
      if (r.ok) { const j = await r.json(); if (Array.isArray(j) && j.length) return j; }
    }
  } catch (e) { console.warn('turn', e.message); }
  if (E.TURN_URL) return [{ urls: E.TURN_URL.split(','), username: E.TURN_USER || '', credential: E.TURN_PASS || '' }];
  return [];
}
async function iceServers() {
  if (Date.now() - turnCache.at > 3600e3 || !turnCache.list.length && Date.now() - turnCache.at > 60e3) turnCache = { at: Date.now(), list: await fetchTurn() };
  return [STUN, ...turnCache.list];
}

function json(res, obj, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function notFound(res) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not found'); }

async function serveFile(req, res, fp, download = false) {
  let st;
  try { st = await fsp.stat(fp); } catch { return notFound(res); }
  if (!st.isFile()) return notFound(res);
  const ext = path.extname(fp).toLowerCase();
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Cache-Control': fp.startsWith(PUBLIC) ? 'no-cache' : 'private, max-age=86400',
  };
  if (download) {
    const name = path.basename(fp).replace(/^[a-f0-9]+__/, '');
    const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
    headers['Content-Disposition'] = `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
  }
  const range = req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range);
  if (range) {
    let start = range[1] ? +range[1] : 0;
    let end = range[2] ? +range[2] : st.size - 1;
    if (!range[1] && range[2]) { start = Math.max(0, st.size - +range[2]); end = st.size - 1; }
    if (start > end || end >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
    return fs.createReadStream(fp, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'Content-Length': st.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(fp).pipe(res);
}

function handleUpload(req, res, url) {
  const room = url.searchParams.get('room') || '';
  if (!ROOM_RE.test(room)) return json(res, { error: 'bad room' }, 400);
  const len = +req.headers['content-length'] || 0;
  if (len > MAX_UPLOAD) return json(res, { error: '파일이 너무 큽니다 (최대 2GB)' }, 413);
  const name = (url.searchParams.get('name') || 'file').normalize('NFC')
    .replace(/[/\\:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '_').slice(-150) || 'file';
  const id = crypto.randomBytes(6).toString('hex');
  const dir = path.join(DATA, 'files', room);
  fs.mkdirSync(dir, { recursive: true });
  const fname = `${id}__${name}`;
  const fp = path.join(dir, fname);
  const out = fs.createWriteStream(fp);
  let size = 0, aborted = false;
  req.on('data', c => {
    size += c.length;
    if (size > MAX_UPLOAD && !aborted) { aborted = true; req.destroy(); out.destroy(); fs.unlink(fp, () => {}); }
  });
  req.on('aborted', () => { aborted = true; out.destroy(); fs.unlink(fp, () => {}); });
  req.pipe(out);
  out.on('finish', () => { if (!aborted) json(res, { id, name, size, url: `/files/${room}/${encodeURIComponent(fname)}` }); });
  out.on('error', () => { if (!res.headersSent) json(res, { error: 'write failed' }, 500); });
}

function icsEscape(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
function icsDate(d) { return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); }

function vevent(l, id, link) {
  const start = new Date(l.start);
  const end = new Date(start.getTime() + (l.dur || 60) * 60000);
  return [
    'BEGIN:VEVENT', `UID:${id}@rawfiroom`, `DTSTAMP:${icsDate(new Date(l.ts || Date.now()))}`,
    `DTSTART:${icsDate(start)}`, `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsEscape(l.title || '레슨')}`,
    `DESCRIPTION:${icsEscape((l.memo ? l.memo + '\n\n' : '') + 'RawfiRoom 입장 링크: ' + link)}`,
    `LOCATION:${icsEscape(link)}`, `URL:${link}`,
    'BEGIN:VALARM', 'TRIGGER:-PT30M', 'ACTION:DISPLAY', 'DESCRIPTION:30분 후 레슨', 'END:VALARM',
    'END:VEVENT',
  ];
}
const baseUrl = req => `${req.headers['x-forwarded-proto'] || (req.socket.encrypted ? 'https' : 'http')}://${req.headers.host}`;

// 캘린더 구독(webcal): 이 방에서 확정된 레슨 전체. 한 번 구독하면 새 레슨이 캘린더에 자동으로 들어감
function handleCalFeed(req, res, roomId) {
  // 서버가 재시작돼 기록이 아직 복원되지 않았으면(참가자가 다시 접속하면 복원됨) 빈 캘린더 대신 503
  // → 캘린더 앱은 오류일 때 기존 일정을 그대로 유지해서 레슨이 사라지지 않음
  if (!fs.existsSync(roomPaths(roomId).bin) && !rooms.get(roomId)?.clients.size) {
    res.writeHead(503, { 'Retry-After': '900', 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('room not loaded yet');
  }
  const room = getRoom(roomId);
  const link = `${baseUrl(req)}/r/${roomId}`;
  const events = [];
  for (const [id, l] of room.doc.getMap('lessons').entries()) if (l && l.status === 'confirmed') events.push(...vevent(l, id, link));
  const body = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//RawfiRoom//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:RawfiRoom 레슨 (${roomId})`, 'X-WR-TIMEZONE:Asia/Seoul',
    'REFRESH-INTERVAL;VALUE=DURATION:PT15M', 'X-PUBLISHED-TTL:PT15M', ...events, 'END:VCALENDAR', ''].join('\r\n');
  res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function handleIcs(req, res, roomId, lessonId) {
  const room = getRoom(roomId);
  const l = room.doc.getMap('lessons').get(lessonId);
  if (!l) return notFound(res);
  const proto = req.headers['x-forwarded-proto'] || (req.socket.encrypted ? 'https' : 'http');
  const link = `${proto}://${req.headers.host}/r/${roomId}`;
  const start = new Date(l.start);
  const end = new Date(start.getTime() + (l.dur || 60) * 60000);
  const body = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//RawfiRoom//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${lessonId}@rawfiroom`, `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(start)}`, `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsEscape(l.title || '레슨')}`,
    `DESCRIPTION:${icsEscape((l.memo ? l.memo + '\n\n' : '') + 'RawfiRoom 입장 링크: ' + link)}`,
    `LOCATION:${icsEscape(link)}`, `URL:${link}`,
    'BEGIN:VALARM', 'TRIGGER:-PT30M', 'ACTION:DISPLAY', 'DESCRIPTION:30분 후 레슨', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n');
  res.writeHead(200, {
    'Content-Type': 'text/calendar; charset=utf-8',
    'Content-Disposition': `inline; filename="lesson-${lessonId}.ics"`,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let p;
    try { p = decodeURIComponent(url.pathname); } catch { return notFound(res); }
    let m;

    if (req.method === 'POST' && p === '/api/rooms') {
      let code;
      do { code = newRoomCode(); } while (rooms.has(code) || fs.existsSync(roomPaths(code).meta));
      const room = getRoom(code);
      room.hostKey = HOST_SECRET ? hostKeyFor(code) : crypto.randomBytes(16).toString('hex');
      persist(room);
      return json(res, { room: code, hostKey: room.hostKey });
    }
    if (p === '/api/config') { const ice = await iceServers(); return json(res, { iceServers: ice, turn: ice.length > 1, hostSigned: !!HOST_SECRET }); }
    if ((m = p.match(/^\/api\/rooms\/([a-z0-9-]+)$/)) && ROOM_RE.test(m[1])) {
      const r = getRoom(m[1]);
      // 다음 확정 레슨 (처음 화면 방 목록에 '다음 수업' 표시용)
      let next = null;
      for (const l of r.doc.getMap('lessons').values()) {
        if (l?.status !== 'confirmed' || new Date(l.start) < Date.now() - 3600e3) continue;
        if (!next || new Date(l.start) < new Date(next.start)) next = { start: l.start, title: l.title, dur: l.dur };
      }
      return json(res, { mode: r.doc.getMap('room').get('mode') || 'lesson', online: r.clients.size, next });
    }
    if (req.method === 'POST' && p === '/api/upload') return handleUpload(req, res, url);
    if ((m = p.match(/^\/api\/cal\/([a-z0-9-]+)\.ics$/)) && ROOM_RE.test(m[1])) return handleCalFeed(req, res, m[1]);
    if ((m = p.match(/^\/api\/ics\/([a-z0-9-]+)\/([a-z0-9]+)\.ics$/)) && ROOM_RE.test(m[1])) return handleIcs(req, res, m[1], m[2]);
    if ((m = p.match(/^\/files\/([a-z0-9-]+)\/([a-f0-9]+__[^/]+)$/)) && ROOM_RE.test(m[1])) {
      return serveFile(req, res, path.join(DATA, 'files', m[1], m[2]), url.searchParams.has('dl'));
    }
    // Yjs를 우리 서버에서 직접 (jsDelivr가 막힌 학교·회사 네트워크에서도 앱이 열리게)
    if ((m = p.match(/^\/vendor\/(yjs|lib0)\/(.+)$/))) {
      const base = path.join(ROOT, 'node_modules', m[1]);
      const fp = path.join(base, path.normalize(m[2]));
      if (!fp.startsWith(base + path.sep) || !/\.m?js$/.test(fp)) return notFound(res);
      const src = await vendorSource(fp);
      if (src == null) return notFound(res);
      res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'public, max-age=86400' });
      return res.end(src);
    }
    if (p === '/' || /^\/r\/[a-z0-9-]+\/?$/.test(p)) return serveFile(req, res, path.join(PUBLIC, 'index.html'));
    const fp = path.join(PUBLIC, path.normalize(p));
    if (!fp.startsWith(PUBLIC + path.sep)) return notFound(res);
    return serveFile(req, res, fp);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) { res.writeHead(500); res.end('error'); }
  }
});

// ── WebSocket: 시그널링 + 동기화 ─────────────────────────────
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 32 * 1024 * 1024 });
const send = (ws, obj) => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); };
const broadcast = (room, obj, exceptId) => {
  const s = JSON.stringify(obj);
  for (const [id, c] of room.clients) if (id !== exceptId && c.ws.readyState === 1) c.ws.send(s);
};

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const roomId = url.searchParams.get('room') || '';
  if (!ROOM_RE.test(roomId)) return ws.close(1008, 'bad room');
  const room = getRoom(roomId);
  let id = crypto.randomBytes(4).toString('hex');
  let me = null;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw, isBinary) => {
    // 비상 연결(직접 연결이 막힌 네트워크): 소리·영상 조각을 같은 방 사람들에게 그대로 전달
    if (isBinary) {
      if (!me || raw.length > 96 * 1024) return;
      const out = Buffer.concat([Buffer.from(id, 'hex'), raw]);
      for (const [cid, c] of room.clients) if (cid !== id && c.ws.readyState === 1 && c.ws.bufferedAmount < 2e6) c.ws.send(out, { binary: true });
      return;
    }
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'join' && !me) {
      // 클라이언트가 고른 id(cid)를 재사용 → 재접속해도 상대 쪽 P2P 연결을 그대로 유지
      if (typeof m.cid === 'string' && /^[a-f0-9]{8}$/.test(m.cid)) id = m.cid;
      const boot = typeof m.boot === 'string' ? m.boot.slice(0, 16) : '';
      const prev = room.clients.get(id);
      const fresh = !!prev && prev.boot !== boot; // 페이지를 새로 연 경우 → 상대가 연결을 새로 만들어야 함 (서버 재시작 후엔 클라이언트가 boot로 판단)
      if (prev) { prev.replaced = true; try { prev.ws.terminate(); } catch {} room.clients.delete(id); }
      let role = 'student', upgrade = null;
      const key = typeof m.hostKey === 'string' ? m.hostKey.slice(0, 128) : '';
      if (key) {
        const signed = HOST_SECRET ? hostKeyFor(roomId) : null;
        // room.hostKey: 예전 방식(서명 없는) 키 자리. 서명된 키는 저장하지 않아도 매번 계산해서 확인
        const legacy = room.hostKey && !(signed && sameKey(room.hostKey, signed)) ? room.hostKey : null;
        if (signed && sameKey(key, signed)) role = 'teacher';
        else if (legacy) { if (sameKey(legacy, key)) role = 'teacher'; }
        else if (!isSignedRoom(roomId)) {
          // 예전 방식 방(서명 없는 방 코드)인데 서버가 예전 키 기록을 잃은 경우: 예전처럼 처음 온 키를 받아들임
          // (서명된 새 방은 이 경우가 없어요 — 아무 키나 붙인 링크로는 선생님이 될 수 없음)
          room.hostKey = key; persist(room); role = 'teacher';
        }
        if (role === 'teacher' && signed && !sameKey(key, signed)) upgrade = signed; // 서명된 키로 바꿔 줌 → 다음부터는 서버가 잊어도 확인 가능
      }
      me = { ws, id, boot, name: String(m.name || '게스트').slice(0, 40), role };
      const peers = [...room.clients.values()].map(c => ({ id: c.id, name: c.name, role: c.role, boot: c.boot }));
      room.clients.set(id, me);
      send(ws, { t: 'welcome', id, role, peers, hostKey: upgrade || undefined, y: Buffer.from(Y.encodeStateAsUpdate(room.doc)).toString('base64') });
      broadcast(room, { t: 'peer-join', id, name: me.name, role, boot, rejoin: !!prev, fresh }, id);
      return;
    }
    if (!me) return;
    switch (m.t) {
      case 'signal': {
        const to = room.clients.get(m.to);
        if (to) send(to.ws, { t: 'signal', from: id, data: m.data });
        break;
      }
      case 'y': {
        try {
          Y.applyUpdate(room.doc, Buffer.from(m.u, 'base64'));
          broadcast(room, { t: 'y', u: m.u }, id);
          persist(room);
        } catch (e) { console.warn('bad y update', e.message); }
        break;
      }
      case 'eph': {
        const msg = { t: 'eph', from: id, d: m.d };
        if (m.to) { const to = room.clients.get(m.to); if (to) send(to.ws, msg); }
        else broadcast(room, msg, id);
        break;
      }
      case 'ping': send(ws, { t: 'pong', ts: m.ts }); break;
    }
  });

  ws.on('close', () => {
    if (!me || me.replaced || room.clients.get(id) !== me) return;
    room.clients.delete(id);
    broadcast(room, { t: 'peer-leave', id });
  });
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  }
}, 25000);

// 예기치 못한 오류로 서버 전체가 죽어 수업이 끊기지 않게
process.on('uncaughtException', e => console.error('uncaught', e));
process.on('unhandledRejection', e => console.error('unhandled', e));

server.listen(PORT, () => {
  console.log(`\n  🎹 RawfiRoom 서버 실행 중 → http://localhost:${PORT}\n`);
});
