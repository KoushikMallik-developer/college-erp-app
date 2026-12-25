import { describe, expect, it } from 'vitest';
import { addDays, forAudience, timeClash, splitPromotion, addDays, overdueDays, toCsv, csvEscape, leaveOverlaps, parseCsv, applyChanges, attendanceAdvice, validLink, taskState, feeBalance, feeDebtors, validAmount, docRows, cgpa, DEFAULT_SCALE, gpa, parseGradeScale, scaleOf, classAlerts, classNow, defaultPeriod, periodChoices, academicYear, currentSlots, sameSubject, pickMark, underParent, sameClassGroup, taughtIn, generateTimetable, nowIn, periodTimes, slotLocks, attendanceBySubject, attendanceEntries, attendanceStreak, checkExam, groupByCost, computeResult, classLine, currentEnrollment, inExam, isOpen, enrollmentKey, percent, planAttendanceWrites, loginEmail, recordKey, roomKey, todayIn, validTimeZone } from '../src/lib/calc';

describe('attendance', () => {
  it('excludes leave from the percentage', () => {
    expect(percent(3, 1)).toBe(75);
    expect(percent(0, 0)).toBeNull();
  });

  it('lists the marks of a subject date by date, newest first, and skips keys it does not know', () => {
    const e = attendanceEntries([
      { assignmentId: 'a1', records: { d20261001_1: 'PRESENT', d20261003_2: 'ABSENT', bogus: 'PRESENT' } },
      { assignmentId: 'a2', records: { d20261003_1: 'LEAVE' } },
    ]);
    expect(e.map((x) => `${x.date}/${x.period}/${x.status}`)).toEqual(['2026-10-03/2/ABSENT', '2026-10-03/1/LEAVE', '2026-10-01/1/PRESENT']);
    expect(new Set(e.map((x) => x.id)).size).toBe(3);
  });

  it('totals records per subject across assignments', () => {
    const t = attendanceBySubject([
      { subjectId: 'm', records: { d20261001_1: 'PRESENT', d20261002_1: 'ABSENT', d20261003_1: 'LEAVE' } },
      { subjectId: 'm', records: { d20261004_1: 'PRESENT' } },
      { subjectId: 'p', records: { d20261001_2: 'ABSENT' } },
    ]);
    expect(t.m).toMatchObject({ present: 2, absent: 1, leave: 1, percent: 66.7 });
    expect(t.p.percent).toBe(0);
  });

  it('builds a valid field-path key', () => {
    expect(recordKey('2026-10-31', 2)).toBe('d20261031_2');
  });
});

describe('results', () => {
  const paper = (marks, extra = {}) => ({ marks, absent: false, maxMarks: 100, passMarks: 40, ...extra });

  it('passes only when every paper reaches its pass mark', () => {
    expect(computeResult([paper(60), paper(40)])).toMatchObject({ total: 100, maxTotal: 200, percentage: 50, passed: true });
    expect(computeResult([paper(90), paper(39)]).passed).toBe(false);
  });

  it('counts an absent paper as zero and fails it', () => {
    const r = computeResult([paper(80), paper(70, { absent: true })]);
    expect(r.total).toBe(80);
    expect(r.passed).toBe(false);
  });

  it('does not pass with no papers', () => {
    expect(computeResult([]).passed).toBe(false);
  });
});

describe('keys', () => {
  it('normalises enrollment numbers and rooms so case differences collide', () => {
    expect(enrollmentKey(' cs-001 ')).toBe(enrollmentKey('CS-001'));
    expect(roomKey(' Room 101 ')).toBe(roomKey('room 101'));
  });

  it('gives an enrollment number with slashes a key that can be a document id', () => {
    expect(enrollmentKey('2026/cse/014')).toBe('2026-CSE-014');
  });

  it('uses the college time zone for the calendar date', () => {
    const lateUtc = new Date('2026-10-30T20:00:00Z'); // 01:30 on the 31st in India
    expect(todayIn('Asia/Kolkata', lateUtc)).toBe('2026-10-31');
    expect(todayIn('UTC', lateUtc)).toBe('2026-10-30');
  });

  it('rejects a time zone typo before it is saved', () => {
    expect(validTimeZone('Asia/Kolkata')).toBe(true);
    expect(validTimeZone('Asia/Calcutta1')).toBe(false);
  });
});

