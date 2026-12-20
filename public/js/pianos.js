// 샘플 피아노 관리: 고음질 그랜드 불러오기, '내 피아노'(Logic 자동 샘플링) 만들기·보관·레슨생에게 공유
import { app, h, icon, on, emit, toast, uid, store, setSetting } from './util.js';
import { media } from './media.js';
import { Sampler, loadGrand, autoSample, packSet, unpackSet, idbGet, idbSet, codecSupported, estimateSec, GRAND_CREDIT } from './sampler.js';
import { uploadFile } from './files.js';

export function initPianos({ synth, midi, setupVI, onList }) {
  const S = app.settings;
  const shared = app.doc.getMap('instr'); // mine: {id, url, name, by, byName, size}
  let mineMeta = store.get('lr.mineMeta', null); // {id, name, size, zones, ts}
  const status = { grand: '', mine: '', peer: '' };
  const paint = () => { emit('pianos'); onList?.(); };

  // ── 고음질 그랜드 ──
  function ensureGrand() {
    if (synth.samplers.grand) return synth.samplers.grand.loading;
    const s = synth.samplers.grand = new Sampler('grand', { tone: true });
    status.grand = '불러오는 중 0%'; paint();
    s.loading = loadGrand(app.ctx, p => { status.grand = `불러오는 중 ${Math.round(p * 100)}%`; emit('pianos-progress'); })
      .then(z => { s.set(z); status.grand = '준비됨'; paint(); })
      .catch(e => { delete synth.samplers.grand; status.grand = '불러오기 실패 — 합성 피아노로 대신 연주해요'; paint(); console.warn(e); });
    return s.loading;
  }

  // ── 내 피아노 (내 기기에 보관) ──
  async function loadMine() {
    if (synth.samplers.mine?.ready || synth.samplers.mine?.loading) return synth.samplers.mine.loading;
    const rec = await idbGet('mine');
    if (!rec) return;
    const s = synth.samplers.mine = new Sampler('mine');
    status.mine = '불러오는 중…'; paint();
    s.loading = unpackSet(app.ctx, await rec.blob.arrayBuffer())
      .then(({ zones }) => { s.set(zones); status.mine = '준비됨'; paint(); })
      .catch(e => { delete synth.samplers.mine; status.mine = '불러오기 실패: ' + e.message; paint(); });
    return s.loading;
  }

  // ── 상대가 보낸 피아노 ──
  const peerInfo = () => { const m = shared.get('mine'); return m && m.by !== app.me.id ? m : null; };
  let peerLoadingId = null;
  async function loadPeer() {
    const m = peerInfo();
    if (!m || !codecSupported()) { if (m) { status.peer = '이 브라우저는 공유 피아노를 열 수 없어요 (Chrome 권장) — 그랜드로 대신 연주해요'; paint(); } return; }
    if (peerLoadingId === m.id) return synth.samplers['peer-mine']?.loading;
    peerLoadingId = m.id;
    const s = synth.samplers['peer-mine'] = new Sampler('peer-mine');
    status.peer = '받는 중…'; paint();
    s.loading = (async () => {
      let blob = (await idbGet('peer:' + m.id))?.blob;
      if (!blob) {
        const r = await fetch(m.url);
        if (!r.ok) { app.net.eph({ t: 'smp-req', id: m.id }, m.by); throw new Error('파일이 서버에 없어요 — 보낸 사람에게 다시 올려 달라고 요청했어요'); }
        blob = await r.blob();
        await idbSet('peer:' + m.id, { blob, name: m.name });
      }
      const { zones } = await unpackSet(app.ctx, await blob.arrayBuffer());
      s.set(zones); status.peer = '준비됨'; paint();
    })().catch(e => { status.peer = '받기 실패: ' + e.message; peerLoadingId = null; delete synth.samplers['peer-mine']; paint(); });
    return s.loading;
  }
  shared.observe(() => { if (peerInfo()) loadPeer(); paint(); });

  // 내가 공유한 파일이 서버에서 지워졌으면(무료 서버 재시작 등) 다시 올림
  async function reshare() {
    const rec = await idbGet('mine');
    if (!rec || !mineMeta) return;
    const info = await uploadFile(new File([rec.blob], `${mineMeta.name}.rfsmp`, { type: 'application/octet-stream' }));
    shared.set('mine', { id: mineMeta.id, url: info.url, name: mineMeta.name, by: app.me.id, byName: app.me.name, size: rec.blob.size });
  }
  app.net.on('eph', m => { if (m.d?.t === 'smp-req' && shared.get('mine')?.by === app.me.id) reshare().catch(() => {}); });
  setTimeout(async () => {
    const m = shared.get('mine');
    if (m?.by === app.me.id) { const r = await fetch(m.url, { method: 'HEAD' }).catch(() => null); if (!r?.ok) reshare().catch(() => {}); }
  }, 4000);

  function ensure(id) {
    if (id === 'grand') return ensureGrand();
    if (id === 'mine') { ensureGrand(); return loadMine(); }
    if (id === 'peer-mine') { ensureGrand(); return loadPeer(); }
  }
  synth.onNeed = id => ensure(id);

  // 예전 기본값(합성 피아노)을 쓰던 사람은 한 번만 고음질 그랜드로 바꿔 줌
  if (!store.get('lr.grandMig', false)) { store.set('lr.grandMig', true); if (S.inst === 'piano') setSetting('inst', 'grand'); }
  setTimeout(() => { if (['grand', 'mine', 'peer-mine'].includes(S.inst)) ensure(S.inst); if (mineMeta) loadMine(); if (peerInfo()) loadPeer(); }, 1200);

  function items() {
    const out = [];
    const tag = nm => (nm && nm !== '내 피아노' ? ` (${nm})` : '');
    if (mineMeta) out.push({ id: 'mine', name: `내 피아노 (Logic 샘플)${tag(mineMeta.name).replace(/^ \((.*)\)$/, ' · $1')}`, emoji: '💎' });
    const p = peerInfo();
    if (p) out.push({ id: 'peer-mine', name: `${p.byName}의 피아노${tag(p.name)}`, emoji: '🎁' });
    return out;
  }
  // 상대가 보낸 노트의 악기 이름을 내 쪽 이름으로 ('mine'은 보낸 사람의 피아노 = 내 쪽 'peer-mine')
  const mapRemote = inst => (inst === 'mine' ? 'peer-mine' : inst === 'peer-mine' ? 'mine' : inst === 'logic' ? 'grand' : inst);

  // ── 내 피아노 만들기 (Logic 자동 샘플링) ──
  let job = null;
  function section() {
    const box = h('div', { class: 'pianos' });
    const nameIn = h('input', { class: 'input', value: mineMeta?.name || '내 피아노', maxlength: 24 });
    const q = h('select', { class: 'select sm' },
      h('option', { value: '2' }, `빠르게 · 세기 2단계 (약 ${Math.round(estimateSec([60, 115]) / 60)}분)`),
      h('option', { value: '3' }, `꼼꼼히 · 세기 3단계 (약 ${Math.round(estimateSec([45, 85, 120]) / 60)}분)`));
    const bar = h('div', { class: 'meter smp-bar' }, h('i'));
    const msg = h('p', { class: 'small' });
    const shareSw = h('input', { type: 'checkbox', class: 'switch', checked: S.shareMine !== false, onchange: e => { setSetting('shareMine', e.target.checked); if (e.target.checked) reshare().catch(err => toast('공유 실패: ' + err.message, { kind: 'warn' })); else if (shared.get('mine')?.by === app.me.id) shared.delete('mine'); } });
    const go = h('button', { class: 'btn primary', onclick: () => (job ? job.abort() : start()) });
    const del = h('button', { class: 'btn sm', onclick: remove }, '지우기');
    const ready = () => {
      const iac = midi.out(), daw = !!media.daw;
      return { iac, daw, ok: !!iac && daw && codecSupported() };
    };
    function render() {
      const r = ready();
      go.replaceChildren(h('span', { html: icon(job ? 'stop' : 'record', 16) }), job ? '멈추기' : mineMeta ? '다시 만들기' : '녹음해서 만들기');
      const pm = shared.get('mine');
      box.replaceChildren(
        h('p', { class: 'small' }, 'Logic의 내 피아노 가상악기에 음을 하나씩 자동으로 쳐서 녹음하고, 그 소리로 RawfiRoom 피아노를 만들어요. 레슨생에게도 보내면 레슨생이 칠 때 ', h('b', {}, '자기 기기에서 바로'), ' 내 피아노 소리가 나요 (네트워크 왕복 없음).'),
        h('ol', { class: 'vi-steps' },
          h('li', { class: r.iac ? 'ok' : '' }, h('b', {}, (r.iac ? '✓ ' : '') + (r.iac ? `MIDI 출력: ${r.iac.name}` : 'MIDI 출력을 IAC로')), r.iac ? null : h('button', { class: 'btn sm', onclick: () => setupVI() }, '연결 도우미')),
          h('li', { class: r.daw ? 'ok' : '' }, h('b', {}, (r.daw ? '✓ ' : '') + 'Logic 소리 공유 (BlackHole)'), r.daw ? null : h('span', { class: 'muted small block' }, '설정 탭 › DAW 입력에서 BlackHole을 고르거나 상단 "Logic 소리 공유"를 켜세요.')),
          h('li', {}, h('b', {}, 'Logic에서 피아노 트랙 선택'), h('span', { class: 'muted small block' }, '리버브·딜레이 같은 공간계는 잠시 꺼 두면 더 깔끔해요 (RawfiRoom 리버브로 다시 입힐 수 있어요). 녹음하는 동안 건반을 치지 마세요.')),
          codecSupported() ? null : h('li', {}, h('b', {}, '이 브라우저는 지원하지 않아요 — Mac의 Chrome에서 해 주세요'))),
        h('div', { class: 'row wrap' }, h('label', { class: 'row tight grow' }, h('span', { class: 'muted small' }, '이름'), nameIn), q),
        h('div', { class: 'row wrap' }, go, mineMeta && !job ? del : null),
        job ? bar : null, msg,
        mineMeta ? h('div', { class: 'smp-info' },
          h('div', {}, h('b', {}, `💎 ${mineMeta.name}`), h('span', { class: 'muted small' }, ` · ${mineMeta.zones}개 샘플 · ${(mineMeta.size / 1048576).toFixed(1)}MB · ${status.mine || '보관됨'}`)),
          h('label', { class: 'switch-row' }, h('span', {}, h('span', {}, '레슨생과 공유'), h('span', { class: 'muted small block' }, pm?.by === app.me.id ? '공유 중 — 상대 기기에도 이 피아노가 생겨요' : '켜면 상대 기기로 보내요')), shareSw)) : null,
        grandLine,
        peerInfo() ? h('p', { class: 'muted small' }, `🎁 ${peerInfo().byName}의 피아노: ${status.peer || '대기'}`) : null,
        h('p', { class: 'muted small' }, '참고: 상용 가상악기 소리는 약관상 다른 사람에게 배포하면 안 될 수 있어요. 내 레슨생과 레슨용으로만 쓰세요.'));
    }
    async function start() {
      const r = ready();
      if (!codecSupported()) return toast('이 브라우저는 지원하지 않아요. Mac의 Chrome에서 해 주세요.', { kind: 'warn' });
      if (!r.iac) { toast('먼저 MIDI 출력을 IAC 드라이버로 연결하세요', { kind: 'warn' }); return setupVI(); }
      if (!r.daw) return toast('Logic 소리 공유(BlackHole)를 먼저 켜세요 — 녹음할 소리가 여기로 들어와요', { kind: 'warn', timeout: 7000 });
      const layers = q.value === '3' ? [45, 85, 120] : [60, 115];
      const ac = new AbortController();
      job = ac; render();
      const t0 = performance.now();
      try {
        const zones = await autoSample({
          ctx: app.ctx, track: media.daw, layers, signal: ac.signal,
          noteOut: (n, v, on) => midi.noteOut(n, v, on),
          onProgress: (p, n) => {
            bar.firstChild.style.width = Math.round(p * 100) + '%';
            const left = Math.max(0, (performance.now() - t0) / p - (performance.now() - t0)) / 1000;
            msg.textContent = `녹음 중 ${Math.round(p * 100)}% · 남은 시간 약 ${Math.ceil(left / 60)}분`;
          },
        });
        msg.textContent = '압축해서 보관하는 중…';
        const name = nameIn.value.trim() || '내 피아노';
        const blob = await packSet(zones, { name });
        const id = uid();
        await idbSet('mine', { blob, name, id });
        mineMeta = { id, name, size: blob.size, zones: zones.length, ts: Date.now() };
        store.set('lr.mineMeta', mineMeta);
        const s = synth.samplers.mine = new Sampler('mine'); s.set(zones); status.mine = '준비됨';
        msg.textContent = `완성! ${zones.length}개 샘플 · ${(blob.size / 1048576).toFixed(1)}MB. 악기 목록에서 "내 피아노"를 고르세요.`;
        setSetting('inst', 'mine');
        if (S.shareMine !== false) await reshare().then(() => toast('레슨생에게도 보냈어요 — 상대가 치면 상대 기기에서 바로 이 소리가 나요')).catch(e => toast('공유 실패: ' + e.message, { kind: 'warn' }));
      } catch (e) {
        msg.textContent = e.name === 'AbortError' ? '멈췄어요.' : '실패: ' + e.message;
        midi.panicOut();
      }
      job = null; paint(); render();
    }
    async function remove() {
      await idbSet('mine', null);
      if (shared.get('mine')?.by === app.me.id) shared.delete('mine');
      delete synth.samplers.mine; mineMeta = null; store.set('lr.mineMeta', null); status.mine = '';
      if (S.inst === 'mine') setSetting('inst', 'grand');
      msg.textContent = '지웠어요.'; paint();
    }
    const grandLine = h('p', { class: 'muted small' });
    const paintGrand = () => { grandLine.textContent = `고음질 그랜드 피아노: ${status.grand || '처음 고르면 내려받아요 (약 6MB, 한 번만)'} · ${GRAND_CREDIT}`; };
    const safeRender = () => { if (document.activeElement !== nameIn) render(); };
    on('pianos', () => { paintGrand(); safeRender(); }); on('pianos-progress', paintGrand);
    on('midi-devices', safeRender); on('local-media', safeRender);
    paintGrand(); render();
    return box;
  }

  return { items, ensure, mapRemote, section, status };
}
