// 로컬 장치: 카메라, 마이크(원음 모드), DAW 입력(Logic Pro → BlackHole/Loopback), 화면 공유
import { app, emit, toast, setSetting } from './util.js';
import { enhance, beautySupported } from './beauty.js';
import { cropSupported, cropTrack, pickRegion } from './crop.js';

export const media = { cam: null, mic: null, micRaw: null, daw: null, screen: null, screenView: null, micOn: true, camOn: true };

export function audioConstraints(deviceId, raw) {
  return {
    deviceId: deviceId ? { exact: deviceId } : undefined,
    echoCancellation: !raw, noiseSuppression: !raw, autoGainControl: !raw,
    channelCount: { ideal: 2 }, sampleRate: { ideal: 48000 }, sampleSize: { ideal: 24 }, latency: { ideal: 0.003 },
  };
}
function videoConstraints(ignoreId) {
  const S = app.settings;
  return {
    deviceId: !ignoreId && S.camId ? { exact: S.camId } : undefined,
    width: { ideal: S.hd ? 1920 : 1280 }, height: { ideal: S.hd ? 1080 : 720 }, aspectRatio: { ideal: 16 / 9 }, frameRate: { ideal: 30, max: 60 },
  };
}
// 이미 '차단'된 권한은 다시 요청하지 않음 → 브라우저/미리보기 창이 매번 차단 안내를 띄우지 않게
export async function permState(name) {
  try { return (await navigator.permissions.query({ name })).state; } catch { return 'prompt'; }
}
export const blocked = { camera: false, microphone: false };
async function gum(c) {
  const need = [c.video && 'camera', c.audio && 'microphone'].filter(Boolean);
  for (const n of need) if (await permState(n) === 'denied') {
    blocked[n] = true;
    throw new DOMException('권한이 차단되어 있어요', 'NotAllowedError');
  }
  return navigator.mediaDevices.getUserMedia(c);
}
const denied = e => e?.name === 'NotAllowedError';

export async function listDevices() {
  try {
    const d = await navigator.mediaDevices.enumerateDevices();
    return {
      cams: d.filter(x => x.kind === 'videoinput'),
      mics: d.filter(x => x.kind === 'audioinput'),
      outs: d.filter(x => x.kind === 'audiooutput'),
    };
  } catch { return { cams: [], mics: [], outs: [] }; }
}

export async function openCam() {
  const old = media.cam;
  let t = null;
  try { t = (await gum({ video: videoConstraints() })).getVideoTracks()[0]; }
  catch (e) {
    old?.stop(); // iPad 등은 같은 카메라를 동시에 못 엶
    if (!denied(e)) try { t = (await gum({ video: videoConstraints(true) })).getVideoTracks()[0]; }
    catch (e2) { toast('카메라를 열 수 없어요: ' + (e2.message || e2.name), { kind: 'warn' }); }
  }
  if (t && beautySupported()) t = enhance(t); // 밝기·색감·피부 보정 (보기 메뉴에서 조절)
  if (t) t.enabled = media.camOn;
  media.cam = t;
  app.rtc?.setTrack('cam', t, 'video');
  if (old && old !== t) old.stop();
  emit('local-media'); broadcastState();
  return t;
}
export function closeCam() {
  const old = media.cam; media.cam = null;
  app.rtc?.setTrack('cam', null, 'video'); old?.stop();
  emit('local-media'); broadcastState();
}

