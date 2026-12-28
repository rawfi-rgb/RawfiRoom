// 자료함: Logic 바운스(WAV/AIFF), MIDI, 악보 등 원본 파일을 무손실 그대로 주고받기
import { app, h, icon, fmtBytes, fmtWhen, uid, toast, isTeacher, confirmDialog, emit, canLead } from './util.js';
import { openRecording } from './recorder.js';
import { kv } from './net.js';

// 내가 올린 파일 원본을 기억해 둠 → 서버가 재시작돼 파일이 지워져도 상대가 요청하면 자동으로 다시 올려줌
export const sentFiles = new Map();
// 무료 서버는 잠들거나 다시 배포되면 올린 파일이 지워져요. 그래서 보낸 사람·받은 사람 기기(IndexedDB)에도
// 사본을 둬서, 페이지를 새로 열어도 그 기기가 방에 들어오면 지워진 파일을 다시 올려 줘요.
// 한 파일 300MB까지, 기기 전체 1GB까지 (오래된 것부터 지움)
const CACHE_FILE_MAX = 300e6, CACHE_TOTAL_MAX = 1e9, CACHE_IDX = 'filecache.index';
async function rememberFile(url, blob, name) {
  sentFiles.set(url, blob);
  if (!blob || blob.size > CACHE_FILE_MAX) return;
  try {
    const file = blob instanceof File ? blob : new File([blob], name || 'file', { type: blob.type });
    let idx = ((await kv.get(CACHE_IDX)) || []).filter(x => x.url !== url);
    idx.push({ url, size: file.size, ts: Date.now() });
    let total = idx.reduce((n, x) => n + x.size, 0);
    while (total > CACHE_TOTAL_MAX && idx.length > 1) { const old = idx.shift(); total -= old.size; await kv.del('file.' + old.url); }
    await kv.set('file.' + url, file);
    await kv.set(CACHE_IDX, idx);
  } catch {}
}
async function localFile(url) {
  if (sentFiles.has(url)) return sentFiles.get(url);
  const f = await kv.get('file.' + url);
  if (f) sentFiles.set(url, f);
  return f || null;
}
// 지워진 파일을 내 사본으로 다시 올리고 자료함 주소를 바꿈 (여러 기기가 동시에 올리지 않게 바로 전에 다시 확인)
async function reupload(oldUrl, file) {
  const arr = app.doc.getArray('files');
  if (!arr.toArray().some(f => f.url === oldUrl)) return null; // 이미 누가 다시 올림
  const info = await uploadFile(file);
  app.doc.transact(() => arr.toArray().forEach((f, i) => { if (f.url === oldUrl) { arr.delete(i, 1); arr.insert(i, [{ ...f, url: info.url }]); } }));
  return info.url;
}

