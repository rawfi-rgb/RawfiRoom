# RawfiRoom 작업 규칙

- 저장소: https://github.com/rawfi-rgb/RawfiRoom (공개, 계정 `rawfi-rgb`). 푸시 전에 `gh auth status`로 활성 계정이 `rawfi-rgb`인지 확인한다 (`gh auth switch -u rawfi-rgb`).
- **모든 작업은 끝나면 자동으로 커밋하고 `main`에 푸시한다** (사용자가 매번 요청하지 않아도 됨). 푸시 후 `gh run list --limit 1`로 GitHub Actions `build` 성공을 확인하고 결과를 알린다.
- 배포: https://rawfiroom.onrender.com — `main` 푸시 → GitHub Actions `build` 통과 → `deploy` 잡이 Render Deploy Hook(시크릿 `RENDER_DEPLOY_HOOK`)을 호출해 배포. 서비스 설정은 `render.yaml`. GitHub Pages는 WebSocket 서버를 못 돌리므로 쓰지 않는다.
- 공개 저장소이므로 `data/`(방 키·업로드·녹화), `.env`, 토큰은 절대 커밋하지 않는다.
- **두 대에서 작업한다 (맥북 에어 · 아이맥).** 작업을 시작할 때 항상 먼저 `git pull --rebase`, 끝나면 커밋·푸시. 서로 푸시하지 않은 채 같은 파일을 고치면 충돌이 난다. 충돌이 나면 한쪽을 마음대로 고르지 말고 두 버전을 사용자에게 보여준다.
  - 맥북 에어 작업 폴더: 이 iCloud Drive 폴더. 아이맥 작업 폴더: `~/Projects/RawfiRoom` (git clone, `tools/setup-mac.sh`로 설치).
  - 아이맥에서는 iCloud 쪽 RawfiRoom 폴더를 직접 고치지 않는다 (같은 파일이 iCloud와 git 두 길로 오가며 충돌 사본이 생긴다).
  - 작업 현황·남은 일은 `docs/STATUS.md`에 있다. 시작할 때 읽고, 끝날 때 '최근 작업'·'남은 일'을 고쳐서 같이 푸시한다 (다른 맥의 Claude가 이어받을 수 있게).
  - 새 맥 설치·Dock 앱: `curl -fsSL https://raw.githubusercontent.com/rawfi-rgb/RawfiRoom/main/tools/setup-mac.sh | bash`
- 맥북 에어 폴더는 iCloud Drive에 있다. `node_modules`는 `node_modules.nosync`로 가는 심볼릭 링크(iCloud 동기화 제외)이니 지우거나 실제 폴더로 바꾸지 않는다.
- 디자인: 시그니처 컬러는 레드(`--accent: #ff3b4e`). 새 UI에도 레드 포인트를 적용한다.
- 로컬 실행: `npm start` → http://localhost:8787 (미리보기 설정은 `.claude/launch.json`).
