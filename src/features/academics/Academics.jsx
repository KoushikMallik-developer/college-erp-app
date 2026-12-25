import { useRef, useState } from 'react';
import { doc, orderBy, query, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useCtx } from '../../app/AuthProvider';
import { tcol, tdoc } from '../../lib/tenant';
import { audit } from '../../lib/audit';
import { assignmentClash, sectionLabels, semesterLabels, semesterNumberClash, subjectTaken, taughtIn, timeClash } from '../../lib/calc';
import { assertNotTaught, byId, chunk, deleteAssignment, enrolledNote, list, openFilter, removeFromTimetable, setSubjectNameOnClasses } from '../../lib/data';
import { Alert, Badge, Button, Loading, Modal, PageHeader, SearchBox, Select, Switch, Table, Tabs, hasText, toOptions, useAction, useAsync, useForm, useConfirm } from '../../components/ui';
import CrudPage, { RefFilters } from './CrudPage';
import AddSections from './AddSections';
import ImportSubjects from './ImportSubjects';

const STATUS = [{ value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }];
const ref = (collection, label = 'name') => ({ collection, label });
const statusField = { name: 'status', label: 'Status', options: STATUS, default: 'ACTIVE' };
const notTaught = (collection) => (iid, id, name) => assertNotTaught(iid, collection, id, name);
const enrolled = (collection) => (iid, id) => enrolledNote(iid, collection, id);
const day = (t) => t?.toDate?.().toLocaleDateString() ?? '';