export async function openMic() {
  const S = app.settings, old = media.mic;
  let t = null;
  try { t = (await gum({ audio: audioConstraints(S.micId, S.instrumentMode) })).getAudioTracks()[0]; }
  catch (e) {
    old?.stop();
    if (!denied(e)) try { t = (await gum({ audio: audioConstraints('', S.instrumentMode) })).getAudioTracks()[0]; }
    catch (e2) { toast('마이크를 열 수 없어요: ' + (e2.message || e2.name), { kind: 'warn' }); }
  }
  // 블루투스 이어폰(AirPods 등) 마이크를 쓰면 이어폰이 '통화 모드'(모노·전화 음질)로 바뀌어서
  // 상대 목소리·같이 듣기 음원까지 모두 음질이 나빠져요 → 다른 마이크(맥북 내장 등)가 있으면 그걸 씀
  if (t && !S.micId && BT.test(t.label)) {
    try {
      const alt = (await navigator.mediaDevices.enumerateDevices()).find(d => d.kind === 'audioinput' && d.label && !BT.test(d.label) && !['default', 'communications'].includes(d.deviceId) && !/blackhole|loopback|virtual|가상/i.test(d.label));
      if (alt) {
        const t2 = (await gum({ audio: audioConstraints(alt.deviceId, S.instrumentMode) })).getAudioTracks()[0];
        if (t2) {
          t.stop(); t = t2;
          if (!btNoticed) { btNoticed = true; toast(`블루투스 이어폰 마이크를 쓰면 이어폰이 통화 음질로 바뀌어서, 마이크는 '${alt.label}'을(를) 쓸게요. 소리는 그대로 이어폰으로 들려요 (설정 탭에서 바꿀 수 있어요).`, { timeout: 10000 }); }
        }
      }
    } catch {}
  }
  if (t && S.instrumentMode) t.contentHint = 'music';
  const oldRaw = media.micRaw;
  media.micRaw = t;
  t = t ? micChain(t) : (teardownFx(), null);
  if (t) t.enabled = media.micOn;
  media.mic = t;
  app.rtc?.setTrack('cam', t, 'audio');
  if (old && old !== t) old.stop();
  if (oldRaw && oldRaw !== media.micRaw) oldRaw.stop();
  emit('local-media'); broadcastState();
  return t;
}

