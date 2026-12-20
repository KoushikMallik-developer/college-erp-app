// The business rules on missing, blank and odd input: old records without newer fields must not break anything.
import { describe, expect, it } from 'vitest';
import { attendanceBySubject, attendanceEntries, attendanceStreak, classLine, currentSlots, docRows, gpa, parseGradeScale, periodChoices, periodTimes, sameSubject, semesterPlan, subjectFromRow } from '../src/lib/calc.js';

describe('records with fields missing', () => {
  it('counts attendance documents that have no marks yet', () => {
    expect(attendanceBySubject([{ subjectId: 'a' }, { subjectId: 'a', records: { d20260101_1: 'LEAVE', d20260102_1: 'OTHER' } }]).a).toMatchObject({ present: 0, absent: 0, leave: 1, percent: null });
    expect(attendanceEntries([{}, { records: { bad: 'PRESENT', d20260101_2: 'PRESENT' } }])).toEqual([{ id: 'd20260101_2', date: '2026-01-01', period: 2, status: 'PRESENT' }]);
    expect(attendanceStreak([{}])).toBe(0);
  });

  it('matches subjects whose name or code is blank', () => {
    expect(sameSubject({ name: 'Lab' }, { name: ' lab ', code: '' })).toBe(true);
    expect(sameSubject(null, {})).toBe(false);
  });

  it('keeps the saved names on a slot whose subject and teacher are gone', () => {
    const [slot] = currentSlots([{ subjectName: 'Old', facultyName: 'Gone', assignmentId: 'x' }], {}, {}, {});
    expect(slot).toMatchObject({ subjectName: 'Old', facultyName: 'Gone', ended: false });
  });

  it('labels a period with no clock time by its number', () => {
    expect(periodChoices([{ assignmentId: 'a', dayOfWeek: 1, period: 3 }], 'a', '2026-09-07')[0].label).toBe('3');
  });

  it('turns documents with empty, nested and date values into rows', () => {
    const [head, row] = docRows([{ id: '1', a: null, b: { x: 1 }, c: { toDate: () => new Date('2026-01-01T00:00:00Z') } }]);
    expect(head).toEqual(['id', 'a', 'b', 'c']);
    expect(row).toEqual(['1', '', '{"x":1}', '2026-01-01T00:00:00.000Z']);
  });
});

describe('odd input', () => {
  it('has no grade points without papers or below the lowest band', () => {
    expect(gpa([])).toBeNull();
    expect(gpa([{ marks: 45, maxMarks: 100, passMarks: 40 }], [[90, 10]])).toBe(0);
    expect(parseGradeScale(undefined)).toBeNull();
    expect(parseGradeScale('90:10, 90:9')).toBeNull();
  });

  it('gives no periods for unreadable times', () => {
    expect(periodTimes(undefined, '10:00', 50)).toEqual([]);
    expect(periodTimes('09:00', '10:00', 2)).toEqual([]);
  });

  it('writes the year of a class, however high', () => {
    expect(classLine('CSE', 7, 'A')).toBe('CSE · 4th year · A');
    expect(classLine('', '', 'A')).toBe('A');
  });

  it('plans nothing for a course with no length, and names a department without a code by its name', () => {
    const course = { id: 'c', duration: 1 };
    expect(semesterPlan({ id: 'c' }, [{ id: 'd', courseId: 'c' }], [])).toEqual([]);
    expect(semesterPlan(course, [{ id: 'd', courseId: 'c', name: 'Maths' }], [])[0].name).toBe('Maths Semester 1');
  });

  it('imports a subject for a course with no length, and rejects blank numbers', () => {
    const courses = [{ id: 'c', code: 'X', name: 'X' }];
    const departments = [{ id: 'd', courseId: 'c', code: 'Y' }];
    const row = { courseCode: 'x', departmentCode: 'y', name: 'n', code: 'k', semester: '9', maxMarks: '100', passMarks: '0' };
    expect(subjectFromRow(row, courses, departments, []).semesterNumber).toBe(9);
    expect(() => subjectFromRow({ ...row, semester: '' }, courses, departments, [])).toThrow('from 1.');
    expect(() => subjectFromRow({ ...row, courseCode: undefined }, courses, departments, [])).toThrow('No active course');
  });
});