const CONFIGS = {
  departments: {
    // A course (B.Tech, BBA, MCA...) has many departments; the same department code can repeat in another course.
    collection: 'departments', singular: 'department', columns: ['name', 'code', 'courseId', 'status'], toggle: true, beforeInactive: notTaught('departments'), inactiveNote: enrolled('departments'), unique: ['code'], scope: 'courseId',
    lockedWhenUsed: { fields: ['courseId'], by: ['semesters', 'subjects', 'students'], key: 'departmentId', message: 'This department has semesters, subjects or students, so it cannot move to another course.' },
    usedBy: [['semesters', 'departmentId'], ['subjects', 'departmentId'], ['faculty', 'departmentId'], ['students', 'departmentId']],
    review: (id, d) => d.courseId,
    fields: [
      { name: 'courseId', label: 'Course', ref: ref('courses') },
      { name: 'name', label: 'Name' }, { name: 'code', label: 'Code' },
      { name: 'status', label: 'Status', options: STATUS, default: 'ACTIVE' },
    ],
  },
  courses: {
    collection: 'courses', singular: 'course', toggle: true, beforeInactive: notTaught('courses'), inactiveNote: enrolled('courses'), review: (id) => id, reviewButton: 'Semesters', columns: ['name', 'code', 'duration', 'status'], unique: ['code'], drop: ['departmentId'], // courses used to point at a department; now departments point at a course
    usedBy: [['departments', 'courseId'], ['subjects', 'courseId'], ['semesters', 'courseId'], ['sections', 'courseId'], ['students', 'courseId'], ['enrollments', 'courseId'], ['exams', 'courseId']],
    fields: [
      { name: 'name', label: 'Name' }, { name: 'code', label: 'Code' },
      { name: 'duration', label: 'Duration (semesters)', type: 'number', min: 1, max: 20, step: 1 },
      { name: 'status', label: 'Status', options: STATUS, default: 'ACTIVE' },
      { name: 'departments', label: 'Departments (optional)', type: 'departments', hint: 'One per line: Name, CODE. Semesters are proposed for each.' },
    ],
  },
  subjects: {
    collection: 'subjects', singular: 'subject', columns: ['name', 'code', 'courseId', 'departmentId', 'semesterNumber', 'maxMarks', 'passMarks', 'status'], toggle: true, importForm: ImportSubjects,
    usedBy: [['teachingAssignments', 'subjectId'], ['examSubjects', 'subjectId']],
    lockedWhenUsed: { fields: ['courseId', 'departmentId', 'semesterNumber'], by: ['teachingAssignments', 'examSubjects'], key: 'subjectId', message: 'This subject has teachers or exam papers, so it cannot move to another course, department or semester.' },
    onSaved: (iid, id, data, today, isNew) => !isNew && setSubjectNameOnClasses(iid, id, data.name, today),
    check: (d, lookups, record, rows) => {
      if (d.status === 'INACTIVE') return '';
      if (d.passMarks > d.maxMarks) return 'Pass marks cannot be more than the maximum marks.';
      // Older duplicates stay editable until one of these fields changes.
      const moved = !record.id || record.status === 'INACTIVE' || ['name', 'code', 'courseId', 'departmentId', 'semesterNumber'].some((k) => d[k] !== record[k]);
      if (moved && subjectTaken(d, rows.filter((s) => s.id !== record.id && s.status !== 'INACTIVE'))) return 'This subject already exists in this department and semester.';
      const course = lookups.courseId[d.courseId];
      return course?.duration && d.semesterNumber > course.duration ? `${course.name} has only ${course.duration} semesters.` : '';
    },
    fields: [
      { name: 'name', label: 'Name' }, { name: 'code', label: 'Code' },
      { name: 'courseId', label: 'Course', ref: ref('courses') },
      { name: 'departmentId', label: 'Department', ref: ref('departments'), within: 'courseId' },
      { name: 'semesterNumber', label: 'Semester number', type: 'number', min: 1, step: 1 },
      { name: 'maxMarks', label: 'Default max marks', type: 'number', min: 1 },
      { name: 'passMarks', label: 'Default pass marks', type: 'number', min: 0 },
      statusField,
    ],
  },
  semesters: {
    collection: 'semesters', singular: 'semester', columns: ['name', 'courseId', 'departmentId', 'number', 'status'], toggle: true, beforeInactive: notTaught('semesters'), inactiveNote: enrolled('semesters'),
    lockedWhenUsed: { fields: ['courseId', 'departmentId', 'number'], by: ['enrollments', 'teachingAssignments', 'exams'] },
    // One active semester per department and number, none past the course's duration. Older duplicates stay editable.
    check: (d, lookups, record, rows) => {
      if (d.status === 'INACTIVE') return '';
      const moved = !record.id || record.status === 'INACTIVE' || d.number !== record.number || d.departmentId !== record.departmentId;
      return moved ? semesterNumberClash({ ...d, id: record.id }, lookups.courseId[d.courseId], rows) : '';
    },
    usedBy: [['sections', 'semesterId'], ['enrollments', 'semesterId'], ['teachingAssignments', 'semesterId'], ['exams', 'semesterId']],
    copiedTo: { collection: 'sections', by: 'semesterId', fields: ['courseId', 'departmentId'] },
    fields: [
      { name: 'name', label: 'Name', hint: 'e.g. CSE Semester 1' },
      { name: 'courseId', label: 'Course', ref: ref('courses') },
      { name: 'departmentId', label: 'Department', ref: ref('departments'), within: 'courseId' },
      { name: 'number', label: 'Semester number', type: 'number', min: 1, step: 1 },
      { name: 'status', label: 'Status', options: STATUS, default: 'ACTIVE' },
    ],
  },
  sections: {
    collection: 'sections', singular: 'section', columns: ['name', 'courseId', 'departmentId', 'semesterId', 'room', 'status'], toggle: true, createForm: AddSections,
    lockedWhenUsed: { fields: ['courseId', 'departmentId', 'semesterId'], by: ['enrollments', 'teachingAssignments'], key: 'sectionId' },
    labels: (l) => ({ semesterId: byId(semesterLabels(Object.values(l.semesterId), l.departmentId, l.courseId)) }),
    // The semester says where a section sits; older sections carry no copy of their own.
    fill: (r, lookups) => { const s = lookups.semesterId[r.semesterId]; return { ...r, courseId: s?.courseId ?? r.courseId, departmentId: s?.departmentId ?? r.departmentId }; },
    usedBy: [['enrollments', 'sectionId'], ['teachingAssignments', 'sectionId'], ['timetableSlots', 'sectionId']],
    fields: [
      { name: 'name', label: 'Section name', hint: 'e.g. Section A' },
      { name: 'courseId', label: 'Course', ref: ref('courses') },
      { name: 'departmentId', label: 'Department', ref: ref('departments'), within: 'courseId' },
      { name: 'semesterId', label: 'Semester', ref: ref('semesters', 'label'), within: ['courseId', 'departmentId'], copy: { courseId: 'courseId', departmentId: 'departmentId' } },
      { name: 'room', label: 'Default room', required: false },
      statusField,
    ],
  },
};

