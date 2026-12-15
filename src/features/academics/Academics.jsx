import { useState } from 'react';
import { doc, orderBy, query, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useCtx } from '../../app/AuthProvider';
import { tcol, tdoc } from '../../lib/tenant';
import { audit } from '../../lib/audit';
import { byId, list, openFilter, setSubjectNameOnClasses } from '../../lib/data';
import { Alert, Badge, Button, Loading, Modal, PageHeader, Select, Table, Tabs, toOptions, useAction, useAsync, useForm, useConfirm } from '../../components/ui';
import CrudPage from './CrudPage';

const STATUS = [{ value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }];
const ref = (collection, label = 'name') => ({ collection, label });
const day = (t) => t?.toDate?.().toLocaleDateString() ?? '';

const CONFIGS = {
  departments: {
    collection: 'departments', singular: 'department', columns: ['name', 'code', 'status'], unique: ['code'],
    usedBy: [['courses', 'departmentId'], ['faculty', 'departmentId'], ['students', 'departmentId']],
    fields: [
      { name: 'name', label: 'Name' }, { name: 'code', label: 'Code' },
      { name: 'status', label: 'Status', options: STATUS, default: 'ACTIVE' },
    ],
  },
  courses: {
    collection: 'courses', singular: 'course', columns: ['name', 'code', 'departmentId', 'duration', 'status'], unique: ['code'],
    usedBy: [['subjects', 'courseId'], ['semesters', 'courseId'], ['sections', 'courseId'], ['students', 'courseId'], ['enrollments', 'courseId'], ['exams', 'courseId']],
    fields: [
      { name: 'name', label: 'Name' }, { name: 'code', label: 'Code' },
      { name: 'departmentId', label: 'Department', ref: ref('departments') },
      { name: 'duration', label: 'Duration (semesters)', type: 'number', min: 1, step: 1 },
      { name: 'status', label: 'Status', options: STATUS, default: 'ACTIVE' },
    ],
  },
  subjects: {
    collection: 'subjects', singular: 'subject', columns: ['name', 'code', 'courseId', 'semesterNumber', 'maxMarks', 'passMarks'],
    usedBy: [['teachingAssignments', 'subjectId'], ['examSubjects', 'subjectId']],
    onSaved: (iid, id, data, today, isNew) => !isNew && setSubjectNameOnClasses(iid, id, data.name, today),
    check: (d, lookups) => {
      if (d.passMarks > d.maxMarks) return 'Pass marks cannot be more than the maximum marks.';
      const course = lookups.courseId[d.courseId];
      return course?.duration && d.semesterNumber > course.duration ? `${course.name} has only ${course.duration} semesters.` : '';
    },
    fields: [
      { name: 'name', label: 'Name' }, { name: 'code', label: 'Code' },
      { name: 'courseId', label: 'Course', ref: ref('courses') },
      { name: 'semesterNumber', label: 'Semester number', type: 'number', min: 1, step: 1 },
      { name: 'maxMarks', label: 'Default max marks', type: 'number', min: 1 },
      { name: 'passMarks', label: 'Default pass marks', type: 'number', min: 0 },
    ],
  },
  academicYears: {
    collection: 'academicYears', singular: 'academic year', orderBy: 'label', columns: ['label', 'startDate', 'endDate', 'active'], unique: ['label'],
    check: (d) => (d.endDate < d.startDate ? 'The end date cannot be before the start date.' : ''),
    // Only one year is "current": making this one current switches the others off.
    onSaved: async (iid, id, data) => {
      if (!data.active) return;
      const others = (await list(query(tcol(iid, 'academicYears'), where('active', '==', true)))).filter((y) => y.id !== id);
      if (!others.length) return;
      const batch = writeBatch(db);
      others.forEach((y) => batch.update(tdoc(iid, 'academicYears', y.id), { active: false, updatedAt: serverTimestamp() }));
      await batch.commit();
    },
    usedBy: [['semesters', 'academicYearId'], ['sections', 'academicYearId'], ['enrollments', 'academicYearId'], ['teachingAssignments', 'academicYearId'], ['exams', 'academicYearId']],
    fields: [
      { name: 'label', label: 'Label', hint: 'e.g. 2026-27' },
      { name: 'startDate', label: 'Start date', type: 'date' }, { name: 'endDate', label: 'End date', type: 'date' },
      { name: 'active', label: 'Current year', type: 'bool', default: false },
    ],
  },
  semesters: {
    collection: 'semesters', singular: 'semester', columns: ['name', 'courseId', 'academicYearId', 'number', 'startDate', 'endDate'],
    usedBy: [['sections', 'semesterId'], ['enrollments', 'semesterId'], ['teachingAssignments', 'semesterId'], ['exams', 'semesterId']],
    copiedTo: { collection: 'sections', by: 'semesterId', fields: ['courseId', 'academicYearId'] },
    check: (d) => (d.endDate < d.startDate ? 'The end date cannot be before the start date.' : ''),
    fields: [
      { name: 'name', label: 'Name', hint: 'e.g. BSc Sem 1 2026-27' },
      { name: 'courseId', label: 'Course', ref: ref('courses') },
      { name: 'academicYearId', label: 'Academic year', ref: ref('academicYears', 'label') },
      { name: 'number', label: 'Semester number', type: 'number', min: 1, step: 1 },
      { name: 'startDate', label: 'Start date', type: 'date' }, { name: 'endDate', label: 'End date', type: 'date' },
    ],
  },
  sections: {
    collection: 'sections', singular: 'section', columns: ['name', 'semesterId', 'room'],
    usedBy: [['enrollments', 'sectionId'], ['teachingAssignments', 'sectionId'], ['timetableSlots', 'sectionId']],
    fields: [
      { name: 'name', label: 'Section name', hint: 'e.g. Sem 1 - A' },
      { name: 'semesterId', label: 'Semester', ref: { collection: 'semesters', label: 'name' }, copy: { courseId: 'courseId', academicYearId: 'academicYearId' } },
      { name: 'room', label: 'Default room', required: false },
    ],
  },
};

