// 수업 회차(주차): 1주차 → 2 → 3 → 4 → 다시 1주차
// - 레슨 모드에서 선생님과 레슨생이 처음 만나는 날, 선생님 기기가 자동으로 다음 주차로 넘김 (하루에 한 번)
// - 선생님은 [수업 기록] 메뉴에서 주차를 직접 바꿀 수 있어요
// - 저장되는 모든 수업 기록에 날짜 · 학생 이름 · 주차가 붙어요 (예: "2026-12-02 김민수 3주차")
import { app, on, toast, isTeacher, menu } from './util.js';
import { today } from './lessonlog.js';

const safe = s => String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim();

export function initCourse() {
  const course = app.doc.getMap('course');
  const studentNow = () => [...app.peers.values()].find(p => p.role !== 'teacher')?.name;

  // 오늘 처음 수업이 시작되면 주차를 넘김
  function ensureWeek() {
    if (!isTeacher() || app.mode !== 'lesson') return;
    const st = studentNow();
    if (!st || course.get('date') === today()) return;
    const prev = course.get('week');
    const week = prev ? (prev % 4) + 1 : 1;
    app.doc.transact(() => { course.set('week', week); course.set('date', today()); course.set('student', st); });
    app.lessonLog?.add('week', `${week}주차 수업 시작`, true);
    toast(`오늘은 ${st}님 ${week}주차 수업이에요`, { timeout: 6000, actions: [{ label: '주차 바꾸기', fn: () => app.course.pick() }] });
  }
  on('peers', () => setTimeout(ensureWeek, 1500));
  on('mode', () => setTimeout(ensureWeek, 1500));

  const info = () => {
    const isToday = course.get('date') === today();
    // 지금 방에 있는 레슨생이 오늘 처음 기록된 학생과 다르면(같은 날 다음 학생) 지금 있는 학생으로
    const here = [...app.peers.values()].filter(p => p.role !== 'teacher').map(p => p.name).filter(Boolean);
    const saved = course.get('student');
    const student = (isTeacher() ? (here.length && !here.includes(saved) ? here.join(', ') : saved || studentNow()) : app.me?.name) || '';
    const week = course.get('week') || null;
    return { date: today(), student, week, isToday };
  };
  app.course = {
    info,
    // 폴더·파일 이름: "2026-12-02 김민수 3주차" (정보가 없으면 방 코드)
    label() {
      const i = info();
      return safe([i.date, i.student || app.roomId, i.week ? `${i.week}주차` : ''].filter(Boolean).join(' '));
    },
    title() {
      const i = info();
      return [i.date, i.student, i.week ? `${i.week}주차` : null].filter(Boolean).join(' · ');
    },
    set(week) {
      app.doc.transact(() => { course.set('week', week); course.set('date', today()); if (!course.get('student') && studentNow()) course.set('student', studentNow()); });
      app.lessonLog?.add('week', `주차 변경: ${week}주차`, true);
      toast(`${week}주차로 바꿨어요`);
    },
    pick() {
      const cur = course.get('week');
      menu(document.querySelector('#btnArchive'), [
        { title: '이번 수업 주차 (4주마다 다시 1주차)' },
        ...[1, 2, 3, 4].map(w => ({ label: `${w}주차`, checked: cur === w, onClick: () => app.course.set(w) })),
      ], { align: 'right' });
    },
  };
}