// 입력 채널·게인: 오디오 인터페이스(Apollo 등)의 입력 1에만 마이크가 꽂혀 있으면
// 브라우저는 '왼쪽만 소리 있는 스테레오'로 받고, 보낼 때 모노로 합치며 절반(-6dB)이 됨 → 한 채널을 양쪽으로 복사 + 게인
// micCh: 'both'(그대로) | 'L'(입력 1만) | 'R'(입력 2만) | 'sum'(1+2 합쳐 모노)
let fx = null;
const softClip = (() => {
  const n = 4097, c = new Float32Array(n), k = 0.7;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 4 - 2, a = Math.abs(x); // 곡선은 입력 -1…1을 받으므로 앞에서 ×0.5 → 실제 -2…+2(+6dB 넘침까지) 처리
    c[i] = Math.sign(x) * (a <= k ? a : k + (1 - k) * Math.tanh((a - k) / (1 - k)));
  }
  return c;
})();
const needFx = () => { const S = app.settings; return (S.micCh && S.micCh !== 'both') || (S.micGain || 0) > 0; };
function teardownFx() {
  if (!fx) return;
  try { fx.src.disconnect(); fx.split?.disconnect(); fx.g.disconnect(); fx.lim.disconnect(); } catch {}
  fx.out.stop(); fx = null;
}
function micChain(raw) {
  teardownFx();
  const ctx = app.ctx;
  if (!ctx || !needFx()) return raw;
  const S = app.settings, ch = S.micCh || 'both';
  const src = ctx.createMediaStreamSource(new MediaStream([raw]));
  const g = ctx.createGain();
  let split = null;
  if (ch === 'both') src.connect(g);
  else {
    // 한 채널(또는 두 채널 합)을 모노로 → 목적지에서 양쪽으로 똑같이 퍼짐
    Object.assign(g, { channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
    split = ctx.createChannelSplitter(2);
    src.connect(split);
    if (ch !== 'R') split.connect(g, 0);
    if (ch !== 'L') split.connect(g, 1);
  }
  // 게인을 올렸을 때 찢어지지 않도록 부드럽게 눌러 줌: -3dBFS(0.7)까지는 원음 그대로, 그 위만 둥글게 1.0 안으로
  // (DynamicsCompressor는 크롬이 자동으로 소리를 키워서(makeup gain) 원음이 바뀜 → 쓰지 않음)
  const lim = ctx.createWaveShaper();
  lim.curve = softClip;
  const dest = ctx.createMediaStreamDestination();
  dest.channelCount = 2;
  g.connect(lim); lim.connect(dest);
  const out = dest.stream.getAudioTracks()[0];
  out.contentHint = raw.contentHint || '';
  fx = { src, split, g, lim, out, raw };
  setMicGain(S.micGain || 0);
  return out;
}
// 입력 게인(dB)만 바꿀 땐 다시 연결하지 않고 값만 바꿈
export function setMicGain(db) {
  if (fx && needFx()) { fx.g.gain.value = Math.pow(10, db / 20) / 2; return; } // /2: softClip 곡선 범위에 맞춤
  refreshMicChain();
}
// 채널 설정이 바뀌었거나 오디오 엔진이 막 준비됐을 때: 마이크를 다시 열지 않고 처리만 다시 걸기
export function refreshMicChain() {
  const raw = media.micRaw;
  if (!raw || raw.readyState === 'ended') return;
  const old = media.mic, t = micChain(raw);
  if (t === old) return;
  t.enabled = media.micOn;
  media.mic = t;
  app.rtc?.setTrack('cam', t, 'audio');
  if (old && old !== raw) old.stop();
  emit('local-media');
}
// 입력 1·2 중 어느 쪽에 소리가 있는지 (설정 탭 안내용) → [왼쪽 피크, 오른쪽 피크]
export function makeStereoMeter(track) {
  if (!track || !app.ctx) return Object.assign(() => [0, 0], { dispose() {} });
  const src = app.ctx.createMediaStreamSource(new MediaStream([track]));
  const split = app.ctx.createChannelSplitter(2);
  src.connect(split);
  const an = [0, 1].map(i => { const a = app.ctx.createAnalyser(); a.fftSize = 1024; split.connect(a, i); return a; });
  const buf = new Float32Array(1024);
  const peak = a => { a.getFloatTimeDomainData(buf); let p = 0; for (const v of buf) p = Math.max(p, Math.abs(v)); return p; };
  const fn = () => an.map(peak);
  fn.channels = track.getSettings?.().channelCount || 0;
  fn.dispose = () => { try { src.disconnect(); split.disconnect(); } catch {} };
  return fn;
}
export const BT = /airpods|bluetooth|블루투스|buds|beats|bose|wh-1000|wf-1000|hands-?free|핸즈프리|jabra|galaxy/i;
let btNoticed = false;
export function closeMic() {
  const old = media.mic, raw = media.micRaw; media.mic = null; media.micRaw = null;
  app.rtc?.setTrack('cam', null, 'audio'); teardownFx(); old?.stop(); raw?.stop();
  emit('local-media'); broadcastState();
}

// Logic Pro 출력 → 가상 오디오 장치 → 원음 그대로(처리 없음, 스테레오, 48kHz) 전송
export async function openDaw(deviceId) {
  const old = media.daw;
  if (!deviceId) { closeDaw(); return null; }
  let t = null;
  try { t = (await gum({ audio: audioConstraints(deviceId, true) })).getAudioTracks()[0]; t.contentHint = 'music'; }
  catch (e) { toast('DAW 입력을 열 수 없어요: ' + (e.message || e.name), { kind: 'warn' }); return null; }
  media.daw = t;
  app.rtc?.setTrack('daw', t, 'audio');
  if (old && old !== t) old.stop();
  emit('local-media');
  return t;
}
export function closeDaw() {
  const old = media.daw; media.daw = null;
  app.rtc?.setTrack('daw', null, 'audio'); old?.stop();
  emit('local-media');
}

export const screenSupported = () => !!navigator.mediaDevices?.getDisplayMedia;
export async function startScreen() {
  if (!screenSupported()) { toast('이 기기 브라우저는 화면 공유를 지원하지 않아요 (iPad Safari 제한). Mac/PC에서 공유해 주세요.', { kind: 'warn', timeout: 6000 }); return; }
  try {
    const s = await navigator.mediaDevices.getDisplayMedia({
      // 최대 1920×1080: 아이맥 5K 전체 화면을 원본 크기로 보내면 인코더가 못 따라가서 상대 화면이 멈추거나 안 보임
      video: { frameRate: { ideal: 30, max: 30 }, width: { ideal: 1920, max: 1920 }, height: { ideal: 1080, max: 1080 } },
      // 화면 공유에는 'Mac 전체 소리'를 싣지 않음: 상대 목소리(브라우저에서 나오는 소리)까지 담겨 되돌아가는 에코가 생김.
      // Logic 소리는 Logic 공유(BlackHole)로 따로 보냄. 다른 탭(유튜브 등)의 소리는 그대로 공유 가능.
      audio: media.daw ? false : { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true, suppressLocalAudioPlayback: false },
      systemAudio: 'exclude', selfBrowserSurface: 'exclude', surfaceSwitching: 'include',
    });
    const vt = s.getVideoTracks()[0], vs = vt?.getSettings() || {};
    if (vs.width > 1920 || vs.height > 1080) await vt.applyConstraints({ width: { max: 1920 }, height: { max: 1080 }, frameRate: { max: 30 } }).catch(() => {});
    await useScreen(s);
  } catch (e) {
    if (e.name !== 'NotAllowedError') toast('화면 공유 실패: ' + e.message, { kind: 'warn' });
  }
}
// 받은 화면을 보내기 시작. 이미 공유 중이면 트랙만 바꿔 끼움 → 재연결 없이 즉시 다른 창/화면으로 전환
async function useScreen(s, el = null) {
  const old = media.screen;
  media.screen = s; media.screenEl = el;
  for (const t of s.getTracks()) {
    if (t.kind === 'video') t.contentHint = 'detail';
    else t.contentHint = 'music';
    t.addEventListener('ended', () => { if (media.screen === s) stopScreen(); });
    if (t.kind === 'audio') app.rtc?.setTrack('screen', t, 'audio');
  }
  await applyScreenVideo();
  if (isMonitor() && cropSupported()) {
    if (screenCrop) toast('지난번에 고른 영역만 공유하고 있어요', { timeout: 7000, actions: [{ label: '영역 바꾸기', fn: chooseScreenRegion }, { label: '전체 화면 보이기', fn: () => setScreenCrop(null) }] });
    else toast('전체 화면을 공유 중이에요. Logic과 플러그인 창 부분만 크고 선명하게 보내려면 영역을 고르세요.', { timeout: 9000, actions: [{ label: '영역 고르기', fn: chooseScreenRegion }] });
  }
  if (old) {
    if (!s.getAudioTracks().length && old.getAudioTracks().length) app.rtc?.setTrack('screen', null, 'audio');
    for (const t of old.getTracks()) t.stop();
  }
  emit('local-media');
}
// ── 이 페이지의 한 부분(el)만 공유 (기타 로직 프로 '내 화면 보여주기') ──
// Element Capture(위에 뜬 창은 안 찍힘)를 먼저 쓰고, 안 되면 Region Capture. 둘 다 Mac·PC Chrome 계열 전용
export const elementShareSupported = () => screenSupported() && ('RestrictionTarget' in window || 'CropTarget' in window);
export async function startElementShare(el) {
  let s = null;
  try {
    s = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30, max: 30 } }, audio: false,
      preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude', monitorTypeSurfaces: 'exclude',
    });
    const t = s.getVideoTracks()[0];
    let ok = false;
    if ('RestrictionTarget' in window && t.restrictTo) try { await t.restrictTo(await window.RestrictionTarget.fromElement(el)); ok = true; } catch {}
    if (!ok && 'CropTarget' in window && t.cropTo) try { await t.cropTo(await window.CropTarget.fromElement(el)); ok = true; } catch {}
    if (!ok) { // 다른 탭·창을 골랐으면 잘라낼 수 없음 → 엉뚱한 화면이 나가지 않게 멈춤
      for (const x of s.getTracks()) x.stop();
      toast("'이 탭'을 골라 주세요. 다른 창을 보여주려면 화면 공유 버튼을 쓰세요.", { kind: 'warn', timeout: 7000 });
      return false;
    }
    await useScreen(s, el);
    return true;
  } catch (e) {
    for (const x of s?.getTracks() || []) x.stop();
    if (e.name !== 'NotAllowedError') toast('화면 공유 실패: ' + e.message, { kind: 'warn' });
    return false;
  }
}
export function stopScreen() {
  const s = media.screen;
  if (!s) return;
  media.screen = null; media.screenView = null; media.screenEl = null;
  crop?.stop(); crop = null; screenCrop = null;
  for (const t of s.getTracks()) { app.rtc?.setTrack('screen', null, t.kind); t.stop(); }
  emit('local-media');
}

