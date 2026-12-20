// 고음질 그랜드 피아노 불러오기 (처음 쓸 때 한 번, 이후 브라우저 캐시)
import { app, emit, store, setSetting } from './util.js';
import { Sampler, loadGrand, GRAND_CREDIT } from './sampler.js';

export function initPianos({ synth }) {
  const S = app.settings;
  const status = { grand: '' };

  function ensureGrand() {
    if (synth.samplers.grand) return synth.samplers.grand.loading;
    const s = synth.samplers.grand = new Sampler('grand');
    status.grand = '불러오는 중 0%'; emit('pianos');
    s.loading = loadGrand(p => { status.grand = `불러오는 중 ${Math.round(p * 100)}%`; emit('pianos'); })
      .then(z => { s.set(z); status.grand = '준비됨'; emit('pianos'); })
      .catch(e => { delete synth.samplers.grand; status.grand = '불러오기 실패 — 합성 피아노로 대신 연주해요'; emit('pianos'); console.warn(e); });
    return s.loading;
  }
  synth.onNeed = id => { if (id === 'grand') ensureGrand(); };

  // 예전 기본값(합성 피아노)·없어진 '내 피아노'를 쓰던 사람은 고음질 그랜드로
  if (!store.get('lr.grandMig', false)) { store.set('lr.grandMig', true); if (S.inst === 'piano') setSetting('inst', 'grand'); }
  if (['mine', 'peer-mine'].includes(S.inst)) setSetting('inst', 'grand');
  // 기본 악기가 그랜드면 입장하자마자 미리 받아 둠 (첫 음부터 고음질)
  setTimeout(() => { if (S.inst === 'grand') ensureGrand(); }, 1200);

  // Logic 가상악기 모드 노트·예전 '내 피아노' 노트는 그랜드로 대신
  const mapRemote = inst => (inst === 'logic' || inst === 'mine' || inst === 'peer-mine' ? 'grand' : inst);
  return { ensure: id => (id === 'grand' ? ensureGrand() : null), mapRemote, status, credit: GRAND_CREDIT };
}