// 방을 나가지 않고 내려받기: 페이지 이동 없이 받아서 저장 (서버에서 지워졌으면 보낸 사람에게 다시 요청)
const reshareWait = new Map();
export async function saveUrl(url, name, { retried = false } = {}) {
  url = url.replace(/\?dl=1$/, '');
  name = name || decodeURIComponent(url.split('/').pop()).replace(/^[a-f0-9]+__/, '');
  const t = toast(`'${name}' 받는 중…`, { timeout: 0 });
  const msg = t.querySelector('.toast-msg');
  try {
    const res = await fetch(url);
    if (res.status === 404) {
      t.remove();
      if (retried) return toast(`'${name}'을(를) 받을 수 없어요. 보낸 사람에게 다시 공유해 달라고 해 주세요.`, { kind: 'warn', timeout: 9000 });
      const mine = await localFile(url);
      if (mine) { saveBlob(mine, name); reupload(url, mine).catch(() => {}); return; }
      if (!app.peers.size) return toast(`서버가 재시작되어 '${name}'이(가) 지워졌어요. 보낸 사람이 들어오면 다시 받을 수 있어요.`, { kind: 'warn', timeout: 9000 });
      const w = toast(`서버에서 지워진 파일이라 보낸 사람 기기에서 다시 받아오는 중… '${name}'`, { timeout: 0 });
      app.net.eph({ t: 'reshare-req', url });
      const newUrl = await new Promise(res2 => { reshareWait.set(url, res2); setTimeout(() => res2(null), 60000); });
      reshareWait.delete(url); w.remove();
      if (!newUrl) return toast(`보낸 사람 기기에 원본이 없어요. '${name}'을(를) 다시 공유해 달라고 해 주세요.`, { kind: 'warn', timeout: 9000 });
      return saveUrl(newUrl, name, { retried: true });
    }
    if (!res.ok) throw new Error(res.status);
    const total = +res.headers.get('content-length') || 0;
    const reader = res.body.getReader(), parts = []; let got = 0;
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      parts.push(value); got += value.length;
      if (total) msg.textContent = `'${name}' 받는 중… ${Math.round(got / total * 100)}%`;
    }
    t.remove();
    const blob = new Blob(parts, { type: res.headers.get('content-type') || 'application/octet-stream' });
    saveBlob(blob, name);
    rememberFile(url, blob, name); // 서버가 잊어도 이 기기에서 다시 올릴 수 있게
  } catch (e) { t.remove(); toast(`받기 실패: ${name} (${e.message || e})`, { kind: 'warn' }); }
}
function saveBlob(blob, name) {
  const u = URL.createObjectURL(blob);
  const a = h('a', { href: u, download: name, style: 'display:none' });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 60000);
  toast(`받았어요: ${name} (다운로드 폴더)`, { timeout: 3500 });
}
export function initReshare() {
  app.net.on('eph', async m => {
    const d = m.d || {};
    if (d.t === 'reshare-req') {
      const file = await localFile(d.url);
      if (!file) return;
      await new Promise(r => setTimeout(r, Math.random() * 1500)); // 여러 기기가 가진 경우 한 곳만 올리게
      try {
        const url = await reupload(d.url, file);
        const now = url || app.doc.getArray('files').toArray().find(f => f.name === file.name)?.url;
        if (now) app.net.eph({ t: 'reshare', old: d.url, url: now }, m.from);
      } catch {}
    }
    if (d.t === 'reshare') reshareWait.get(d.old)?.(d.url);
  });
  // 방에 들어오면: 자료함 파일 중 내 기기에 사본이 있는데 서버에서 지워진 것을 알아서 다시 올림
  setTimeout(async () => {
    for (const f of app.doc.getArray('files').toArray()) {
      if (!f?.url || !(await kv.get('file.' + f.url).catch(() => null)) && !sentFiles.has(f.url)) continue;
      const ok = await fetch(f.url, { method: 'HEAD' }).then(r => r.status !== 404).catch(() => true);
      if (ok) continue;
      await new Promise(r => setTimeout(r, Math.random() * 2000));
      const file = await localFile(f.url);
      if (file) await reupload(f.url, file).then(u => u && console.info('다시 올림:', f.name)).catch(() => {});
    }
  }, 4000 + Math.random() * 3000);
  // 방 안의 모든 '?dl=1' 다운로드 링크를 페이지 이동 없이 받기로
  document.addEventListener('click', e => {
    const a = e.target.closest?.('a[href*="?dl=1"]');
    if (!a) return;
    e.preventDefault(); e.stopPropagation();
    saveUrl(a.getAttribute('href'), a.getAttribute('download') || '');
  }, true);
}