const TABS = [
  ['departments', 'Departments'], ['courses', 'Courses'], ['subjects', 'Subjects'], ['academicYears', 'Academic years'],
  ['semesters', 'Semesters'], ['sections', 'Sections'], ['assignments', 'Teaching assignments'],
];

export default function Academics() {
  const [tab, setTab] = useState('departments');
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
  const { data, loading, error, reload } = useAsync(async () => {
    const [open, assignments, faculty, subjects, sections, courses] = await Promise.all([
      openFilter(iid, today()),
      list(query(tcol(iid, 'teachingAssignments'), orderBy('createdAt', 'desc'))),
      list(query(tcol(iid, 'faculty'), where('status', '==', 'ACTIVE'))).then((rows) => rows.sort((x, y) => x.name.localeCompare(y.name))),
      list(tcol(iid, 'subjects')),
      list(tcol(iid, 'sections')),
      list(tcol(iid, 'courses')),
    ]);
    return { open, assignments, faculty, subjects, sections, C: byId(courses), S: byId(subjects), SE: byId(sections) };
  }, [iid]);
  const action = useAction();
  const confirm = useConfirm();

  if (loading) return <Loading />;
  if (error) return <Alert kind="error">{error.message}</Alert>;

  const deactivate = (a) =>
    action.run(async () => {
      const batch = writeBatch(db);
      audit(batch, { iid, uid }, 'ASSIGNMENT_DEACTIVATED', 'teachingAssignments', a.id, { name: `${a.subjectName} — ${a.facultyName}` });
      batch.update(tdoc(iid, 'teachingAssignments', a.id), { active: false, endedAt: serverTimestamp(), updatedAt: serverTimestamp() });
      await batch.commit();
      reload();
    });

  return (
    <>
      <Alert kind="error">{action.error}</Alert>
      <div className="row mb-3">
        <Button variant="primary" onClick={() => setMode({})}>Assign a teacher</Button>
      </div>
      <Table
        rows={data.assignments}
        columns={[
          { key: 'subject', label: 'Subject', render: (a) => data.S[a.subjectId]?.name ?? a.subjectName ?? '—' },
          { key: 'section', label: 'Section', render: (a) => data.SE[a.sectionId]?.name ?? '—' },
          { key: 'facultyName', label: 'Teacher' },
          { key: 'createdAt', label: 'From', text: (a) => a.createdAt?.toMillis?.() ?? 0, render: (a) => day(a.createdAt) },
          { key: 'endedAt', label: 'Until', text: (a) => a.endedAt?.toMillis?.() ?? 0, render: (a) => day(a.endedAt) },
          { key: 'active', label: 'Status', render: (a) => (!a.active ? <Badge>Replaced / ended</Badge> : a.teacherInactive ? <Badge kind="warn">Needs a teacher</Badge> : <Badge kind="ok">Active</Badge>) },
        ]}
        actions={(a) => a.active && (
          <>
            <Button small onClick={() => setMode({ replace: a })}>Replace teacher</Button>{' '}
            <Button small variant="danger" disabled={action.busy} onClick={() => confirm.ask({ title: 'End this assignment?', body: `${a.teacherInactive ? 'This class of' : `${a.facultyName} stops teaching`} ${data.S[a.subjectId]?.name ?? a.subjectName}${a.teacherInactive ? ' is closed' : ''}. Past attendance and marks stay.`, label: 'End assignment' }, () => deactivate(a))}>End</Button>
          </>
        )}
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
  const F = byId(data.faculty);
  // Several courses can have a subject with the same name, so say which course, code and semester each one is.
  const courseName = (x) => data.C[x.courseId]?.name ?? '';
  const sectionOptions = data.sections.filter((x) => data.open(x) || x.id === replace?.sectionId)
    .map((x) => ({ value: x.id, label: [x.name, courseName(x)].filter(Boolean).join(' · ') }));
  const picked = data.SE[values.sectionId];
  const subjectOptions = data.subjects.filter((x) => x.id === replace?.subjectId || (data.open(x) && picked && x.courseId === picked.courseId))
    .map((x) => ({ value: x.id, label: [x.name, x.code && `(${x.code})`, x.semesterNumber && `Sem ${x.semesterNumber}`].filter(Boolean).join(' ') }));

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      if (replace && values.facultyId === replace.facultyId) throw new Error('Choose a different teacher.');
      // A class has one teacher; a second one would make its register and timetable ambiguous.
      const taken = !replace && data.assignments.find((x) => x.active && x.subjectId === values.subjectId && x.sectionId === values.sectionId);
      if (taken) throw new Error(`${taken.facultyName} already teaches this subject in this section. Use Replace teacher on that row.`);
      const section = data.SE[values.sectionId];
      const faculty = F[values.facultyId];
      const subject = data.S[values.subjectId];
      const batch = writeBatch(db);
      const ref = doc(tcol(iid, 'teachingAssignments'));
      batch.set(ref, {
        facultyId: faculty.id, facultyName: faculty.name, subjectId: subject.id, subjectName: subject.name,
        sectionId: section.id, semesterId: section.semesterId, academicYearId: section.academicYearId,
        active: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      if (replace) {
        batch.update(tdoc(iid, 'teachingAssignments', replace.id), { active: false, endedAt: serverTimestamp(), updatedAt: serverTimestamp() });
        // Move this class's timetable slots to the new teacher: swap the faculty lock and re-point the slot.
        const slots = await list(query(tcol(iid, 'timetableSlots'), where('assignmentId', '==', replace.id)));
        for (const s of slots) {
          batch.delete(tdoc(iid, 'timetableLocks', `faculty_${s.facultyId}_${s.dayOfWeek}_${s.period}`));
          batch.set(tdoc(iid, 'timetableLocks', `faculty_${faculty.id}_${s.dayOfWeek}_${s.period}`), {
            slotId: s.id, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
          });
          batch.update(tdoc(iid, 'timetableSlots', s.id), {
            facultyId: faculty.id, facultyName: faculty.name, assignmentId: ref.id, updatedAt: serverTimestamp(),
          });
        }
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
      onClose(true);
    });
  };

  return (
    <Modal title={replace ? 'Replace teacher' : 'Assign a teacher'} onClose={() => onClose(false)}>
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
          <Button onClick={() => onClose(false)}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}
