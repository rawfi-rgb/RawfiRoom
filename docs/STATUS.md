# RawfiRoom 작업 현황 (두 대 인수인계용)

맥북 에어와 아이맥에서 번갈아 작업해요. 어느 맥의 Claude든 작업을 시작하면 이 문서와 `CLAUDE.md`를 먼저 읽고, 끝나면 이 문서의 "최근 작업"과 "남은 일"을 고친 뒤 커밋·푸시해요.

- 실서비스: https://rawfiroom.onrender.com (Render 무료, `main` 푸시 → CI 통과 → Deploy Hook 배포)
- 저장소: https://github.com/rawfi-rgb/RawfiRoom (공개)
- 작업 폴더: 맥북 에어 = iCloud Drive `RawfiRoom/` · 아이맥 = `~/Projects/RawfiRoom`
- 로컬 실행: `npm start` → http://localhost:8787 (Claude 미리보기 설정: `.claude/launch.json`)

## 구조 한눈에
| 파일 | 하는 일 |
|---|---|
| `server.js` | 정적 파일, WebSocket 시그널링·Yjs 동기화, 업로드, 캘린더 피드(`/api/cal/:room.ics`), TURN 설정, 비상 중계(바이너리) |
| `public/js/main.js` | 처음 화면·입장 화면·룸 조립, 상단 바, 모드, iPad 설정, 둘러보기, 입장 알림 |
| `net.js` / `rtc.js` | 서버 연결(고정 참가자 id, IndexedDB 백업) / WebRTC P2P(재접속 유지, Opus 튜닝) |
| `relay.js` | 막힌 네트워크 점검·안내, 서버 경유 비상 연결 |
| `jam.js` · `metro.js` · `clock.js` | 합주 탭, 공유 메트로놈, 시계 동기 |
| `share.js` | 빠른 공유(사진 즉시 표시, 같이 듣기 플레이어) |
| `dawsync.js` | Logic 실시간 공유·동시 청취 |
| `archive.js` · `lessonlog.js` · `course.js` | 수업 기록 저장·백업·레슨 비서 / 수업 타임라인 / 주차(1~4) |
| `score.js` · `notes.js` · `files.js` · `schedule.js` | 악보 필기 / 가사노트 / 자료함 / 일정·캘린더 |
| `quick.js` | 단축키, ⌘K, 단축키 탭 |
| `tools/setup-mac.sh` | 새 맥 한 줄 설치 + Dock 앱 |
| `tools/lesson-assistant.gs` | 레슨 비서용 Google 문서 기록 Apps Script (템플릿) |

## 최근 작업
- 2026-12-04 영상 보기 방식(큰 화면·나란히·Logic 화면과 같이, ⇧L)과 비율(꽉 채우기·원본·16:9·4:3·1:1·3:4·9:16), 영상 영역 크기. 세로 영상이 칸을 다 못 채우던 버그 수정
- 2026-12-04 에코 수정: 헤드폰을 확인하기 전엔 항상 에코 제거 켬(예전엔 기본이 원음이라 스피커로 들으면 상대 목소리가 되돌아감). 오디오 인터페이스≠헤드폰. '내 목소리가 되돌아와요' 요청 → 상대 기기 자동 에코 제거
- 2026-12-04 같이 듣기 끊김 수정: 음원을 먼저 통째로 받은 뒤 모두 준비되면(최대 8초) 동시 시작, 위치 맞춤 완화
- 2026-12-04 다운로드: 페이지 이동 없이 받기(나가기 확인 창 안 뜸). 서버 재시작으로 지워진 파일은 보낸 사람 기기가 자동으로 다시 올려줌
- 2026-12-03 아이맥 설치 스크립트, 두 대 작업 규칙, 이 문서
- 2026-12-02 편의 기능 10가지, 입장 화면 뒤로가기, Studio Noir 리디자인, iPad 최적화, 앱 아이콘(레드 비디오카메라+음표)
- 2026-12-02 주차·날짜·이름 기록, 레슨 비서 Google 문서 연동, 막힌 네트워크 대응, 백업 복원

## 남은 일 / 확인 못 한 것
- [ ] 레슨 비서 자동 기록: 사용자가 Apps Script(`tools/lesson-assistant.gs`, 문서 ID가 채워진 사본은 맥북 iCloud `data/`에만 있음)를 배포하고 URL을 앱에 넣어야 함. claude.ai 레슨 비서 프로젝트에 Google 문서 "RawfiRoom 레슨 기록 (레슨 비서용)" 추가도 필요
- [ ] TURN 중계: Cloudflare 등 무료 계정 키를 Render 환경 변수에 넣어야 함 (README 참고)
- [ ] 실제 기기 확인 못 함: 카메라·마이크·Logic 소리, 입장 알림, 헤드폰 감지, 실제 iPad
- [ ] Render 무료 플랜: 재배포·잠들기 때 업로드 파일이 지워짐. 보낸 사람이 방에 있으면 자동 재업로드되지만, 없으면 못 받음 → 근본 해결은 Render 유료 디스크 또는 외부 저장소(R2 등)
- [ ] 에코·같이 듣기·다운로드는 로컬 두 탭으로만 확인. 실제 아이맥 스피커+레슨생 기기로 확인 필요