// ── 영역 공유 (전체 화면 중 일부만) ──
let crop = null, screenCrop = null; // crop: 지금 잘라내는 파이프라인, screenCrop: 지금 적용된 영역
export const isMonitor = () => media.screen?.getVideoTracks()[0]?.getSettings?.().displaySurface === 'monitor';
export const screenCropOn = () => !!screenCrop;
// 화면 영상 트랙을 (영역 설정에 따라) 잘라서 보냄. 영역은 '전체 화면' 공유일 때만 씀
async function applyScreenVideo() {
  const raw = media.screen?.getVideoTracks()[0];
  if (!raw) return;
  const want = isMonitor() && cropSupported() ? app.settings.screenCrop : null;
  crop?.stop(); crop = null;
  // 잘라낼 땐 원본을 더 크게 받아야 선명 (5K → 최대 4K로 받고, 보낼 때 1080p 이하)
  await raw.applyConstraints(want ? { width: { max: 3840 }, height: { max: 2160 }, frameRate: { max: 30 } } : { width: { max: 1920 }, height: { max: 1080 }, frameRate: { max: 30 } }).catch(() => {});
  let send = raw;
  if (want) { try { crop = cropTrack(raw, want); send = crop.track; } catch { crop = null; } }
  screenCrop = crop ? want : null;
  media.screenView = send === raw ? media.screen : new MediaStream([send]);
  app.rtc?.setTrack('screen', send, 'video');
  emit('local-media');
}
export async function setScreenCrop(rect) {
  setSetting('screenCrop', rect || null);
  await applyScreenVideo();
}
export async function chooseScreenRegion() {
  const raw = media.screen?.getVideoTracks()[0];
  if (!raw) return;
  if (!isMonitor()) return toast('영역 고르기는 "전체 화면"을 공유할 때 써요. 공유 중지 후 전체 화면으로 다시 공유하세요.', { kind: 'warn', timeout: 7000 });
  if (!cropSupported()) return toast('이 브라우저는 영역 공유를 지원하지 않아요. Mac의 Chrome에서 써 주세요.', { kind: 'warn' });
  const r = await pickRegion(raw, app.settings.screenCrop);
  if (r === null) return;
  await setScreenCrop(r === 'full' ? null : r);
  toast(r === 'full' ? '전체 화면을 공유해요' : '고른 영역만 공유해요 (다음 전체 화면 공유에도 그대로 써요)');
}

