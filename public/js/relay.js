// 막힌 네트워크 대응
// 1) 입장 전 네트워크 점검: 직접 연결(UDP)이 막혔는지 미리 알려줌
// 2) 연결 실패 시 당사자에게 원인과 해결 방법을 자세히 안내 (상대에게도 상황 알림)
// 3) 비상 연결: 직접 연결도 TURN도 안 되면, 서버(WebSocket·443 포트)를 거쳐
//    소리(24kHz 모노)와 작은 영상(초당 2장)을 주고받아 수업을 계속할 수 있게 함
//    (학교·회사 방화벽도 일반 웹사이트처럼 통과. 음질·지연은 직접 연결보다 떨어짐)
import { app, $, h, icon, on, emit, toast } from './util.js';
import { media } from './media.js';

// ── 네트워크 점검 ──
export async function checkNetwork(iceServers) {
  const out = { host: 0, srflx: 0, relay: 0, turn: iceServers.length > 1 };
  try {
    const pc = new RTCPeerConnection({ iceServers });
    pc.createDataChannel('probe');
    pc.onicecandidate = e => { const c = e.candidate?.candidate || ''; const t = / typ (\w+)/.exec(c)?.[1]; if (t && out[t] != null) out[t]++; };
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise(res => { const t = setTimeout(res, 4000); pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } }; });
    pc.close();
  } catch {}
  out.udpBlocked = !out.srflx && !out.relay;
  out.ok = !!(out.srflx || out.relay);
  return out;
}

// 당사자용 자세한 안내
export function showNetHelp({ udpBlocked = true, turn = false, peerName = '', mine = true } = {}) {
  const dlg = $('#dlg');
  const steps = [
    ['휴대폰 핫스팟으로 접속', '가장 빠르고 확실해요. 휴대폰 설정 › 개인용 핫스팟을 켜고 노트북·iPad를 거기에 연결한 뒤 이 페이지를 새로고침하세요.'],
    ['VPN·보안 프로그램 끄기', 'VPN, 회사 보안 에이전트, 광고 차단 확장 프로그램이 실시간 연결을 막을 수 있어요. 잠깐 끄고 새로고침하세요.'],
    ['다른 와이파이 쓰기', '학교·회사·카페·공용 와이파이는 실시간 연결(UDP)을 막는 경우가 많아요. 집 와이파이나 유선 랜이 가장 좋아요.'],
    ['관리자에게 요청 (학교·회사)', '네트워크 담당자에게 "화상 수업용 WebRTC를 쓰려고 하니 UDP 3478, 19302 포트와 UDP 전체 아웃바운드를 허용해 주세요"라고 요청하세요.'],
    ['지금은 비상 연결로 계속', '이 화면을 닫아도 RawfiRoom이 서버를 거치는 비상 연결로 소리와 작은 영상을 계속 주고받아요. 음질이 낮고 지연이 커서 합주는 어렵지만 수업 진행은 가능해요.'],
  ];
  dlg.replaceChildren(h('div', { class: 'dlg-body net-help' },
    h('h3', {}, mine ? '이 네트워크에서는 상대와 직접 연결이 안 돼요' : `${peerName || '상대'}님 쪽 네트워크가 막혀 있어요`),
    h('p', { class: 'muted small' }, mine
      ? (udpBlocked ? '지금 네트워크가 화상 통화에 쓰는 실시간 연결(UDP)을 막고 있어요. 아래 순서대로 해보세요.' : '두 사람의 네트워크 사이에 직접 길이 열리지 않아요(방화벽·공유기 설정). 아래 순서대로 해보세요.')
      : `${peerName || '상대'}님 화면에 해결 방법이 떠 있어요. 그동안 비상 연결로 소리와 작은 영상을 주고받아요. 필기·가사·건반·메트로놈은 그대로 실시간이에요.`),
    mine ? h('ol', { class: 'net-steps' }, ...steps.map(([t, d]) => h('li', {}, h('b', {}, t), h('span', { class: 'muted small block' }, d)))) : null,
    mine && !turn && app.me?.role === 'teacher' ? h('p', { class: 'muted small' }, '참고: Render 설정에 무료 TURN 중계(Cloudflare 또는 Metered)를 추가하면 이런 네트워크에서도 대부분 정상 음질로 연결돼요.') : null,
    h('div', { class: 'dlg-actions' },
      mine ? h('button', { class: 'btn', onclick: () => location.reload() }, '네트워크 바꾼 뒤 새로고침') : null,
      h('button', { class: 'btn primary', onclick: () => dlg.close() }, '확인'))));
  if (!dlg.open) dlg.showModal();
}