// The order a college is set up in: a course has departments; each department has semesters; each semester has sections
// and its own subjects; then teachers are assigned. A student's academic year (2025-2029) is student data, not part of this.
const TABS = [
  ['courses', 'Courses'], ['departments', 'Departments'], ['semesters', 'Semesters'],
  ['sections', 'Sections'], ['subjects', 'Subjects'], ['assignments', 'Teaching assignments'],
];

export default function Academics() {
  const [tab, setTab] = useState('courses');
  return (
    <>
      <PageHeader title="Academics" />
      <Tabs tabs={TABS.map(([value, label]) => ({ value, label }))} value={tab} onChange={setTab} />
      {tab === 'assignments' ? <Assignments /> : <CrudPage key={tab} config={CONFIGS[tab]} />}
    </>
  );
}

// A teacher is never edited on an assignment: a replacement creates a new one and deactivates the old one,
// so the old teacher loses write access and the new teacher gets their own attendance documents.
function Assignments() {
  const { iid, uid, today } = useCtx();
  const [mode, setMode] = useState(null); // { replace?: assignment }
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState({});
  const [ended, setEnded] = useState(false); // ended assignments pile up every year, so they are read only when asked for
  const { data, loading, error, reload } = useAsync(async () => {
    const [open, assignments, faculty, subjects, sections] = await Promise.all([
      openFilter(iid),
      list(ended ? query(tcol(iid, 'teachingAssignments'), orderBy('createdAt', 'desc')) : query(tcol(iid, 'teachingAssignments'), where('active', '==', true))),
      list(tcol(iid, 'faculty')),
      list(tcol(iid, 'subjects')),
      list(tcol(iid, 'sections')),
    ]);
    const { courses, departments, semesters } = open;
    const active = faculty.filter((f) => f.status === 'ACTIVE').sort((x, y) => x.name.localeCompare(y.name));
    assignments.sort((x, y) => (y.createdAt?.toMillis?.() ?? 0) - (x.createdAt?.toMillis?.() ?? 0));
    return { open, assignments, faculty: active, F: byId(faculty), subjects, sections, C: byId(courses), D: byId(departments), SM: byId(semesters), S: byId(subjects), SE: byId(sections) };
  }, [iid, ended]);
  const action = useAction();
  const confirm = useConfirm();

  if (loading) return <Loading />;
  if (error) return <Alert kind="error">{error.message}</Alert>;

  const subjectOf = (a) => data.S[a.subjectId]?.name ?? a.subjectName ?? '—';
  const teacherOf = (a) => data.F[a.facultyId]?.name ?? a.facultyName;
  // Read from the teacher's own record: an assignment made inactive before the flag existed does not carry it.
  const needsTeacher = (a) => a.teacherInactive || data.F[a.facultyId]?.status !== 'ACTIVE';
  const statusOf = (a) => (!a.active ? 'Replaced / ended' : needsTeacher(a) ? 'Needs a teacher' : 'Active');
  // Where a class sits comes from its semester; the section is the fallback for older records.
  const place = (a) => {
    const semester = data.SM[a.semesterId], section = data.SE[a.sectionId];
    return { courseId: semester?.courseId ?? section?.courseId, departmentId: semester?.departmentId ?? section?.departmentId, semesterId: a.semesterId, sectionId: a.sectionId };
  };
  const named = (map, id) => map[id]?.name ?? '—';
  const fields = [
    { name: 'courseId', label: 'Course', ref: {} },
    { name: 'departmentId', label: 'Department', ref: {}, within: 'courseId' },
    { name: 'semesterId', label: 'Semester', ref: { label: 'label' }, within: ['courseId', 'departmentId'] },
    { name: 'sectionId', label: 'Section', ref: { label: 'label' }, within: ['courseId', 'departmentId', 'semesterId'] },
  ];
  const semesters = byId(semesterLabels(Object.values(data.SM), data.D, data.C));
  const lookups = {
    courseId: data.C, departmentId: data.D, semesterId: semesters,
    sectionId: byId(sectionLabels(data.sections, Object.values(semesters))),
  };
  const shownRows = data.assignments.filter((a) => {
    const at = place(a);
    return fields.every((f) => !filters[f.name] || at[f.name] === filters[f.name])
      && hasText(q, named(data.C, at.courseId), named(data.D, at.departmentId), named(data.SM, at.semesterId), subjectOf(a), data.SE[a.sectionId]?.name, teacherOf(a), statusOf(a));
  });

  const deactivate = (a) =>
    action.run(async () => {
      // Its timetable periods go first, or the week still shows a class that nobody takes.
      await removeFromTimetable(iid, a.id, today());
      const batch = writeBatch(db);
      audit(batch, { iid, uid }, 'ASSIGNMENT_DEACTIVATED', 'teachingAssignments', a.id, { name: `${a.subjectName} — ${a.facultyName}` });
      batch.update(tdoc(iid, 'teachingAssignments', a.id), { active: false, endedAt: serverTimestamp(), updatedAt: serverTimestamp() });
      await batch.commit();
      reload();
    });

  // Only an ended one, and only if nothing was recorded under it: it then no longer holds its subject or section.
  const remove = (a) =>
    action.run(async () => {
      await deleteAssignment(iid, a.id, today(), (batch) =>
        audit(batch, { iid, uid }, 'ASSIGNMENT_DELETED', 'teachingAssignments', a.id, { name: `${subjectOf(a)} — ${teacherOf(a)}` }));
      reload();
    });

  return (
    <>
      <Alert kind="error">{action.error}</Alert>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={() => setMode({})}>Assign a teacher</Button>
        <RefFilters fields={fields} lookups={lookups} filters={filters} setFilters={setFilters} />
        <SearchBox value={q} onChange={setQ} />
        <Switch label="Show ended" checked={ended} onChange={setEnded} />
      </div>
      <Table
        filter={false}
        rows={shownRows}
        empty={q.trim() || Object.values(filters).some(Boolean) ? 'Nothing matches your search or filters.' : undefined}
        columns={[
          ...[['courseId', 'Course', data.C], ['departmentId', 'Department', data.D], ['semesterId', 'Semester', data.SM]]
            .map(([key, label, map]) => ({ key, label, text: (a) => named(map, place(a)[key]), render: (a) => named(map, place(a)[key]) })),
          { key: 'subject', label: 'Subject', text: subjectOf, render: subjectOf },
          { key: 'section', label: 'Section', text: (a) => data.SE[a.sectionId]?.name ?? '', render: (a) => data.SE[a.sectionId]?.name ?? '—' },
          { key: 'facultyName', label: 'Teacher', text: teacherOf, render: teacherOf },
          { key: 'createdAt', label: 'From', text: (a) => a.createdAt?.toMillis?.() ?? 0, render: (a) => day(a.createdAt) },
          { key: 'endedAt', label: 'Until', text: (a) => a.endedAt?.toMillis?.() ?? 0, render: (a) => day(a.endedAt) },
          { key: 'active', label: 'Status', text: statusOf, render: (a) => (!a.active ? <Badge>Replaced / ended</Badge> : needsTeacher(a) ? <Badge kind="warn">Needs a teacher</Badge> : <Badge kind="ok">Active</Badge>) },
        ]}
        actions={(a) => (!a.active ? (
          <Button small variant="danger" disabled={action.busy} onClick={() => confirm.ask({ title: 'Delete this assignment?', body: `${subjectOf(a)}, ${teacherOf(a)}, is removed for good. One with attendance, marks, posted work or materials cannot be deleted.`, label: 'Delete' }, () => remove(a))}>Delete</Button>
        ) : (
          <>
            <Button small onClick={() => setMode({ replace: a })}>Replace teacher</Button>{' '}
            <Button small variant="danger" disabled={action.busy} onClick={() => confirm.ask({ title: 'End this assignment?', body: `${needsTeacher(a) ? 'This class of' : `${teacherOf(a)} stops teaching`} ${subjectOf(a)}${needsTeacher(a) ? ' is closed' : ''}. Its timetable periods are removed. Past attendance and marks stay.`, label: 'End assignment' }, () => deactivate(a))}>End</Button>
          </>
        ))}
      />
      {confirm.dialog}
      {mode && <AssignForm data={data} replace={mode.replace} onClose={(saved) => { setMode(null); if (saved) reload(); }} />}
    </>
  );
}