describe('attendance write plan', () => {
  it('creates, adds, edits, and skips unchanged marks', () => {
    const roster = [1, 2, 3, 4].map((n) => ({ studentId: `s${n}` }));
    const saved = {
      s2: { records: { d1_1: 'PRESENT' } },
      s3: { records: { d2_1: 'PRESENT' } },
      s4: { records: { d2_1: 'ABSENT' } },
    };
    const plan = planAttendanceWrites(roster, saved, 'd2_1', () => 'ABSENT');
    expect(plan.map((p) => [p.student.studentId, p.kind])).toEqual([['s1', 'create'], ['s2', 'add'], ['s3', 'edit']]);
    expect(plan[2].old).toBe('PRESENT');
  });
});

describe('publish gate', () => {
  it('finds missing marks and marks under the wrong section, and passes a complete exam', () => {
    const enrollments = [
      { studentId: 's1', sectionId: 'A', enrollmentNumber: '1', studentName: 'One' },
      { studentId: 's2', sectionId: 'A', enrollmentNumber: '2', studentName: 'Two' },
      { studentId: 's3', sectionId: 'A', enrollmentNumber: '3', studentName: 'Three' },
    ];
    const examSubjects = [{ id: 'p1', subjectName: 'Maths' }];
    const marks = [
      { id: 'p1_s1', sectionId: 'A' }, // fine
      { id: 'p1_s2', sectionId: 'B' }, // entered under another section
      // s3 has none
    ];
    const r = checkExam({ enrollments, examSubjects, marks });
    expect(r.gaps.map((g) => g.student)).toEqual(['3 Three']);
    expect(r.wrongSection.map((w) => w.id)).toEqual(['p1_s2']);
    const ok = checkExam({ enrollments: enrollments.slice(0, 1), examSubjects, marks });
    expect([ok.gaps.length, ok.wrongSection.length]).toEqual([0, 0]);
  });
});

