#!/bin/bash
# RawfiRoom 맥 설치 (아이맥·맥북 공용) — 터미널에 한 줄:
#   curl -fsSL https://raw.githubusercontent.com/rawfi-rgb/RawfiRoom/main/tools/setup-mac.sh | bash
#
# 하는 일
#   1) git · node · gh 확인 (없으면 Homebrew로 설치)
#   2) ~/Projects/RawfiRoom 에 저장소 받기 (이미 있으면 최신으로 당겨오기)
#   3) 패키지 설치 (npm ci)
#   4) ~/Applications/RawfiRoom.app 만들고 Dock에 추가 (Chrome 앱 창으로 실행)
#   5) 로컬 서버를 잠깐 켜서 정상 동작 확인
# 비밀번호·토큰은 묻지도 저장하지도 않아요. GitHub 로그인이 필요하면 마지막에 안내해요.
set -euo pipefail

REPO="rawfi-rgb/RawfiRoom"
DEST="${RAWFI_DEST:-$HOME/Projects/RawfiRoom}"
APP="${RAWFI_APP:-$HOME/Applications/RawfiRoom.app}"
URL="https://rawfiroom.onrender.com"
say() { printf '\n\033[1;31m▶\033[0m %s\n' "$*"; }
ok()  { printf '  \033[32m✓\033[0m %s\n' "$*"; }

say "1/5 도구 확인"
if ! command -v brew >/dev/null 2>&1; then
  for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && eval "$("$b" shellenv)"; done
fi
for t in git node gh; do
  if command -v "$t" >/dev/null 2>&1; then ok "$t $("$t" --version 2>/dev/null | head -1)"
  elif command -v brew >/dev/null 2>&1; then echo "  $t 설치 중…"; brew install "$t" >/dev/null && ok "$t 설치함"
  else echo "  ✕ $t 가 없어요. https://brew.sh 에서 Homebrew를 먼저 설치한 뒤 다시 실행해 주세요."; exit 1; fi
done

say "2/5 저장소 받기 → $DEST"
mkdir -p "$(dirname "$DEST")"
if [ -d "$DEST/.git" ]; then
  git -C "$DEST" pull --rebase --autostash && ok "최신으로 당겨옴"
else
  git clone "https://github.com/$REPO.git" "$DEST" && ok "받기 완료"
fi

say "3/5 패키지 설치"
cd "$DEST" && npm ci --no-audit --no-fund --loglevel=error && ok "npm ci 완료"

say "4/5 Dock 앱 만들기 → $APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cat > "$APP/Contents/MacOS/RawfiRoom" <<EOF
#!/bin/bash
# Chrome 앱 창(주소창·탭 없음)으로 열기. Chrome이 없으면 기본 브라우저.
if [ -d "/Applications/Google Chrome.app" ] || [ -d "\$HOME/Applications/Google Chrome.app" ]; then
  exec open -na "Google Chrome" --args --app="$URL"
else
  exec open "$URL"
fi
EOF
chmod +x "$APP/Contents/MacOS/RawfiRoom"
cat > "$APP/Contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>RawfiRoom</string>
  <key>CFBundleDisplayName</key><string>RawfiRoom</string>
  <key>CFBundleIdentifier</key><string>team.rawfi.rawfiroom</string>
  <key>CFBundleVersion</key><string>1.0</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleExecutable</key><string>RawfiRoom</string>
  <key>CFBundleIconFile</key><string>RawfiRoom</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
EOF
# 아이콘: 저장소의 public/icon.svg → .icns
TMP="$(mktemp -d)"
if qlmanage -t -s 1024 -o "$TMP" "$DEST/public/icon.svg" >/dev/null 2>&1 && [ -f "$TMP/icon.svg.png" ]; then
  mkdir -p "$TMP/R.iconset"
  for s in 16 32 128 256 512; do
    sips -z $s $s "$TMP/icon.svg.png" --out "$TMP/R.iconset/icon_${s}x${s}.png" >/dev/null
    sips -z $((s*2)) $((s*2)) "$TMP/icon.svg.png" --out "$TMP/R.iconset/icon_${s}x${s}@2x.png" >/dev/null
  done
  iconutil -c icns "$TMP/R.iconset" -o "$APP/Contents/Resources/RawfiRoom.icns" && ok "아이콘 적용"
else
  echo "  (아이콘 변환을 못 했어요 — 앱은 기본 아이콘으로 동작해요)"
fi
rm -rf "$TMP"
touch "$APP"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP" >/dev/null 2>&1 || true
if [ "${RAWFI_NO_DOCK:-0}" != "1" ]; then
  if defaults read com.apple.dock persistent-apps 2>/dev/null | grep -q "RawfiRoom.app"; then
    ok "Dock에 이미 있어요"
  else
    defaults write com.apple.dock persistent-apps -array-add "<dict><key>tile-data</key><dict><key>file-data</key><dict><key>_CFURLString</key><string>file://$APP/</string><key>_CFURLStringType</key><integer>15</integer></dict><key>file-label</key><string>RawfiRoom</string></dict><key>tile-type</key><string>file-tile</string></dict>"
    killall Dock && ok "Dock에 추가함"
  fi
fi

say "5/5 동작 확인"
PORT="${RAWFI_TEST_PORT:-8799}"
PORT=$PORT node server.js >/dev/null 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null || true' EXIT
for _ in $(seq 1 30); do curl -fsS "http://localhost:$PORT/api/config" >/dev/null 2>&1 && break; sleep 0.3; done
if curl -fsS "http://localhost:$PORT/" | grep -q RawfiRoom; then ok "로컬 서버 정상 (npm start → http://localhost:8787)"; else echo "  ✕ 로컬 서버 확인 실패"; exit 1; fi

say "GitHub 로그인"
if gh auth status 2>&1 | grep -q "account rawfi-rgb"; then
  gh auth switch -u rawfi-rgb >/dev/null 2>&1 || true
  gh auth setup-git >/dev/null 2>&1 || true
  ok "rawfi-rgb 로그인 확인 — 이 맥에서도 바로 커밋·푸시할 수 있어요"
else
  echo "  아직 rawfi-rgb로 로그인되어 있지 않아요. 수정 내용을 올리려면 한 번만:"
  echo "    gh auth login --hostname github.com --git-protocol https --web   (브라우저에서 rawfi-rgb로 승인)"
  echo "    gh auth setup-git"
fi

printf '\n\033[1;32m완료!\033[0m Dock의 RawfiRoom을 누르면 수업 앱이 열려요.\n'
printf 'Claude와 같이 작업할 때는 Claude 앱 › Code에서 폴더 %s 를 여세요.\n' "$DEST"
