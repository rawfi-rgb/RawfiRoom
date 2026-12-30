// 서버 연결 (WebSocket) + Yjs 공유 문서
// - 참가자 id(cid)를 탭마다 고정 → 서버가 재시작·재배포돼도 같은 id로 돌아와 P2P 통화가 유지돼요.
// - 방 문서를 이 기기(IndexedDB)에도 보관 → 서버 기록이 사라져도 다시 접속하면 자동 복원돼요.
import * as Y from '/vendor/yjs/dist/yjs.mjs'; // 우리 서버에서 (CDN이 막혀도 열리게)
export { Y };

const b64e = u8 => {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
};
const b64d = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const hex = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');

// ── 아주 작은 IndexedDB 키-값 저장소 ──
let dbp = null;
function idb() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('rawfiroom', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
export const kv = {
  async get(k) {
    try { const db = await idb(); return await new Promise(res => { const r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(undefined); }); }
    catch { return undefined; }
  },
  async set(k, v) {
    try { const db = await idb(); await new Promise(res => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = res; }); }
    catch {}
  },
  async keys() {
    try { const db = await idb(); return await new Promise(res => { const r = db.transaction('kv').objectStore('kv').getAllKeys(); r.onsuccess = () => res(r.result.map(String)); r.onerror = () => res([]); }); }
    catch { return []; }
  },
  async del(k) {
    try { const db = await idb(); await new Promise(res => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k); t.oncomplete = res; t.onerror = res; }); }
    catch {}
  },
};

export class Net {
  constructor(roomId, name, hostKey) {
    this.roomId = roomId; this.name = name; this.hostKey = hostKey;
    let cid = null;
    try { cid = sessionStorage.getItem('lr.cid.' + roomId); } catch {}
    if (!/^[a-f0-9]{8}$/.test(cid || '')) { cid = hex(4); try { sessionStorage.setItem('lr.cid.' + roomId, cid); } catch {} }
    this.cid = cid;
    this.boot = hex(6); // 페이지를 열 때마다 새로: 상대가 '새로고침'과 '잠깐 끊김'을 구분
    this.doc = new Y.Doc();
    this.handlers = new Map();
    this.ready = false; this.closed = false; this.retry = 0;
    this.doc.on('update', (u, origin) => {
      if (origin !== 'remote' && origin !== 'cache') this.send({ t: 'y', u: b64e(u) });
      this.saveSoon();
    });
  }

  // 이 기기에 보관해 둔 방 기록을 먼저 불러옴
  async loadCache() {
    const u = await kv.get('ydoc.' + this.roomId);
    if (u) { try { Y.applyUpdate(this.doc, u, 'cache'); } catch {} }
  }
  saveSoon() {
    clearTimeout(this.saveT);
    this.saveT = setTimeout(() => kv.set('ydoc.' + this.roomId, Y.encodeStateAsUpdate(this.doc)), 800);
  }

  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, []);
    this.handlers.get(type).push(fn);
  }
  dispatch(m) { for (const fn of this.handlers.get(m.t) || []) { try { fn(m); } catch (e) { console.error(e); } } }

  connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws?room=${encodeURIComponent(this.roomId)}`);
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(JSON.stringify({ t: 'join', name: this.name, hostKey: this.hostKey, cid: this.cid, boot: this.boot }));
    // 죽은 연결 빨리 감지 (와이파이 전환·노트북 잠자기 후): 응답이 없으면 끊고 바로 재접속
    let lastMsg = performance.now();
    clearInterval(this.hb);
    this.hb = setInterval(() => {
      if (this.ws !== ws || ws.readyState !== 1) return;
      if (performance.now() - lastMsg > 20000) { try { ws.close(); } catch {} ws.onclose?.(); return; }
      ws.send(JSON.stringify({ t: 'ping', ts: Date.now() }));
    }, 7000);
    ws.onmessage = e => {
      lastMsg = performance.now();
      if (typeof e.data !== 'string') { // 비상 연결 데이터: 앞 4바이트 = 보낸 사람 id
        const u = new Uint8Array(e.data);
        const from = Array.from(u.subarray(0, 4), b => b.toString(16).padStart(2, '0')).join('');
        this.dispatch({ t: 'bin', from, data: u.subarray(4) });
        return;
      }
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'welcome') {
        // 서버가 서명된 선생님 키로 바꿔 줌 → 이 기기에 저장 (서버가 잠들어 기록을 잃어도 선생님으로 확인됨)
        if (m.hostKey && this.hostKey) { this.hostKey = m.hostKey; try { localStorage.setItem('lr.host.' + this.roomId, JSON.stringify(m.hostKey)); } catch {} }
        Y.applyUpdate(this.doc, b64d(m.y), 'remote');
        this.ready = true; this.retry = 0;
        // 이 기기가 가진 기록(오프라인 편집·서버 재시작으로 사라진 내용)을 서버에 합침
        this.send({ t: 'y', u: b64e(Y.encodeStateAsUpdate(this.doc)) });
      } else if (m.t === 'y') {
        try { Y.applyUpdate(this.doc, b64d(m.u), 'remote'); } catch (err) { console.warn(err); }
      }
      this.dispatch(m);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      const was = this.ready;
      this.ready = false;
      if (was) this.dispatch({ t: 'disconnected' });
      if (!this.closed) setTimeout(() => this.connect(), Math.min(5000, 800 + this.retry++ * 700));
    };
  }

  send(m) {
    if (this.ready && this.ws?.readyState === 1) this.ws.send(JSON.stringify(m));
  }
  eph(d, to) { this.send({ t: 'eph', d, to }); }
  sendBin(u8) { if (this.ready && this.ws?.readyState === 1 && this.ws.bufferedAmount < 1e6) this.ws.send(u8); }
  close() { this.closed = true; try { this.ws?.close(); } catch {} }
}
