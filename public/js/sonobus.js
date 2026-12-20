// SonoBus 연동: 오디오는 SonoBus(초저지연 · Logic AU 플러그인), 영상·악보·건반·자료는 RawfiRoom
// 브라우저(WebRTC)는 버퍼 때문에 지연 바닥이 높고 Logic 플러그인을 직접 못 엶 → 오디오만 전용 앱으로 넘김
// 방마다 그룹 이름·비밀번호를 정해 양쪽에 보여주고, 'SonoBus 모드'를 켜면 RawfiRoom의 상대 소리를 꺼서 두 번 들리지 않게 함
import { app, h, on, emit, toast, canLead, peerName } from './util.js';

const pwGen = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');

export function initSonobus() {
  const m = app.doc.getMap('sono');
  const group = () => `rawfi-${app.roomId}`;
  const pw = () => {
    if (!m.get('pw')) m.set('pw', pwGen()); // 처음 연 사람이 만들고 모두 같은 값을 씀 (Yjs 동기화)
    return m.get('pw');
  };
  const isOn = () => !!m.get('on');

  // RawfiRoom 오디오 끄기/켜기 (영상·건반·악보는 그대로)
  function applyMute() {
    const muted = isOn() || !!app.jam?.barActive?.();
    for (const el of document.querySelectorAll('audio.remote-audio')) el.muted = muted && (el.dataset.src !== 'screen' || !!app.jam?.barActive?.()); // 화면 공유 소리(유튜브 등)는 그대로
  }
  let was = isOn();
  m.observe(e => {
    applyMute();
    const now = isOn();
    if (now !== was) {
      const by = e.transaction.local ? null : peerName(m.get('by'));
      toast(now ? `${by ? by + '님이 ' : ''}SonoBus 모드를 켰어요 — 소리는 SonoBus로 들어요 (RawfiRoom 소리는 꺼짐)` : `${by ? by + '님이 ' : ''}SonoBus 모드를 껐어요 — 다시 RawfiRoom으로 소리를 들어요`, { timeout: 6000 });
      was = now;
    }
    emit('sono');
  });
  on('remote-media', () => setTimeout(applyMute, 0));

  function setOn(v) {
    if (!canLead()) return toast('SonoBus 모드는 선생님이 켜고 꺼요', { kind: 'warn' });
    app.doc.transact(() => { m.set('on', v); m.set('by', app.me.id); });
  }
  const copy = (txt, what) => navigator.clipboard?.writeText(txt).then(() => toast(`${what} 복사했어요`), () => toast(txt, { timeout: 8000 }));

  function card() {
    const sw = h('input', { type: 'checkbox', class: 'switch', onchange: e => { setOn(e.target.checked); e.target.checked = isOn(); } });
    const val = (label, get, what) => h('div', { class: 'sono-val' },
      h('span', { class: 'muted small' }, label), h('code', {}, get()),
      h('button', { class: 'btn sm', onclick: () => copy(get(), what) }, '복사'));
    const vals = h('div', { class: 'sono-vals' });
    const state = h('span', { class: 'badge' });
    const paint = () => {
      sw.checked = isOn(); sw.disabled = !canLead();
      state.textContent = isOn() ? 'SonoBus로 듣는 중' : '꺼짐';
      state.className = 'badge ' + (isOn() ? 'ok' : '');
      vals.replaceChildren(val('그룹 이름', group, '그룹 이름을'), val('비밀번호', pw, '비밀번호를'),
        h('button', { class: 'btn sm', onclick: () => copy(`SonoBus 그룹: ${group()}\n비밀번호: ${pw()}\n(SonoBus 앱 → Connect → Group 탭에 입력)`, '그룹 정보를') }, '둘 다 복사 (레슨생에게 보내기)'));
    };
    on('sono', paint);
    paint();
    const sec = (title, open, ...kids) => h('details', { class: 'fold', open }, h('summary', {}, title), h('div', { class: 'fold-body' }, ...kids));
    return h('div', { class: 'card sono-card' },
      h('div', { class: 'row between' }, h('b', {}, '초저지연 오디오: SonoBus 함께 쓰기'), state),
      h('p', { class: 'small' }, '소리는 SonoBus(무료)로 주고받고, 영상·악보·건반·자료는 RawfiRoom을 그대로 써요. 브라우저보다 지연이 훨씬 짧고, Logic 가상악기 소리가 BlackHole 없이 바로 상대에게 가요.'),
      vals,
      h('label', { class: 'switch-row' }, h('span', {}, h('span', {}, 'SonoBus 모드 (모두에게 적용)'),
        h('span', { class: 'muted small block' }, '켜면 RawfiRoom의 상대 목소리·Logic 소리를 꺼서 SonoBus 소리와 두 번 겹치지 않게 해요. 녹화에는 RawfiRoom 소리가 그대로 담겨요.')), sw),
      sec('선생님: Logic에 SonoBus 넣기', false, h('ol', { class: 'guide' },
        h('li', {}, h('a', { href: 'https://sonobus.net', target: '_blank', rel: 'noopener' }, 'sonobus.net'), '에서 Mac용을 설치해요 (AU 플러그인이 같이 깔려요). Logic을 다시 켜요.'),
        h('li', {}, 'Logic의 ', h('b', {}, 'Stereo Out'), ' 채널 Audio FX 맨 아래 칸 → Audio Units › Sonosaurus › ', h('b', {}, 'SonoBus'), '를 넣어요. 이제 Logic에서 나는 모든 소리(가상악기·기타·보컬)가 그대로 가요.'),
        h('li', {}, '플러그인 창 위쪽 ', h('b', {}, 'Connect'), ' → Group 탭에 위 그룹 이름·비밀번호를 넣고 Connect.'),
        h('li', {}, '음질: 상대 이름 옆 설정에서 Send Quality를 ', h('b', {}, 'PCM 16 bit'), '(무압축)로. 회선이 느리면 Opus 256kbps. Jitter Buffer는 "Auto" 그대로.'),
        h('li', {}, '내 목소리·기타도 보내려면 Logic에 오디오 트랙을 만들고 입력(Apollo 입력 1)을 고른 뒤 ', h('b', {}, '입력 모니터링'), '을 켜요. Console로만 들리던 소리가 Stereo Out을 거쳐 같이 가요.'),
        h('li', {}, '레슨생 소리는 SonoBus 플러그인에서 Logic 출력으로 나와요. 녹음하려면 SonoBus를 버스에 넣고 그 버스를 녹음 트랙 입력으로 써요.'),
        h('li', {}, '지연을 더 줄이려면 합주 탭 아래 "Logic Pro 지연 줄이기"대로 I/O 버퍼 64 · 48kHz.'))),
      sec('레슨생: SonoBus 앱으로 듣고 연주하기', false, h('ol', { class: 'guide' },
        h('li', {}, h('a', { href: 'https://sonobus.net', target: '_blank', rel: 'noopener' }, 'sonobus.net'), ' 또는 앱스토어·구글 플레이에서 SonoBus를 설치해요 (무료, Mac·Windows·iPad·iPhone·안드로이드).'),
        h('li', {}, h('b', {}, '헤드폰'), '을 꽂고, 앱의 입력을 내 마이크·오디오 인터페이스로 골라요.'),
        h('li', {}, h('b', {}, 'Connect'), ' → Group 탭에 선생님이 보내 준 그룹 이름·비밀번호를 넣고 Connect.'),
        h('li', {}, 'RawfiRoom은 그대로 켜 두세요. 영상·악보·건반 표시는 여기서, 소리는 SonoBus에서 들어요.'))),
    );
  }

  app.sono = { on: isOn, setOn, group, pw, card, applyMute };
}