// ── 오디오 워크렛 (24kHz 모노 PCM) ──
const RATE = 24000, FRAME = 480; // 20ms
const W_CAP = `class C extends AudioWorkletProcessor{constructor(){super();this.r=sampleRate/${RATE};this.acc=0;this.sum=0;this.cnt=0;this.b=new Int16Array(${FRAME});this.n=0}
process(i){const x=i[0];if(!x||!x.length)return true;const L=x[0],R=x[1]||x[0];for(let k=0;k<L.length;k++){this.sum+=(L[k]+R[k])*.5;this.cnt++;this.acc+=1;if(this.acc>=this.r){this.acc-=this.r;let v=this.sum/this.cnt;this.sum=0;this.cnt=0;v=v<-1?-1:v>1?1:v;this.b[this.n++]=v*32767;if(this.n===${FRAME}){this.port.postMessage(this.b,[this.b.buffer]);this.b=new Int16Array(${FRAME});this.n=0}}}return true}}registerProcessor('rr-cap',C)`;
const W_PLAY = `class P extends AudioWorkletProcessor{constructor(){super();this.N=${RATE}*2;this.q=new Float32Array(this.N);this.w=0;this.r=0;this.buf=true;this.step=${RATE}/sampleRate;this.port.onmessage=e=>{const d=e.data;for(let k=0;k<d.length;k++){this.q[this.w%this.N]=d[k]/32768;this.w++}if(this.w-this.r>${RATE}*0.4)this.r=this.w-${RATE}*0.15}}
process(i,o){const out=o[0][0];const av=()=>this.w-this.r;if(this.buf){if(av()>=${RATE}*0.1)this.buf=false;else{out.fill(0);return true}}for(let k=0;k<out.length;k++){if(av()<2){this.buf=true;out.fill(0,k);break}const i0=Math.floor(this.r),f=this.r-i0;out[k]=this.q[i0%this.N]*(1-f)+this.q[(i0+1)%this.N]*f;this.r+=this.step}for(let c=1;c<o[0].length;c++)o[0][c].set(out);return true}}registerProcessor('rr-play',P)`;

