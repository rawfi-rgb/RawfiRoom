// 기타 로직 프로 탭: 선생님이 만든 기타 연습 앱(스케일·보이싱·루퍼·백킹·리듬)을 방 안에서 바로 열기
//  - 앱은 각자 기기에서 따로 돌아가요 → 소리가 네트워크를 안 거쳐서 끊김·에코 없이 각자 바로 들림
//  - '레슨생에게도 열기': 레슨생 화면에도 이 탭이 열려서 직접 눌러 보며 따라 할 수 있음
//  - '내 화면 보여주기': 이 앱 부분만 화면 공유로 보냄 (Mac·PC Chrome 계열만, 화면만 가고 소리는 안 감)
// 앱 주소가 바뀌면 아래 한 줄만 고치면 돼요.
import { app, $, h, icon, on, toast, canLead, peerName } from './util.js';
import { media, startElementShare, stopScreen, elementShareSupported } from './media.js';

export const GLP_URL = 'https://guitar-logic-pro.vercel.app/';

export function initGlp(pane) {
  const S = app.settings;
  let frame = null;
  const label = (ic, text) => [h('span', { html: icon(ic, 16) }), h('span', { class: 'glp-txt' }, text)];

  const btnAll = h('button', { class: 'btn sm primary', onclick: openForAll });
  const btnShow = h('button', { class: 'btn sm', onclick: () => (sharing() ? stopScreen() : show()) });
  const btnNew = h('a', { class: 'btn sm', href: GLP_URL, target: '_blank', rel: 'noopener', title: '새 창으로 열기 (여기서 안 보일 때)' }, ...label('expand', '새 창'));
  const box = h('div', { class: 'glp-frame' });
  pane.append(h('div', { class: 'glp-bar' },
    h('b', {}, '기타 로직 프로'), h('span', { class: 'muted small glp-hint' }, '소리는 각자 기기에서 나요'), h('span', { class: 'spacer' }), btnAll, btnShow, btnNew), box);

  // 처음 열 때만 불러옴. 한 번 열면 다른 탭으로 가도 그대로 둬서 루프·메트로놈이 이어짐
  function load() {
    if (frame) return;
    // 마이크(튜너·BPM 분석)는 Chrome 계열만: Safari는 안쪽 앱이 마이크를 열면 수업 마이크가 꺼질 수 있음
    const mic = /Chrome\//.test(navigator.userAgent) ? 'microphone; ' : '';
    frame = h('iframe', { title: '기타 로직 프로', allow: `${mic}autoplay; midi; fullscreen; clipboard-write`, referrerpolicy: 'no-referrer', src: GLP_URL });
    box.append(frame);
  }

  const sharing = () => !!media.screenEl;
  function paint() {
    const lesson = app.mode === 'lesson';
    btnAll.hidden = !canLead();
    btnAll.replaceChildren(...label('users', lesson ? '레슨생에게도 열기' : '모두에게 열기'));
    btnShow.hidden = !elementShareSupported();
    btnShow.classList.toggle('active', sharing());
    btnShow.replaceChildren(...label(sharing() ? 'stop' : 'screen', sharing() ? '보여주기 끝내기' : '내 화면 보여주기'));
    btnShow.title = '이 앱 부분만 상대 화면에 크게 보여요 (화면만 가고, 앱 소리는 안 가요)';
  }

  function openForAll() {
    if (!app.peers.size) return toast(app.mode === 'lesson' ? '아직 들어온 레슨생이 없어요' : '아직 같이 있는 사람이 없어요');
    app.net.eph({ t: 'glp-open' });
    toast(app.mode === 'lesson' ? '레슨생 화면에도 열었어요. 각자 눌러 볼 수 있어요.' : '모두의 화면에 열었어요', { timeout: 3000 });
  }
  async function show() {
    if (!app.peers.size) return toast('같이 있는 사람이 들어오면 보여줄 수 있어요');
    if (!(await startElementShare(box))) return;
    app.net.eph({ t: 'glp-show' });
    toast('이 앱 부분만 상대에게 보여요. 다른 탭으로 가면 자동으로 끝나요.', { timeout: 6000 });
  }

  app.net.on('eph', m => {
    // '탭 크게'(iPad 기본)로 보는 사람은 공유 화면이 작은 창에만 떠서, 크게 볼지 물어봄
    if (m.d?.t === 'glp-show' && S.focus) toast(`${peerName(m.from)}님이 기타 로직 프로를 보여주고 있어요`, { timeout: 8000, actions: [{ label: '크게 보기', fn: () => { if (S.focus) $('#btnFocus').click(); } }] });
    if (m.d?.t !== 'glp-open') return;
    if (app.mode === 'lesson' && app.peers.get(m.from)?.role !== 'teacher') return; // 레슨 중엔 선생님만
    if (S.tab === 'glp') return;
    const back = S.tab;
    app.showTab('glp');
    toast(`${peerName(m.from)}${app.mode === 'lesson' ? ' 선생님' : '님'}이 기타 로직 프로를 열었어요`, { timeout: 6000, actions: [{ label: '보던 탭으로', fn: () => app.showTab(back) }] });
  });

  // ── 지판이 넓게 보이도록: 이 탭에선 영상을 왼쪽 좁은 줄로, 아래 건반은 접어 둠 (탭을 나가면 원래대로)
  // 상대가 화면을 보여주는 중이면 그 화면이 커야 하므로 넓히지 않음
  const remoteScreens = new Set();
  let wide = false, folded = false;
  function layout() {
    const here = S.tab === 'glp', want = here && !remoteScreens.size;
    if (want !== wide) { wide = want; $('#room').classList.toggle('glp-wide', want); }
    if (here === folded) return;
    folded = here;
    $('#dock').classList.toggle('closed', here || !S.dockOpen);
    app.paintDock?.();
  }
  on('remote-media', ({ id, media: md }) => { remoteScreens[md.screen?.getVideoTracks().length ? 'add' : 'delete'](id); layout(); });
  on('peer-left', id => { remoteScreens.delete(id); layout(); });

  on('tab', id => {
    if (id === 'glp') load();
    else if (sharing()) { stopScreen(); toast('기타 로직 프로 보여주기를 끝냈어요', { timeout: 2500 }); } // 탭이 가려지면 상대 화면이 멈춰 보이므로
    layout();
  });
  for (const ev of ['mode', 'role', 'peers', 'local-media']) on(ev, paint);
  paint();
}