export function uploadFile(file, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/upload?room=${encodeURIComponent(app.roomId)}&name=${encodeURIComponent(file.name)}`);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.upload.onprogress = e => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = () => {
      if (x.status === 200) { const info = JSON.parse(x.responseText); rememberFile(info.url, file, file.name); resolve(info); }
      else { try { reject(new Error(JSON.parse(x.responseText).error)); } catch { reject(new Error('업로드 실패')); } }
    };
    x.onerror = () => reject(new Error('네트워크 오류'));
    x.send(file);
  });
}

export function addFileRecord(info, extra = {}) {
  app.doc.getArray('files').push([{
    id: uid(), name: info.name, size: info.size, url: info.url, by: app.me.id, byName: app.me.name, ts: Date.now(), ...extra,
  }]);
}

const CATS = [
  { id: 'all', label: '전체' },
  { id: 'audio', label: '오디오', re: /\.(wav|aiff?|flac|mp3|m4a|caf|ogg)$/i },
  { id: 'midi', label: 'MIDI', re: /\.(mid|midi)$/i },
  { id: 'doc', label: '악보·문서', re: /\.(pdf|png|jpe?g|gif|webp|heic|txt|md|xml|musicxml|mxl|gp\d?|docx?)$/i },
  { id: 'etc', label: '기타' },
];
const catOf = name => (CATS.find(c => c.re && c.re.test(name)) || { id: 'etc' }).id;

export function initFiles(pane) {
  const files = app.doc.getArray('files');
  let cat = 'all';

  const input = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { upload([...input.files]); input.value = ''; } });
  const prog = h('div', { class: 'upload-list' });
  const seg = h('div', { class: 'seg' });
  const list = h('div', { class: 'file-list' });
  const drop = h('div', { class: 'dropzone' },
    h('div', { class: 'dz-icon', html: icon('upload', 28) }),
    h('div', {}, h('b', {}, '파일을 끌어다 놓거나 '), h('button', { class: 'btn sm primary', onclick: () => input.click() }, '선택')),
    h('div', { class: 'muted small' }, 'Logic Pro 바운스(WAV·AIFF), MIDI, 악보 PDF 등 원본 그대로 전달돼요 — 재인코딩 없음, 음질 손실 0'));

  pane.append(h('div', { class: 'pane-scroll' }, drop, prog, h('div', { class: 'row between' }, seg), list), input);

  for (const ev of ['dragenter', 'dragover']) pane.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); });
  for (const ev of ['dragleave', 'drop']) pane.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); });
  pane.addEventListener('drop', e => { if (e.dataTransfer?.files?.length) upload([...e.dataTransfer.files]); });

  async function upload(fs) {
    for (const f of fs) {
      const bar = h('i'), row = h('div', { class: 'upload-row' }, h('span', {}, f.name), h('div', { class: 'bar' }, bar));
      prog.append(row);
      try {
        const info = await uploadFile(f, p => { bar.style.width = (p * 100).toFixed(0) + '%'; });
        addFileRecord(info);
        toast(`업로드 완료: ${f.name}`);
      } catch (e) { toast(`업로드 실패: ${f.name} (${e.message})`, { kind: 'warn' }); }
      row.remove();
    }
  }

  function renderSeg() {
    const counts = { all: files.length };
    for (const f of files.toArray()) counts[catOf(f.name)] = (counts[catOf(f.name)] || 0) + 1;
    seg.replaceChildren(...CATS.map(c => h('button', { class: 'seg-btn' + (cat === c.id ? ' active' : ''), onclick: () => { cat = c.id; render(); } },
      c.label, counts[c.id] ? h('span', { class: 'count' }, counts[c.id]) : null)));
  }

  function render() {
    renderSeg();
    const arr = files.toArray().filter(f => cat === 'all' || catOf(f.name) === cat).reverse();
    if (!arr.length) { list.replaceChildren(h('div', { class: 'empty-small' }, '아직 파일이 없어요')); return; }
    list.replaceChildren(...arr.map(f => {
      const c = catOf(f.name);
      const canDel = canLead() || f.by === app.me?.id;
      const row = h('div', { class: 'file-row' },
        h('div', { class: 'file-ico', html: icon(c === 'audio' ? 'wave' : c === 'midi' ? 'keys' : c === 'doc' ? 'file' : 'folder', 20) }),
        h('div', { class: 'file-meta' }, h('div', { class: 'file-name', title: f.name }, f.name),
          h('div', { class: 'muted small' }, `${fmtBytes(f.size)} · ${f.byName} · ${fmtWhen(f.ts)}`)),
        h('div', { class: 'file-actions' },
          c === 'audio' ? h('button', { class: 'btn sm primary', title: '모든 참가자 기기에서 같은 순간에 재생', onclick: () => app.share?.play(f) }, h('span', { html: icon('listen', 14) }), '같이 듣기') : null,
          c === 'audio' ? h('button', { class: 'icon-btn', title: '나만 미리듣기', html: icon('play', 18), onclick: () => togglePreview(row, f) }) : null,
          /\.(png|jpe?g|gif|webp)$/i.test(f.name) || f.preview ? h('button', { class: 'btn sm', title: '모두에게 띄워 보여주기', onclick: () => app.share?.view({ url: f.preview || f.url, name: f.name, by: app.me.name }, { broadcast: true }) }, h('span', { html: icon('expand', 14) }), '보여주기') : null,
          f.marks?.length ? h('button', { class: 'btn sm', title: '표시한 순간으로 바로 가며 다시 보기', onclick: () => openRecording(f) }, h('span', { html: icon('play', 14) }), `★ ${f.marks.length}`) : null,
          c === 'doc' && /\.(pdf|png|jpe?g|gif|webp)$/i.test(f.name) ? h('button', { class: 'icon-btn', title: '악보로 열기', html: icon('score', 18), onclick: () => emit('open-score', f) }) : null,
          h('a', { class: 'icon-btn', title: '원본 다운로드', href: f.url + '?dl=1', download: f.name, html: icon('download', 18) }),
          canDel ? h('button', { class: 'icon-btn', title: '삭제', html: icon('trash', 18), onclick: async () => {
            const i = files.toArray().findIndex(x => x.id === f.id);
            if (i < 0) return;
            files.delete(i, 1);
            toast(`'${f.name}'을(를) 자료함에서 뺐어요`, { timeout: 10000, actions: [{ label: '되돌리기', fn: () => { files.insert(Math.min(i, files.length), [f]); toast('다시 넣었어요'); } }] });
          } }) : null));
      return row;
    }));
  }
  function togglePreview(row, f) {
    const ex = row.nextElementSibling;
    if (ex && ex.classList.contains('preview')) { ex.remove(); return; }
    const a = h('audio', { controls: true, src: f.url, preload: 'metadata', class: 'preview' });
    row.after(a); a.play().catch(() => {});
  }

  files.observe(render);
  render();
}