export function initRelay(cfg) {
  const ctx = app.ctx;
  const need = new Set();          // 직접 연결이 안 되는 상대
  const since = new Map();         // 상대별 '연결 안 됨' 시작 시각
  const shown = new Set();         // 안내를 띄운 상대
  const rx = new Map();            // 상대별 수신 재생 장치
  let tx = null, loading = null, seq = 0;
  const badge = h('button', { class: 'relay-badge', hidden: true, title: '비상 연결 안내', onclick: () => showNetHelp({ udpBlocked: app.netCheck?.udpBlocked !== false, turn: cfg.turn }) }, '비상 연결 중 · 음질 낮음');
  $('.tb-left').append(badge);

  const modules = () => loading || (loading = Promise.all([W_CAP, W_PLAY].map(src => ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))))));

  // 상대별 직접 연결 상태 감시
  setInterval(() => {
    for (const id of app.peers.keys()) {
      const st = app.rtc.peers.get(id)?.pc.connectionState;
      if (st === 'connected') { since.delete(id); if (need.delete(id)) recovered(id); continue; }
      if (!since.has(id)) since.set(id, Date.now());
      if (Date.now() - since.get(id) > 12000 && !need.has(id)) failed(id);
    }
    for (const id of [...need]) if (!app.peers.has(id)) { need.delete(id); dropRx(id); }
    for (const id of since.keys()) if (!app.peers.has(id)) since.delete(id);
    sync();
  }, 2000);

  function failed(id) {
    need.add(id);
    const mineBlocked = app.netCheck?.udpBlocked;
    app.net.eph({ t: 'net-diag', udpBlocked: !!mineBlocked, turn: !!cfg.turn }, id);
    if (!shown.has(id)) {
      shown.add(id);
      // 내 네트워크가 막혔으면 나에게 해결 방법을, 아니면 '상대 쪽 문제'라고 알려줌 (상대도 진단 결과를 보냄)
      if (mineBlocked !== false) showNetHelp({ udpBlocked: !!mineBlocked, turn: cfg.turn });
      else toast(`${app.peers.get(id)?.name || '상대'}님과 직접 연결이 안 돼서 비상 연결로 이어가요 (음질 낮음)`, { kind: 'warn', timeout: 9000 });
    }
  }
  function recovered(id) {
    dropRx(id);
    const p = app.rtc.peers.get(id); if (p) app.rtc.emitMedia(p);
    toast(`${app.peers.get(id)?.name || '상대'}님과 직접 연결됐어요 — 원래 음질로 돌아왔어요`);
  }
  app.net.on('eph', m => {
    if (m.d?.t !== 'net-diag') return;
    const name = app.peers.get(m.from)?.name;
    if (m.d.udpBlocked && app.netCheck?.udpBlocked === false) showNetHelp({ mine: false, peerName: name });
  });

  // ── 보내기 ──
  function sync() {
    badge.hidden = !need.size;
    if (need.size && !tx) startTx();
    if (!need.size && tx) stopTx();
    if (tx) rewireTx();
  }
  async function startTx() {
    tx = { srcs: new Map() };
    await modules().catch(() => {});
    if (!tx) return;
    const node = new AudioWorkletNode(ctx, 'rr-cap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'explicit' });
    const sink = ctx.createGain(); sink.gain.value = 0; node.connect(sink); sink.connect(ctx.destination);
    node.port.onmessage = e => {
      const pcm = e.data, out = new Uint8Array(3 + pcm.byteLength);
      out[0] = 1; out[1] = seq & 255; out[2] = (seq++ >> 8) & 255;
      out.set(new Uint8Array(pcm.buffer), 3);
      app.net.sendBin(out);
    };
    tx.node = node; tx.sink = sink;
    rewireTx();
    // 작은 카메라 영상 (초당 2장, 320×180 JPEG)
    const v = h('video', { muted: true, playsInline: true }); v.muted = true;
    const c = h('canvas', { width: 320, height: 180 }), g = c.getContext('2d');
    tx.vid = setInterval(async () => {
      if (!media.cam || !media.camOn) return;
      if (v.srcObject?.getVideoTracks()[0] !== media.cam) { v.srcObject = new MediaStream([media.cam]); v.play().catch(() => {}); }
      if (!v.videoWidth) return;
      const r = Math.max(320 / v.videoWidth, 180 / v.videoHeight), w = v.videoWidth * r, hh = v.videoHeight * r;
      g.drawImage(v, (320 - w) / 2, (180 - hh) / 2, w, hh);
      const b = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.55));
      if (!b || b.size > 90000 || !tx) return;
      const out = new Uint8Array(1 + b.size); out[0] = 2; out.set(new Uint8Array(await b.arrayBuffer()), 1);
      app.net.sendBin(out);
    }, 500);
  }
  function rewireTx() {
    if (!tx?.node) return;
    const want = new Map();
    if (media.mic && media.micOn) want.set('mic', media.mic);
    if (media.daw) want.set('daw', media.daw);
    for (const [k, n] of tx.srcs) if (want.get(k) !== n.t) { try { n.s.disconnect(); } catch {} tx.srcs.delete(k); }
    for (const [k, t] of want) if (!tx.srcs.has(k)) { const s = ctx.createMediaStreamSource(new MediaStream([t])); s.connect(tx.node); tx.srcs.set(k, { s, t }); }
  }
  function stopTx() {
    for (const n of tx.srcs.values()) try { n.s.disconnect(); } catch {}
    try { tx.node?.disconnect(); tx.sink?.disconnect(); } catch {}
    clearInterval(tx.vid); tx = null;
  }
  on('local-media', () => { if (tx) rewireTx(); });

  // ── 받기 ──
  app.net.on('bin', async ({ from, data }) => {
    if (!need.has(from)) {
      // 상대는 나와 연결이 안 된다고 보는데 나는 아직 모를 때도 받아서 재생
      const st = app.rtc.peers.get(from)?.pc.connectionState;
      if (st === 'connected' || !app.peers.has(from)) return;
    }
    const r = await getRx(from);
    if (!r) return;
    if (data[0] === 1) {
      const pcm = new Int16Array(data.slice(3).buffer);
      r.node.port.postMessage(pcm, [pcm.buffer]);
    } else if (data[0] === 2) {
      try { const bmp = await createImageBitmap(new Blob([data.slice(1)], { type: 'image/jpeg' })); r.g.drawImage(bmp, 0, 0, 320, 180); bmp.close?.(); } catch {}
    }
  });
  async function getRx(id) {
    if (rx.has(id)) return rx.get(id);
    const r = { pending: true };
    rx.set(id, r);
    await modules().catch(() => {});
    const node = new AudioWorkletNode(ctx, 'rr-play', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    const dest = ctx.createMediaStreamDestination(); node.connect(dest);
    const c = h('canvas', { width: 320, height: 180 }), g = c.getContext('2d');
    g.fillStyle = '#111'; g.fillRect(0, 0, 320, 180);
    const stream = new MediaStream([...c.captureStream(10).getVideoTracks(), ...dest.stream.getAudioTracks()]);
    Object.assign(r, { node, dest, g, stream, pending: false });
    emit('remote-media', { id, media: { cam: stream } }); // 무대·녹화가 평소처럼 사용
    return r;
  }
  function dropRx(id) {
    const r = rx.get(id); if (!r) return;
    rx.delete(id);
    try { r.node?.disconnect(); } catch {}
    for (const t of r.stream?.getTracks() || []) t.stop();
  }
  app.relay = { need, active: () => need.size > 0 };
}