export async function setMicOn(on) {
  media.micOn = on;
  if (on && !media.mic) { emit('mic-reopen'); if (!blocked.microphone) await openMic(); } // 고음질 듣기 등으로 마이크를 놓았던 경우 다시 열기
  if (media.mic) media.mic.enabled = on;
  emit('local-media'); broadcastState();
}
export async function setCamOn(on) {
  media.camOn = on;
  if (on && !media.cam) await openCam();
  if (media.cam) media.cam.enabled = on;
  emit('local-media'); broadcastState();
}
export function broadcastState(to) {
  app.net?.eph({ t: 'mstate', mic: media.micOn && !!media.mic, cam: media.camOn && !!media.cam }, to);
}

// 입력 레벨 미터
export function makeMeter(track) {
  if (!track || !app.ctx) return () => 0;
  const src = app.ctx.createMediaStreamSource(new MediaStream([track]));
  const an = app.ctx.createAnalyser();
  an.fftSize = 1024;
  src.connect(an);
  const buf = new Float32Array(an.fftSize);
  const fn = () => { an.getFloatTimeDomainData(buf); let p = 0; for (const v of buf) p = Math.max(p, Math.abs(v)); return p; };
  fn.dispose = () => { try { src.disconnect(); } catch {} };
  return fn;
}
