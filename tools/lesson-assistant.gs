/**
 * RawfiRoom → Google 문서 자동 기록 (claude.ai "음악 레슨 비서" 프로젝트 연동용)
 *
 * 1) https://script.google.com → 새 프로젝트 → 이 코드를 통째로 붙여넣기
 * 2) 아래 DOC_ID 에 기록할 Google 문서 ID를 넣기 (문서 주소 /d/ 와 /edit 사이)
 * 3) 배포 → 새 배포 → 유형: 웹 앱 → 실행: 나 / 액세스: 모든 사용자 → 배포 → 권한 허용
 * 4) 나온 "웹 앱 URL"을 RawfiRoom › 수업 기록 › 레슨 비서 › 자동 기록 연결에 붙여넣기
 * 5) claude.ai 레슨 비서 프로젝트 › 지식 추가 › Google Drive 에서 그 문서를 추가 (한 번만)
 */
const DOC_ID = 'PUT_YOUR_GOOGLE_DOC_ID_HERE';

function doPost(e) {
  let d = {};
  try { d = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return out({ ok: false, error: 'bad json' }); }
  if (d.app !== 'RawfiRoom' || !d.text) return out({ ok: false, error: 'not RawfiRoom' });
  const body = DocumentApp.openById(DOC_ID).getBody();
  body.appendParagraph(String(d.title || 'RawfiRoom 레슨 기록').slice(0, 200)).setHeading(DocumentApp.ParagraphHeading.HEADING2);
  String(d.text).slice(0, 20000).split('\n').forEach(function (line) { body.appendParagraph(line); });
  body.appendParagraph('────────────────────────');
  return out({ ok: true });
}

// 연결 확인용
function doGet() {
  const doc = DocumentApp.openById(DOC_ID);
  return out({ ok: true, app: 'RawfiRoom 레슨 비서 연결', doc: doc.getName() });
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