function AssignForm({ data, replace, onClose }) {
  const { iid, uid } = useCtx();
  const { values, bind, set } = useForm({
    facultyId: '', subjectId: replace?.subjectId ?? '', sectionId: replace?.sectionId ?? '',
  });
  const { busy, error, run } = useAction();
  const replaced = useRef(false); // once the first save went through, closing must refresh the list even if later periods failed
  const F = byId(data.faculty);
  const teacherName = (a) => data.F[a.facultyId]?.name ?? a.facultyName;
  // Several courses can have a subject with the same name, so say which course, code and semester each one is.
  const sectionOptions = data.sections.filter((x) => data.open(x) || x.id === replace?.sectionId)
    .map((x) => ({ value: x.id, label: [x.name, data.C[x.courseId]?.name, data.D[x.departmentId]?.name, data.SM[x.semesterId]?.name].filter(Boolean).join(' · ') }));
  const picked = data.SE[values.sectionId];
  const pickedSemester = data.SM[picked?.semesterId];
  const subjectOptions = data.subjects.filter((x) => x.id === replace?.subjectId || (data.open(x) && picked && taughtIn(x, picked, pickedSemester)))
    .map((x) => ({ value: x.id, label: [x.name, x.code && `(${x.code})`, x.semesterNumber && `Sem ${x.semesterNumber}`].filter(Boolean).join(' ') }));

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      if (replace && values.facultyId === replace.facultyId) throw new Error('Choose a different teacher.');
      // A class has one teacher; a second one would make its register and timetable ambiguous. Read now, not from when the
      // page opened. shortcut: not in the rules, so two admins saving in the same second both succeed.
      const clash = assignmentClash(await list(query(tcol(iid, 'teachingAssignments'), where('sectionId', '==', values.sectionId))), data.S, values.subjectId, replace?.id);
      if (clash?.ended) throw new Error('This assignment was already ended or replaced. Close this and reload the page.');
      if (clash) throw new Error(`${teacherName(clash.taken)} already teaches this subject in this section. End that assignment first, or use Replace teacher on its row.`);
      const section = data.SE[values.sectionId];
      const faculty = F[values.facultyId];
      const subject = data.S[values.subjectId];
      // Checked before anything is written: the periods move in several saves.
      let moving = [];
      if (replace) {
        const slotsWhere = (field, value) => list(query(tcol(iid, 'timetableSlots'), where(field, '==', value)));
        const [ours, theirs] = await Promise.all([slotsWhere('assignmentId', replace.id), slotsWhere('facultyId', faculty.id)]);
        if (ours.some((s) => theirs.some((t) => t.dayOfWeek === s.dayOfWeek && (t.period === s.period || timeClash(t, s))))) {
          throw new Error('The new teacher is already booked in one of the timetable periods of this class. Change that slot first.');
        }
        moving = ours;
      }
      const batch = writeBatch(db);
      const ref = doc(tcol(iid, 'teachingAssignments'));
      // Move a timetable slot to the new teacher: swap the faculty lock and re-point the slot.
      const move = (into, slots) => slots.forEach((s) => {
        into.delete(tdoc(iid, 'timetableLocks', `faculty_${s.facultyId}_${s.dayOfWeek}_${s.period}`));
        into.set(tdoc(iid, 'timetableLocks', `faculty_${faculty.id}_${s.dayOfWeek}_${s.period}`), {
          slotId: s.id, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        });
        into.update(tdoc(iid, 'timetableSlots', s.id), {
          facultyId: faculty.id, facultyName: faculty.name, assignmentId: ref.id, updatedAt: serverTimestamp(),
        });
      });
      // A slot costs three rule lookups and a batch allows about 20, so five at a time.
      const [first = [], ...rest] = chunk(moving, 5);
      batch.set(ref, {
        facultyId: faculty.id, facultyName: faculty.name, subjectId: subject.id, subjectName: subject.name,
        sectionId: section.id, semesterId: section.semesterId,
        active: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      if (replace) {
        batch.update(tdoc(iid, 'teachingAssignments', replace.id), { active: false, endedAt: serverTimestamp(), updatedAt: serverTimestamp() });
        move(batch, first);
      }
      audit(batch, { iid, uid }, replace ? 'ASSIGNMENT_REPLACED' : 'ASSIGNMENT_CREATED', 'teachingAssignments', ref.id, {
        name: `${subject.name} — ${faculty.name}`, replaced: replace?.id ?? null,
      });
      try {
        await batch.commit();
      } catch (err) {
        if (err.code === 'permission-denied' && replace) {
          throw new Error('The new teacher is already booked in one of this class timetable periods. Change that slot first.');
        }
        throw err;
      }
      replaced.current = true;
      let left = moving.length - first.length;
      try {
        for (const part of rest) {
          const next = writeBatch(db);
          move(next, part);
          await next.commit();
          left -= part.length;
        }
      } catch {
        throw new Error(`The teacher was replaced, but ${left} timetable periods did not move. They show "assignment ended": open each one under Timetable and choose the new teacher.`);
      }
      onClose(true);
    });
  };

  return (
    <Modal title={replace ? 'Replace teacher' : 'Assign a teacher'} onClose={() => onClose(replaced.current)}>
      <form onSubmit={submit}>
        <Alert kind="error">{error}</Alert>
        {replace && <Alert kind="info">The current teacher loses write access to this class straight away. The new teacher starts with an empty register; earlier attendance stays with the old assignment. This class's timetable slots move to the new teacher.</Alert>}
        <div className="form-grid">
          <Select label="Teacher" required options={toOptions(data.faculty)} {...bind('facultyId')} />
          <Select label="Section" required disabled={!!replace} options={sectionOptions} value={values.sectionId} onChange={(v) => set((s) => ({ ...s, sectionId: v, subjectId: '' }))} />
          <Select label="Subject" required disabled={!!replace} options={subjectOptions} {...bind('subjectId')} hint={values.sectionId || replace ? undefined : 'Choose a section first.'} />
        </div>
        <div className="row mt-3">
          <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
          <Button onClick={() => onClose(replaced.current)}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}