describe('batch grouping', () => {
  it('keeps each batch under the lookup cost limit and loses nothing', () => {
    const items = [1, 1, 2, 2, 0, 1, 2, 1].map((cost, id) => ({ cost, id }));
    const groups = groupByCost(items, 4);
    expect(groups.map((g) => g.reduce((n, i) => n + i.cost, 0)).every((n) => n <= 4)).toBe(true);
    expect(groups.flat().map((i) => i.id)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(groupByCost([], 4)).toEqual([]);
    expect(groupByCost([{ cost: 9 }], 4)).toHaveLength(1); // one oversized item still gets its own batch
  });
});

describe('login name', () => {
  it('maps a bare username to a fixed address and leaves emails alone', () => {
    expect(loginEmail(' Admin ')).toBe('admin@techomato.local');
    expect(loginEmail('A@B.com')).toBe('a@b.com');
  });
});

describe('attendance streak', () => {
  const doc = (records) => ({ records });
  it('counts the latest days present and stops at an absent day', () => {
    const docs = [doc({ d20261101_1: 'PRESENT', d20261102_1: 'PRESENT' }), doc({ d20261102_2: 'PRESENT', d20261103_1: 'PRESENT', d20261030_1: 'ABSENT' })];
    expect(attendanceStreak(docs)).toBe(3);
    expect(attendanceStreak([...docs, doc({ d20261102_3: 'ABSENT' })])).toBe(1);
  });
  it('skips leave-only days and is 0 with no records', () => {
    expect(attendanceStreak([doc({ d20261101_1: 'PRESENT', d20261102_1: 'LEAVE', d20261103_1: 'PRESENT' })])).toBe(2);
    expect(attendanceStreak([])).toBe(0);
  });
});

describe('automatic timetable', () => {
  const base = { sectionId: 'sec1', days: [1, 2, 3, 4, 5], periods: [1, 2, 3, 4, 5, 6], rooms: ['r1'], busy: new Set() };
  const reqs = [
    { id: 'math', facultyId: 'f1', perWeek: 5 },
    { id: 'phys', facultyId: 'f2', perWeek: 4 },
    { id: 'chem', facultyId: 'f1', perWeek: 3 }, // same teacher as maths: they can never overlap
  ];
  const clashes = (placements, key) => {
    const seen = new Set();
    for (const p of placements) {
      const k = key(p);
      if (seen.has(k)) return true;
      seen.add(k);
    }
    return false;
  };

  it('places every session with no teacher, room or section clash', () => {
    const { placements, unplaced } = generateTimetable({ ...base, requirements: reqs });
    expect(unplaced).toEqual([]);
    expect(placements).toHaveLength(12);
    const f = Object.fromEntries(reqs.map((r) => [r.id, r.facultyId]));
    expect(clashes(placements, (p) => `${f[p.id]}_${p.dayOfWeek}_${p.period}`)).toBe(false);
    expect(clashes(placements, (p) => `${p.dayOfWeek}_${p.period}`)).toBe(false); // one section, one class at a time
  });

  it('spreads a subject over different days when it can', () => {
    const { placements } = generateTimetable({ ...base, requirements: [{ id: 'math', facultyId: 'f1', perWeek: 5 }] });
    expect(new Set(placements.map((p) => p.dayOfWeek)).size).toBe(5);
  });

  it('keeps away from places that are already taken', () => {
    const busy = new Set(['faculty_f1_1_1', 'faculty_f1_1_2', 'room_r1_2_1', 'section_sec1_3_1']);
    const { placements } = generateTimetable({ ...base, busy, requirements: reqs });
    const at = (d, p) => placements.filter((x) => x.dayOfWeek === d && x.period === p);
    expect(at(1, 1).filter((x) => x.id === 'math' || x.id === 'chem')).toEqual([]);
    expect(at(2, 1)).toEqual([]);
    expect(at(3, 1)).toEqual([]);
  });

  it('says why a class could not be placed: the teacher is busy in other sections', () => {
    const busy = new Set(Array.from({ length: 28 }, (_, i) => `faculty_f1_${Math.floor(i / 6) + 1}_${(i % 6) + 1}`));
    const r = generateTimetable({ ...base, busy, requirements: [{ id: 'math', facultyId: 'f1', perWeek: 5 }] });
    expect(r.unplaced).toEqual([{ id: 'math', missing: r.unplaced[0].missing, why: 'teacher' }]);
    expect(r.unplaced[0].missing).toBeGreaterThan(0);
  });

  it('uses the next room when the first is taken, and reports what cannot fit', () => {
    const busy = new Set(['room_r1_1_1']);
    const two = generateTimetable({ ...base, rooms: ['r1', 'r2'], busy, requirements: [{ id: 'math', facultyId: 'f1', perWeek: 30 }] });
    expect(two.placements.find((p) => p.dayOfWeek === 1 && p.period === 1)?.roomKey).toBe('r2');
    const full = generateTimetable({ ...base, requirements: [{ id: 'math', facultyId: 'f1', perWeek: 31 }] });
    expect(full.unplaced).toEqual([{ id: 'math', missing: 1, why: 'section' }]);
    expect(full.placements).toHaveLength(30);
  });

  it('gives the same answer for the same input, and slotLocks names three places', () => {
    const a = generateTimetable({ ...base, requirements: reqs });
    expect(generateTimetable({ ...base, requirements: reqs })).toEqual(a);
    expect(slotLocks({ roomKey: 'r1', facultyId: 'f1', sectionId: 'sec1', dayOfWeek: 2, period: 3 }))
      .toEqual(['room_r1_2_3', 'faculty_f1_2_3', 'section_sec1_2_3']);
  });
});

describe('csvEscape', () => {
  it('quotes cells and neutralises spreadsheet formulas', () => {
    expect(csvEscape('Asha "A"')).toBe('"Asha ""A"""');
    expect(csvEscape('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvEscape('@SUM(A1)')).toBe(`"'@SUM(A1)"`);
    expect(csvEscape('-5')).toBe('"-5"'); // a plain negative number is not a formula
    expect(csvEscape('+91 98765 43210')).toBe(`"'+91 98765 43210"`); // Excel would read this as a formula and show #NULL!
    expect(csvEscape(null)).toBe('""');
  });
});

describe('leaveOverlaps', () => {
  const L = (fromDate, toDate, status = 'APPROVED') => ({ kind: 'LEAVE', fromDate, toDate, status });
  it('finds waiting or approved leave that shares a day, and ignores the rest', () => {
    const all = [L('2026-11-02', '2026-11-04'), L('2026-11-10', '2026-11-10', 'REJECTED'), { kind: 'GRIEVANCE', status: 'PENDING' }];
    expect(leaveOverlaps(all, '2026-11-04', '2026-11-06')).toHaveLength(1); // touching on one day
    expect(leaveOverlaps(all, '2026-11-05', '2026-11-06')).toHaveLength(0);
    expect(leaveOverlaps(all, '2026-11-10', '2026-11-10')).toHaveLength(0); // rejected does not block
  });
});

describe('parseCsv', () => {
  it('reads quotes, commas and line breaks inside cells, CRLF, a BOM and blank lines', () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, y","say ""hi"""\n\n"two\nlines",z')).toEqual([['a', 'b'], ['x, y', 'say "hi"'], ['two\nlines', 'z']]);
    expect(parseCsv('a,b,')).toEqual([['a', 'b', '']]);
    expect(parseCsv('')).toEqual([]);
  });
  it('round-trips what toCsv wrote', () => {
    const rows = [['n', 'v'], ['A "q"', '1,5']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
});

describe('library dates', () => {
  it('adds days across month and year ends', () => {
    expect(addDays('2026-07-02', 14)).toBe('2026-07-16');
    expect(addDays('2026-12-25', 14)).toBe('2027-01-08');
  });
  it('counts overdue days: due 15 July, back 17 July is 2; on time or early is 0', () => {
    expect(overdueDays('2026-07-15', '2026-07-17')).toBe(2);
    expect(overdueDays('2026-07-15', '2026-07-15')).toBe(0);
    expect(overdueDays('2026-07-15', '2026-07-10')).toBe(0);
  });
});

describe('promotion', () => {
  it('leaves students who already have a target enrollment', () => {
    const r = splitPromotion([{ studentId: 'a' }, { studentId: 'b' }], [{ studentId: 'b' }, { studentId: 'z' }]);
    expect(r.move).toEqual([{ studentId: 'a' }]);
    expect(r.skipped).toEqual([{ studentId: 'b' }]);
  });
});

describe('periodTimes', () => {
  it('cuts the day into classes and drops a part that does not fit', () => {
    expect(periodTimes('09:00', '10:45', 50)).toEqual([['09:00', '09:50'], ['09:50', '10:40']]);
  });
  it('gives nothing for an end before the start or a bad length', () => {
    expect(periodTimes('10:00', '09:00', 45)).toEqual([]);
    expect(periodTimes('09:00', '16:00', 0)).toEqual([]);
    expect(periodTimes('', '16:00', 45)).toEqual([]);
  });
});

describe('class now and alerts', () => {
  const slots = [
    { id: 'a', dayOfWeek: 1, startTime: '09:00', endTime: '09:45', subjectName: 'Maths' },
    { id: 'b', dayOfWeek: 1, startTime: '09:45', endTime: '10:30', subjectName: 'Physics' },
    { id: 'c', dayOfWeek: 2, startTime: '09:00', endTime: '09:45', subjectName: 'Tuesday' },
    { id: 'd', dayOfWeek: 1, subjectName: 'No time' },
  ];
  it('finds the class in progress and the next one, only for that day', () => {
    expect(classNow(slots, 1, 9 * 60 + 50)).toMatchObject({ current: { id: 'b' }, next: undefined });
    expect(classNow(slots, 1, 8 * 60)).toMatchObject({ current: undefined, next: { id: 'a' } });
    expect(classNow(slots, 1, 9 * 60 + 45).current.id).toBe('b'); // the end minute belongs to the next class
  });
  it('alerts only inside the short windows', () => {
    const kinds = (m) => classAlerts(slots, 1, m).map((x) => `${x.slot.id}:${x.kind}`);
    expect(kinds(8 * 60 + 52)).toEqual(['a:upcoming']);
    expect(kinds(9 * 60 + 2)).toEqual(['a:started']);
    expect(kinds(9 * 60 + 45)).toEqual(['a:ended', 'b:started']);
    expect(kinds(14 * 60)).toEqual([]);
  });
  it('reads the weekday and clock in the college time zone', () => {
    // Monday 2026-11-02 23:30 UTC is already Tuesday 05:00 in Kolkata
    expect(nowIn('Asia/Kolkata', new Date('2026-11-02T23:30:00Z'))).toEqual({ day: 2, minutes: 300 });
  });
});

describe('one-day changes', () => {
  const slots = [
    { id: 'a', dayOfWeek: 1, startTime: '09:00', endTime: '09:45', subjectName: 'Maths', facultyName: 'Rao' },
    { id: 'b', dayOfWeek: 1, startTime: '10:00', endTime: '10:45', subjectName: 'Physics', facultyName: 'Iyer' },
  ];
  const sub = { slotId: 'a', type: 'SUBSTITUTE', substituteFacultyId: 'f2', substituteFacultyName: 'Das', reason: 'Fever' };
  it('a cancelled class stays listed but never counts as current, next, or an alert', () => {
    const out = applyChanges(slots, [{ slotId: 'a', type: 'CANCELLED' }], null);
    expect(out[0].off).toBe('CANCELLED');
    expect(classNow(out, 1, 9 * 60 + 10)).toMatchObject({ current: undefined, next: { id: 'b' } });
    expect(classAlerts(out, 1, 9 * 60 + 2)).toEqual([]);
  });
  it('a student sees the substitute name; the away teacher sees it covered; the substitute gets the class', () => {
    expect(applyChanges(slots, [sub], null)[0]).toMatchObject({ facultyName: 'Das', substitute: true });
    expect(applyChanges(slots, [sub], 'f1')[0]).toMatchObject({ off: 'COVERED', facultyName: 'Das' });
    const theirs = applyChanges([], [{ ...sub, dayOfWeek: 1, startTime: '09:00', endTime: '09:45', subjectName: 'Maths' }], 'f2');
    expect(theirs).toHaveLength(1);
    expect(classNow(theirs, 1, 9 * 60 + 10).current).toMatchObject({ subjectName: 'Maths', substitute: true });
    expect(applyChanges([], [sub], 'f3')).toHaveLength(0); // an unrelated teacher gets nothing
  });
});

describe('attendance period choices', () => {
  const slots = [
    { assignmentId: 'x', dayOfWeek: 1, period: 3, startTime: '11:00', endTime: '11:45' },
    { assignmentId: 'x', dayOfWeek: 1, period: 1, startTime: '09:00', endTime: '09:45' },
    { assignmentId: 'x', dayOfWeek: 2, period: 2, startTime: '10:00', endTime: '10:45' },
  ];
  it('lists only that class on that weekday, in order, and falls back to 1-8', () => {
    expect(periodChoices(slots, 'x', '2026-11-02').map((c) => c.value)).toEqual(['1', '3']); // a Monday
    expect(periodChoices(slots, 'x', '2026-11-04')).toHaveLength(8); // Wednesday: no lessons
  });
  it('picks the running lesson today, the next before it, the last after it, the first on other days', () => {
    const c = periodChoices(slots, 'x', '2026-11-02');
    expect(defaultPeriod(c, true, 9 * 60 + 10)).toBe('1');
    expect(defaultPeriod(c, true, 10 * 60)).toBe('3');
    expect(defaultPeriod(c, true, 15 * 60)).toBe('3');
    expect(defaultPeriod(c, false, 11 * 60 + 10)).toBe('1');
  });
});

describe('attendance advice', () => {
  it('says how many classes to attend to get back to 75%, and how many can be missed above it', () => {
    expect(attendanceAdvice(0, 0)).toBeNull();
    expect(attendanceAdvice(6, 4)).toEqual({ ok: false, need: 6 }); // 6/10 -> 12/16 = 75%
    expect(attendanceAdvice(8, 2)).toEqual({ ok: true, spare: 0 }); // 80%: floor(800/75)=10, 10 taken
    expect(attendanceAdvice(9, 1)).toEqual({ ok: true, spare: 2 }); // floor(900/75)=12, 10 taken
    const a = attendanceAdvice(6, 4); // the promise must hold: attending `need` more reaches the target
    expect(((6 + a.need) / (10 + a.need)) * 100).toBeGreaterThanOrEqual(75);
    expect(((6 + a.need - 1) / (10 + a.need - 1)) * 100).toBeLessThan(75);
  });
});

describe('grade points', () => {
  const paper = (marks, over = {}) => ({ marks, maxMarks: 100, passMarks: 40, absent: false, ...over });
  it('reads a scale and refuses a broken one', () => {
    expect(parseGradeScale('70:8, 90:10, 80:9')).toEqual([[90, 10], [80, 9], [70, 8]]);
    for (const bad of ['', 'abc', '90:11', '90:10, 90:9', '101:5', '90']) expect(parseGradeScale(bad)).toBeNull();
  });
  it('averages the papers, and a failed or absent paper earns 0', () => {
    expect(gpa([paper(95), paper(85)])).toBe(9.5);
    expect(gpa([paper(95), paper(35)])).toBe(5); // 35 is under the pass mark
    expect(gpa([paper(95), paper(0, { absent: true })])).toBe(5);
    expect(gpa([paper(45, { passMarks: 50 })])).toBe(0); // above the 40 band but under this paper's pass mark
    expect(gpa([])).toBeNull();
  });
  it('uses the college scale when it has one, and CGPA is the mean of the exams', () => {
    expect(gpa([paper(75)], [[70, 7]])).toBe(7);
    expect(cgpa([{ subjects: [paper(95)] }, { subjects: [paper(85)] }])).toBe(9.5);
    expect(cgpa([])).toBeNull();
    expect(scaleOf({ academicSettings: { gradeScale: '50:10' } })).toEqual([[50, 10]]);
    expect(scaleOf({ academicSettings: { gradeScale: 'nonsense' } })).toEqual(DEFAULT_SCALE);
  });
});

describe('docRows', () => {
  it('makes one column per field, with id first, dates as text and maps as JSON', () => {
    const rows = docRows([{ id: 'a', name: 'Asha', at: { toDate: () => new Date('2026-11-02T00:00:00Z') } }, { id: 'b', records: { d1: 'PRESENT' } }]);
    expect(rows[0]).toEqual(['id', 'at', 'name', 'records']);
    expect(rows[1]).toEqual(['a', '2026-11-02T00:00:00.000Z', 'Asha', '']);
    expect(rows[2]).toEqual(['b', '', '', '{"d1":"PRESENT"}']);
    expect(docRows([])).toEqual([[]]);
  });
});

describe('fee ledger', () => {
  const e = (studentId, type, amount) => ({ studentId, studentName: studentId.toUpperCase(), type, amount });
  it('adds in paise so 0.1 + 0.2 stays 0.3, and shows a credit as negative', () => {
    expect(feeBalance([e('a', 'CHARGE', 0.1), e('a', 'CHARGE', 0.2)])).toEqual({ charged: 0.3, paid: 0, due: 0.3 });
    expect(feeBalance([e('a', 'CHARGE', 1000), e('a', 'PAYMENT', 400)])).toEqual({ charged: 1000, paid: 400, due: 600 });
    expect(feeBalance([e('a', 'CHARGE', 100), e('a', 'PAYMENT', 150)]).due).toBe(-50);
    expect(feeBalance([])).toEqual({ charged: 0, paid: 0, due: 0 });
  });
  it('lists only students who owe, biggest first', () => {
    const rows = feeDebtors([e('a', 'CHARGE', 500), e('b', 'CHARGE', 900), e('b', 'PAYMENT', 100), e('c', 'CHARGE', 50), e('c', 'PAYMENT', 50)]);
    expect(rows.map((r) => [r.studentId, r.due])).toEqual([['b', 800], ['a', 500]]);
  });
  it('accepts money with at most two decimals and refuses the rest', () => {
    for (const ok of ['1', '1200', '1200.5', '1200.55']) expect(validAmount(ok)).toBe(true);
    for (const bad of ['', '0', '-5', '12.345', 'abc', '1e5', '123456789']) expect(validAmount(bad)).toBe(false);
  });
});

describe('assignment links and state', () => {
  it('accepts https links only', () => {
    expect(validLink('https://drive.google.com/file/d/abc/view')).toBe(true);
    for (const bad of ['', 'http://x.com/a', 'javascript:alert(1)', 'https://', 'https://a b.com', `https://x.com/${'a'.repeat(500)}`]) expect(validLink(bad)).toBe(false);
  });
  it('says submitted, overdue or open', () => {
    expect(taskState('2026-11-05', '2026-11-06', true)).toBe('submitted');
    expect(taskState('2026-11-05', '2026-11-06', false)).toBe('overdue');
    expect(taskState('2026-11-06', '2026-11-06', false)).toBe('open'); // due today still counts
  });
});

it('writes a student class line, leaving out what is missing', () => {
  expect(classLine('Science', 1, 'Section A')).toBe('Science · 1st year · Section A');
  expect(classLine('Science', 4, 'Section A')).toBe('Science · 2nd year · Section A');
  expect(classLine('Science', '6', 'Section A')).toBe('Science · 3rd year · Section A'); // a number typed as text
  expect(classLine(undefined, undefined, 'Section A')).toBe('Section A');
  expect(classLine(undefined, 0, undefined)).toBe('');
});

it('takes the enrollment made last as the current one, whatever order they arrive in', () => {
  const on = (id, ms) => ({ id, enrolledAt: ms && { toMillis: () => ms } });
  expect(currentEnrollment([on('sem1', 100), on('sem3', 300), on('sem2', 200)]).id).toBe('sem3');
  expect(currentEnrollment([on('undated'), on('sem1', 100)]).id).toBe('sem1');
  expect(currentEnrollment([])).toBeUndefined();
});

it('counts a finished class for an exam only if it was still there when the exam was held or entered', () => {
  const on = (iso) => ({ toMillis: () => Date.parse(iso) });
  const takes = (e, exam) => inExam({ startDate: '2026-12-01', createdAt: on('2026-11-10'), ...exam })({ status: 'COMPLETED', ...e });
  expect(takes({ updatedAt: on('2026-01-05') })).toBe(false); // last year's class
  expect(takes({ updatedAt: on('2026-11-20') })).toBe(true); // moved on before the exam was held
  expect(takes({ updatedAt: on('2027-01-05') }, { createdAt: on('2027-01-20') })).toBe(true); // the exam was entered late
  expect(takes({ updatedAt: on('2026-12-20'), status: 'WITHDRAWN' })).toBe(false);
  expect(takes({ status: 'ACTIVE' })).toBe(true);
});

it('offers nothing that is inactive or under something inactive, and ignores any academic year', () => {
  const refs = {
    departments: { off: { status: 'INACTIVE' }, on: { status: 'ACTIVE' } },
    courses: { c: { departmentId: 'on' }, dead: { departmentId: 'off' } }, // an older course still names its department
    semesters: { live: { courseId: 'c' }, old: { courseId: 'c', academicYearId: 'long-gone' } },
  };
  const open = (d) => isOpen(d, refs);
  expect(open({ semesterId: 'live' })).toBe(true);
  expect(open({ semesterId: 'old' })).toBe(true); // an academic year on an older record does not matter
  expect(open({ semesterId: 'live', courseId: 'dead' })).toBe(true); // stale copies on a section are ignored
  expect(open({ courseId: 'dead' })).toBe(false); // its department is inactive
  expect(open({ status: 'INACTIVE' })).toBe(false);
  expect(open({ courseId: 'gone' })).toBe(true); // a broken link hides nothing
});

it('a student academic year is two years in order, tidied to 2025-2029', () => {
  expect(academicYear('2025-2029')).toBe('2025-2029');
  expect(academicYear(' 2026 - 2030 ')).toBe('2026-2030');
  expect(academicYear('2029-2025')).toBe(''); // ends before it starts
  expect(academicYear('2026-27')).toBe(''); // the old style
  expect(academicYear('')).toBe('');
  expect(academicYear(undefined)).toBe('');
});

it('a section is taught the subjects of its own department and semester, and older records match on course', () => {
  const section = { courseId: 'bt', departmentId: 'cse' };
  const sem = { number: 1 };
  expect(taughtIn({ courseId: 'bt', departmentId: 'cse', semesterNumber: 1 }, section, sem)).toBe(true);
  expect(taughtIn({ courseId: 'bt', departmentId: 'ece', semesterNumber: 1 }, section, sem)).toBe(false); // another department
  expect(taughtIn({ courseId: 'bt', departmentId: 'cse', semesterNumber: 2 }, section, sem)).toBe(false); // another semester
  expect(taughtIn({ courseId: 'mba', departmentId: 'cse', semesterNumber: 1 }, section, sem)).toBe(false); // another course
  expect(taughtIn({ courseId: 'bt' }, section, sem)).toBe(true); // an older subject: course alone
  expect(taughtIn({ courseId: 'bt', departmentId: 'ece', semesterNumber: 3 }, { courseId: 'bt' }, undefined)).toBe(true); // an older section
});

it('a department is hidden when its course is inactive, and so is everything under it', () => {
  const refs = {
    courses: { live: { status: 'ACTIVE' }, dead: { status: 'INACTIVE' } },
    departments: { cse: { courseId: 'live' }, old: { courseId: 'dead' } },
    semesters: { a: { courseId: 'live', departmentId: 'cse' }, b: { courseId: 'dead', departmentId: 'old' } },
  };
  const open = (d) => isOpen(d, refs);
  expect(open({ departmentId: 'cse' })).toBe(true);
  expect(open({ departmentId: 'old' })).toBe(false);
  expect(open({ semesterId: 'a' })).toBe(true);
  expect(open({ semesterId: 'b' })).toBe(false);
});

it('the last 7 days start six days back, across a month and a year', () => {
  expect(addDays('2027-01-03', -6)).toBe('2026-12-28');
});

it('a class is promoted only within its own course and department', () => {
  const from = { courseId: 'c1', departmentId: 'd1' };
  expect(sameClassGroup(from, { courseId: 'c1', departmentId: 'd1' })).toBe(true);
  expect(sameClassGroup(from, { courseId: 'c1', departmentId: 'd2' })).toBe(false);
  expect(sameClassGroup(from, { courseId: 'c2', departmentId: 'd1' })).toBe(false);
  expect(sameClassGroup(from, { courseId: 'c1' })).toBe(true); // an older section with no department
});

it('a record with no parent fits under any, and every other one only under its own', () => {
  expect(underParent({ courseId: 'c1' }, 'courseId', 'c1')).toBe(true);
  expect(underParent({ courseId: 'c2' }, 'courseId', 'c1')).toBe(false);
  expect(underParent({}, 'courseId', 'c1')).toBe(true);
  expect(underParent({ courseId: 'c2' }, 'courseId', '')).toBe(true);
});

it('the timetable shows names as they are today, and says when nobody takes a class', () => {
  const slot = { subjectId: 's', subjectName: 'Mechanics ureqc', facultyId: 'f', facultyName: 'Old', assignmentId: 'a' };
  const [now] = currentSlots([slot], { s: { name: 'Mechanics' } }, { f: { name: 'Meera', status: 'ACTIVE' } }, { a: { active: true } });
  expect([now.subjectName, now.facultyName, now.ended]).toEqual(['Mechanics', 'Meera', false]);
  expect(currentSlots([slot], {}, { f: { name: 'Meera', status: 'INACTIVE' } }, {})[0].facultyName).toBe('No teacher');
  expect(currentSlots([slot], {}, {}, { a: { active: false } })[0]).toMatchObject({ facultyName: 'No teacher', ended: true, subjectName: 'Mechanics ureqc' });
});

it('pressing the chosen faculty status again takes it back, and clears a saved mark', () => {
  expect(pickMark({}, 'f', 'PRESENT', undefined)).toEqual({ f: 'PRESENT' });
  expect(pickMark({ f: 'PRESENT' }, 'f', 'PRESENT', undefined)).toEqual({});
  expect(pickMark({}, 'f', 'ABSENT', 'ABSENT')).toEqual({ f: '' }); // clear what was saved
  expect(pickMark({ f: '' }, 'f', 'ABSENT', 'ABSENT')).toEqual({}); // and undo the clearing
});

it('the same subject entered twice is one, but a lab with its own code is not', () => {
  expect(sameSubject({ name: 'Physics', code: 'PH101' }, { name: ' physics', code: 'ph101 ' })).toBe(true);
  expect(sameSubject({ name: 'Physics', code: 'PH101' }, { name: 'Physics', code: 'PH101L' })).toBe(false);
  expect(sameSubject(undefined, { name: 'Physics' })).toBe(false);
});

describe('who and when', () => {
  it('finds periods that overlap by the clock', () => {
    const at = (startTime, endTime, dayOfWeek = 1) => ({ dayOfWeek, startTime, endTime });
    expect(timeClash(at('10:00', '10:50'), at('10:30', '11:20'))).toBe(true);
    expect(timeClash(at('10:00', '10:50'), at('10:50', '11:40'))).toBe(false);
    expect(timeClash(at('10:00', '10:50'), at('10:00', '10:50', 2))).toBe(false);
    expect(timeClash({ dayOfWeek: 1 }, at('10:00', '10:50'))).toBe(false);
  });
  it('shows a parent what students see', () => {
    const forStudents = { audienceRoles: ['STUDENT'] };
    expect([forAudience(forStudents, 'PARENT'), forAudience(forStudents, 'FACULTY'), forAudience(forStudents, 'SUPER_ADMIN'), forAudience({}, 'FACULTY')]).toEqual([true, false, true, true]);
  });
});
