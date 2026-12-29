// 탭에 따라 화면 나누기: 영상을 왼쪽 좁은 줄로 두고 탭을 넓게, 아래 건반은 접기
//  - 기타(glp) 탭: 늘 넓게
//  - 악보 탭: 악보를 띄웠을 때 넓게 (경계선을 끌거나 보기 메뉴에서 영상 크기를 고르면 이 방에선 그 크기를 따름)
//  - 상대가 화면을 보여주는 중이면 그 화면이 커야 하므로 넓히지 않음
import { app, $, on, store, setSetting } from './util.js';

export function initLayout() {
  const S = app.settings, room = $('#room'), dock = $('#dock');
  const SPLIT = 'lr.scoreSplit.' + app.roomId; // true = 악보 탭에서도 영상을 크게 (직접 고른 경우)
  const remoteScreens = new Set();
  let wide = false, fold = null;

  function layout() {
    const glp = S.tab === 'glp', score = S.tab === 'score' && !!app.scoreOpen;
    const want = !remoteScreens.size && (glp || (score && !store.get(SPLIT, false)));
    if (want !== wide) { wide = want; room.classList.toggle('glp-wide', want); }
    room.classList.toggle('score-on', score);
    const f = glp ? 'glp' : score ? 'score' : '';
    if (f === fold) return; // 같은 상태에선 직접 펴거나 접은 건반을 그대로 둠
    fold = f;
    dock.classList.toggle('closed', f === 'glp' ? true : f === 'score' ? !S.scoreDock : !S.dockOpen);
    app.paintDock?.();
  }
  app.layout = layout;
  app.isWide = () => wide;
  // 악보 탭에서 연 건반은 '악보 탭의 건반'으로 따로 기억
  app.dockKey = () => (fold === 'score' ? 'scoreDock' : 'dockOpen');
  // 악보 탭에서 영상 크기를 직접 고름(true) / 기본(악보 넓게)으로(false). 악보 탭이 아니면 아무것도 안 함
  app.setScoreSplit = v => { if (fold !== 'score') return false; store.set(SPLIT, v); layout(); return true; };

  on('remote-media', ({ id, media: md }) => { remoteScreens[md.screen?.getVideoTracks().length ? 'add' : 'delete'](id); layout(); });
  on('peer-left', id => { remoteScreens.delete(id); layout(); });
  on('tab', layout);
  on('score-open', layout);
}
