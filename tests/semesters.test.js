import { expect, it } from 'vitest';
import { assignmentClash, nextSectionNames, parseDepartments, sectionLabels, semesterLabels, semesterNumberClash, semesterPlan, subjectFromRow } from '../src/lib/calc.js';

const departments = [{ id: 'd1', courseId: 'c', code: 'CSE' }, { id: 'd2', courseId: 'c', code: 'ECE', status: 'INACTIVE' }, { id: 'x', courseId: 'other', code: 'X' }];
const sem = (number, extra = {}) => ({ id: `s${number}`, courseId: 'c', departmentId: 'd1', number, name: `CSE Semester ${number}`, ...extra });
const brief = (plan) => plan.map((p) => `${p.kind} ${p.number} ${p.name}`);

it('proposes only the semesters an active department lacks', () => {
  expect(brief(semesterPlan({ id: 'c', duration: 3 }, departments, [sem(1)]))).toEqual(['create 2 CSE Semester 2', 'create 3 CSE Semester 3']);
  expect(semesterPlan({ id: 'c', duration: 1 }, departments, [sem(1)])).toEqual([]);
  // One from before departments counts for them all, so it is not doubled.
  expect(semesterPlan({ id: 'c', duration: 1 }, departments, [sem(1, { departmentId: undefined })])).toEqual([]);
});

it('retires the extra ones by name and status, and brings them back when the duration grows again', () => {
  const retire = semesterPlan({ id: 'c', duration: 1 }, departments, [sem(1), sem(2)]);
  expect(retire).toMatchObject([{ kind: 'retire', id: 's2', name: 'CSE Semester 2_old', status: 'INACTIVE' }]);
  const old = sem(2, { name: 'CSE Semester 2_old', status: 'INACTIVE' });
  expect(semesterPlan({ id: 'c', duration: 1 }, departments, [sem(1), old])).toEqual([]);
  expect(semesterPlan({ id: 'c', duration: 2 }, departments, [sem(1), old])).toMatchObject([{ kind: 'restore', id: 's2', name: 'CSE Semester 2', status: 'ACTIVE' }]);
  // One an admin switched off by hand is left as it is.
  expect(semesterPlan({ id: 'c', duration: 2 }, departments, [sem(1), sem(2, { status: 'INACTIVE' })])).toEqual([]);
});

it('proposes nothing new for an inactive course, and brings an old shared semester back once', () => {
  expect(semesterPlan({ id: 'c', duration: 2, status: 'INACTIVE' }, departments, [])).toEqual([]);
  const both = [departments[0], { id: 'd3', courseId: 'c', code: 'ME' }];
  const shared = sem(1, { departmentId: undefined, name: 'Semester 1_old', status: 'INACTIVE' });
  expect(semesterPlan({ id: 'c', duration: 1 }, both, [shared])).toHaveLength(1);
});

it('allows one running teacher for a subject in a section', () => {
  const subjects = { m: { name: 'Maths', code: 'M1' }, m2: { name: 'maths ', code: 'm1' }, p: { name: 'Physics', code: 'P1' } };
  const rows = [{ id: 'a1', subjectId: 'm', active: true }, { id: 'a0', subjectId: 'p', active: false }];
  expect(assignmentClash(rows, subjects, 'm2')).toEqual({ taken: rows[0] });
  expect(assignmentClash(rows, subjects, 'p')).toBeNull();
  expect(assignmentClash(rows, subjects, 'm', 'a1')).toBeNull();
  // Replacing one that another admin has already ended would add a second teacher.
  expect(assignmentClash(rows, subjects, 'p', 'a0')).toEqual({ ended: true });
});

it('names new sections with the letters not yet used', () => {
  expect(nextSectionNames([], 2)).toEqual(['Section A', 'Section B']);
  expect(nextSectionNames(['section a ', 'Section C'], 2)).toEqual(['Section B', 'Section D']);
  expect(nextSectionNames(['A', 'b'], 1)).toEqual(['Section C']);
  expect(() => nextSectionNames([], 0)).toThrow('1 to 26');
  expect(() => nextSectionNames(['Section A'], 26)).toThrow('1 to 25');
});

it('adds codes only to a semester name that is used twice', () => {
  const rows = [{ name: 'Semester 1', departmentId: 'd1', courseId: 'c' }, { name: 'Semester 1', departmentId: 'd2', courseId: 'c' }, { name: 'Semester 2', departmentId: 'd1', courseId: 'c' }];
  expect(semesterLabels(rows, { d1: { code: 'CSE' }, d2: { code: 'ECE' } }, { c: { code: 'BT' } }).map((s) => s.label)).toEqual(['Semester 1 (BT CSE)', 'Semester 1 (BT ECE)', 'Semester 2']);
});

it('reads a subject from a CSV row and refuses a bad or existing one', () => {
  const courses = [{ id: 'c', code: 'BT', name: 'B.Tech', duration: 8 }];
  const depts = [{ id: 'd1', courseId: 'c', code: 'CSE' }, { id: 'd2', courseId: 'c', code: 'ECE', status: 'INACTIVE' }];
  const row = { courseCode: 'bt', departmentCode: 'cse', semester: '1', name: 'Maths', code: 'M1', maxMarks: '100', passMarks: '40' };
  const data = subjectFromRow(row, courses, depts, []);
  expect(data).toMatchObject({ courseId: 'c', departmentId: 'd1', semesterNumber: 1, maxMarks: 100, passMarks: 40, status: 'ACTIVE' });
  expect(() => subjectFromRow(row, courses, depts, [data])).toThrow('already exists');
  expect(() => subjectFromRow(row, courses, depts, [{ ...data, departmentId: undefined }])).toThrow('already exists');
  for (const [bad, message] of [[{ courseCode: 'X' }, 'course'], [{ departmentCode: 'ECE' }, 'department'], [{ semester: '9' }, '1 to 8'], [{ passMarks: '101' }, 'pass marks'], [{ passMarks: '' }, 'pass marks'], [{ name: '' }, 'name']]) {
    expect(() => subjectFromRow({ ...row, ...bad }, courses, depts, [])).toThrow(message);
  }
});

it('reads departments from "Name, CODE" lines and refuses a bad or repeated one', () => {
  expect(parseDepartments('Computer Science, CSE\n\n Electronics, ECE ')).toEqual([{ name: 'Computer Science', code: 'CSE' }, { name: 'Electronics', code: 'ECE' }]);
  expect(parseDepartments(undefined)).toEqual([]);
  expect(() => parseDepartments('Computer Science')).toThrow('Name, CODE');
  expect(() => parseDepartments('A, x\nB, X')).toThrow('same code');
});

it('allows one active semester per department and number, within the course duration', () => {
  const course = { name: 'B.Tech', duration: 2 };
  const others = [sem(1), sem(2, { status: 'INACTIVE' })];
  expect(semesterNumberClash({ departmentId: 'd1', number: 1 }, course, others)).toContain('already semester 1');
  expect(semesterNumberClash({ id: 's1', departmentId: 'd1', number: 1 }, course, others)).toBe('');
  expect(semesterNumberClash({ departmentId: 'd1', number: 2 }, course, others)).toBe('');
  expect(semesterNumberClash({ departmentId: 'd1', number: 3 }, course, others)).toContain('only 2');
});

it('says which semester a section is in', () => {
  expect(sectionLabels([{ name: 'Section A', semesterId: 's1' }, { name: 'B' }], [{ id: 's1', label: 'CSE Semester 1' }]).map((s) => s.label)).toEqual(['Section A · CSE Semester 1', 'B']);
});
