import { useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { collection, doc, getDoc, query, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useCtx } from '../../app/AuthProvider';
import { tcol, tdoc } from '../../lib/tenant';
import { audit } from '../../lib/audit';
import { academicYear, semesterLabels, underParent } from '../../lib/calc';
import { byId, commitLogin, createLogin, emailNewLogin, list, loadByIds, openFilter } from '../../lib/data';
import { useRemovePerson } from '../../lib/remove';
import FilePanel from '../../components/FilePanel';
import ReportCard from './ReportCard';
import { Alert, Badge, Button, Facts, Input, Loading, Modal, PageHeader, Select, Table, Tabs, toOptions, useAction, useAsync, useConfirm, useForm, useToast } from '../../components/ui';

export default function StudentDetail() {
  const { id } = useParams();
  const { iid, has } = useCtx();
  const [tab, setTab] = useState('profile');
  const { data: s, loading, error, reload } = useAsync(async () => {
    const snap = await getDoc(tdoc(iid, 'students', id));
    return snap.exists() ? { id: snap.id, ...snap.data() } : null;
  }, [iid, id]);

  if (loading) return <Loading />;
  if (error) return <Alert kind="error">{error.message}</Alert>;
  if (!s) return <><Alert kind="error">Student not found.</Alert><Link to="/students">Back to students</Link></>;
  return (
    <>
      <PageHeader title={s.name}>
        <Badge kind={s.status === 'ACTIVE' ? 'ok' : 'bad'}>{s.status}</Badge>
        <Link to="/students">Back to students</Link>
      </PageHeader>
      <Tabs
        value={tab} onChange={setTab}
        tabs={[{ value: 'profile', label: 'Profile' }, { value: 'enrollments', label: 'Enrollments' },
          ...(has('attendance') || has('exams') ? [{ value: 'report', label: 'Report card' }] : []),
          ...(has('parents') ? [{ value: 'parent', label: 'Parent login' }] : []),
          ...(has('documents') ? [{ value: 'documents', label: 'Documents' }] : [])]}
      />
      {tab === 'profile' && <Profile s={s} reload={reload} />}
      {tab === 'enrollments' && <Enrollments s={s} />}
      {tab === 'report' && <ReportCard student={s} />}
      {tab === 'parent' && <ParentLogin s={s} />}
      {tab === 'documents' && <FilePanel collection="students" ownerId={s.id} canUpload />}
    </>
  );
}

// A parent gets their own login that can only read this student's attendance, results, timetable, fees and announcements.
function ParentLogin({ s }) {
  const { iid, uid } = useCtx();
  const toast = useToast();
  const parents = useAsync(() => list(query(collection(db, 'users'), where('institutionId', '==', iid), where('role', '==', 'PARENT'), where('studentId', '==', s.id))), [iid, s.id]);
  const { values, bind, set } = useForm({ name: '', email: '' });
  const { busy, error, done, run } = useAction();

  const add = (e) => {
    e.preventDefault();
    run(async () => {
      const email = values.email.trim().toLowerCase();
      const parentUid = await createLogin(iid, 'PARENT', email);
      const batch = writeBatch(db);
      const auditId = audit(batch, { iid, uid }, 'PARENT_CREATED', 'users', parentUid, { name: values.name.trim(), student: s.name });
      batch.set(doc(db, 'users', parentUid), {
        institutionId: iid, role: 'PARENT', studentId: s.id, displayName: values.name.trim(), email, active: true, auditId,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      await commitLogin(batch, email);
      await emailNewLogin(email, toast);
      set({ name: '', email: '' });
      parents.reload();
    }, 'Login created.');
  };
  const toggle = (p) =>
    run(async () => {
      const batch = writeBatch(db);
      const auditId = audit(batch, { iid, uid }, p.active ? 'USER_DEACTIVATED' : 'USER_REACTIVATED', 'users', p.id, { name: p.displayName, role: 'PARENT' });
      batch.update(doc(db, 'users', p.id), { active: !p.active, auditId, updatedAt: serverTimestamp() });
      await batch.commit();
      parents.reload();
    });

  return (
    <>
      <div className="card">
        <h2>Parent logins</h2>
        <Alert kind="error">{error || parents.error?.message}</Alert>
        <Alert kind="ok">{done}</Alert>
        <Table
          rows={parents.data ?? []}
          empty="No parent login yet."
          columns={[{ key: 'displayName', label: 'Name' }, { key: 'email', label: 'Email' }, { key: 'active', label: 'Status', text: (p) => (p.active ? 'Active' : 'Blocked'), render: (p) => <Badge kind={p.active ? 'ok' : 'bad'}>{p.active ? 'Active' : 'Blocked'}</Badge> }]}
          actions={(p) => <Button small disabled={busy} onClick={() => toggle(p)}>{p.active ? 'Block' : 'Unblock'}</Button>}
        />
      </div>
      <form className="card" onSubmit={add}>
        <h2>Add a parent login</h2>
        <p className="muted mt-0">The parent gets an email to set a password. One email address can belong to one login in the whole system.</p>
        <div className="form-grid">
          <Input label="Parent's name" required maxLength={100} {...bind('name')} />
          <Input label="Parent's email" type="email" required {...bind('email')} />
        </div>
        <div className="row mt-3"><Button variant="primary" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create login'}</Button></div>
      </form>
    </>
  );
}

function Profile({ s, reload }) {
  const { iid, uid } = useCtx();
  const [editing, setEditing] = useState(false);
  const [login, setLogin] = useState(false);
  const { busy, error, done, run } = useAction();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const del = useRemovePerson('students', () => navigate('/students'));

  // One batch: the profile status, the login and a new audit entry. Changing only the status would leave the login working.
  const setActive = (active) =>
    run(async () => {
      const batch = writeBatch(db);
      const auditId = audit(batch, { iid, uid }, active ? 'STUDENT_REACTIVATED' : 'STUDENT_DEACTIVATED', 'students', s.id, { name: s.name });
      batch.update(tdoc(iid, 'students', s.id), { status: active ? 'ACTIVE' : 'INACTIVE', updatedAt: serverTimestamp() });
      if (s.uid) batch.update(doc(db, 'users', s.uid), { active, updatedAt: serverTimestamp(), auditId });
      if (!active) {
        // Otherwise class registers and marks sheets keep listing them, and publishing waits for their marks.
        const current = await list(query(tcol(iid, 'enrollments'), where('studentId', '==', s.id), where('status', '==', 'ACTIVE')));
        current.forEach((en) => batch.update(tdoc(iid, 'enrollments', en.id), { status: 'WITHDRAWN', updatedAt: serverTimestamp() }));
      }
      await batch.commit();
      reload();
    }, active ? 'Student reactivated. Enroll them again if they are back in a class.' : 'Student deactivated. Their login is blocked and their current enrollments are withdrawn.');

  return (
    <div className="card">
      <Alert kind="error">{error || del.error}</Alert>
      <Alert kind="ok">{done}</Alert>
      <Facts items={[['Enrollment number', s.enrollmentNumber], ['Email', s.email], ['Full name', s.name], ['Phone', s.phone], ['Admission date', s.admissionDate], ['Academic year', s.academicYear]]} />
      <div className="row">
        <Button variant="primary" disabled={busy} onClick={() => setEditing(true)}>Edit details</Button>
        {s.status === 'ACTIVE'
          ? <Button variant="danger" disabled={busy} onClick={() => confirm.ask({ title: `Deactivate ${s.name}?`, body: 'Their login is blocked and their current enrollments are withdrawn.', label: 'Deactivate' }, () => setActive(false))}>Deactivate</Button>
          : <Button disabled={busy} onClick={() => confirm.ask({ title: `Reactivate ${s.name}?`, body: 'Their login works again. You will need to enroll them in a class again.', label: 'Reactivate', danger: false }, () => setActive(true))}>Reactivate</Button>}
        <Button variant="danger" disabled={busy || del.busy} onClick={() => del.ask(s)}>Delete</Button>
      </div>
      {!s.uid && <p className="muted">This student has no login.{s.status === 'ACTIVE' && <> <Button small onClick={() => setLogin(true)}>Create a login</Button></>}</p>}
      {login && <GiveLogin s={s} onClose={(saved) => { setLogin(false); if (saved) reload(); }} />}
      {confirm.dialog}
      {del.dialog}
      {editing && <EditStudent s={s} onClose={(saved) => { setEditing(false); if (saved) reload(); }} />}
    </div>
  );
}

// A student added without an email has no login; this adds one later and records the email on the profile.
function GiveLogin({ s, onClose }) {
  const { iid, uid } = useCtx();
  const toast = useToast();
  const { values, bind } = useForm({ email: s.email ?? '' });
  const { busy, error, run } = useAction();
  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      const email = values.email.trim().toLowerCase();
      const loginUid = await createLogin(iid, 'STUDENT', email);
      const batch = writeBatch(db);
      const auditId = audit(batch, { iid, uid }, 'STUDENT_LOGIN_CREATED', 'students', s.id, { name: s.name, email });
      batch.update(tdoc(iid, 'students', s.id), { email, uid: loginUid, updatedAt: serverTimestamp() });
      batch.set(doc(db, 'users', loginUid), {
        institutionId: iid, role: 'STUDENT', displayName: s.name, email, studentId: s.id, active: true, auditId,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      await commitLogin(batch, email);
      await emailNewLogin(email, toast);
      onClose(true);
    });
  };
  return (
    <Modal title={`Create a login for ${s.name}`} onClose={() => onClose(false)}>
      <form onSubmit={submit}>
        <Alert kind="error">{error}</Alert>
        <Input label="Email (they sign in with it)" type="email" required {...bind('email')} />
        <p className="muted">They get an email to set a password. The email cannot be changed afterwards.</p>
        <div className="row">
          <Button onClick={() => onClose(false)}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create login'}</Button>
        </div>
      </form>
    </Modal>
  );
}

// The departments and courses a student can join.
export async function joinable(iid) {
  const open = await openFilter(iid);
  return { departments: open.departments.filter(open), courses: open.courses.filter(open) };
}

export const departmentsOf = (refs, courseId) => (refs?.departments ?? []).filter((d) => underParent(d, 'courseId', courseId));

export function EditStudent({ s, onClose }) {
  const { iid, uid } = useCtx();
  const refs = useAsync(() => joinable(iid), [iid]);
  const { values, bind, set } = useForm({ name: s.name, phone: s.phone ?? '', admissionDate: s.admissionDate ?? '', academicYear: s.academicYear ?? '', courseId: s.courseId ?? '', departmentId: s.departmentId ?? '' });
  const { busy, error, run } = useAction();
  const save = (e) => {
    e.preventDefault();
    run(async () => {
      const name = values.name.trim();
      const years = academicYear(values.academicYear);
      if (values.academicYear.trim() && !years) throw new Error('Academic year must look like 2025-2029.'); // blank is allowed for students added before it existed
      const { courseId, departmentId, ...rest } = values;
      if (courseId && courseId !== s.courseId && !departmentId) throw new Error('Choose a department for the new course.');
      // A blank place keeps what the student has (their course or department may be closed and so not offered).
      const place = courseId && departmentId ? { courseId, departmentId } : {};
      const batch = writeBatch(db);
      batch.update(tdoc(iid, 'students', s.id), { ...rest, ...place, name, academicYear: years, updatedAt: serverTimestamp() });
      const renamed = name !== s.name;
      const moved = ['courseId', 'departmentId'].some((k) => s[k] && place[k] && place[k] !== s[k]);
      const auditId = audit(batch, { iid, uid }, renamed ? 'STUDENT_RENAMED' : 'STUDENT_UPDATED', 'students', s.id, {
        name, ...(renamed && { old: s.name }), ...(moved && { oldCourseId: s.courseId ?? null, courseId: place.courseId, oldDepartmentId: s.departmentId ?? null, departmentId: place.departmentId }),
      });
      if (renamed || moved) {
        // Class lists keep their own copy of the name. A class of the old course or department must not keep listing a student who left it.
        const enrollments = await list(query(tcol(iid, 'enrollments'), where('studentId', '==', s.id)));
        const semesters = moved ? await loadByIds(iid, 'semesters', enrollments.map((en) => en.semesterId)) : {};
        const left = (en) => moved && en.status === 'ACTIVE' && !['courseId', 'departmentId'].every((k) => underParent(semesters[en.semesterId] ?? {}, k, place[k]));
        enrollments.forEach((en) => batch.update(tdoc(iid, 'enrollments', en.id), {
          ...(renamed && { studentName: name }), ...(left(en) && { status: 'WITHDRAWN' }),
          updatedAt: (en.status === 'COMPLETED' && en.updatedAt) || serverTimestamp(), // when they finished: exams go by it (inExam)
        }));
      }
      if (renamed && s.uid) batch.update(doc(db, 'users', s.uid), { displayName: name, updatedAt: serverTimestamp(), auditId });
      await batch.commit();
      onClose(true);
    });
  };
  return (
    <Modal title="Edit student" onClose={() => onClose(false)}>
      <form onSubmit={save}>
        <Alert kind="error">{error}</Alert>
        <div className="form-grid">
          <Input label="Full name" required {...bind('name')} />
          <Input label="Phone" type="tel" {...bind('phone')} />
          <Input label="Admission date" type="date" {...bind('admissionDate')} />
          <Input label="Academic year" required={false} hint="e.g. 2025-2029" {...bind('academicYear')} />
          <Select label="Course" options={toOptions(refs.data?.courses ?? [])} value={values.courseId} onChange={(v) => set((x) => ({ ...x, courseId: v, departmentId: '' }))} />
          <Select label="Department" options={toOptions(departmentsOf(refs.data, values.courseId))} {...bind('departmentId')} />
        </div>
        <p className="muted">The enrollment number and email cannot be changed. Changing the course or department withdraws them from their current class; enroll them again afterwards.</p>
        <div className="row">
          <Button onClick={() => onClose(false)}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function Enrollments({ s }) {
  const { iid, uid } = useCtx();
  const { data, loading, error, reload } = useAsync(async () => {
    const [open, enrollments, sections] = await Promise.all([
      openFilter(iid),
      list(query(tcol(iid, 'enrollments'), where('studentId', '==', s.id))),
      list(tcol(iid, 'sections')),
    ]);
    return { open, enrollments, semesters: semesterLabels(open.semesters, byId(open.departments), byId(open.courses)), sections, SE: byId(sections) };
  }, [iid, s.id]);
  const [enrolling, setEnrolling] = useState(false);
  const { busy, error: err, run } = useAction();
  const confirm = useConfirm();

  if (loading) return <Loading />;
  if (error) return <Alert kind="error">{error.message}</Alert>;

  const setStatus = (en, status) =>
    run(async () => {
      const batch = writeBatch(db);
      audit(batch, { iid, uid }, `ENROLLMENT_${status}`, 'enrollments', en.id, { name: s.name });
      batch.update(tdoc(iid, 'enrollments', en.id), { status, updatedAt: serverTimestamp() });
      await batch.commit();
      reload();
    });

  return (
    <>
      <Alert kind="error">{err}</Alert>
      <Table
        rows={data.enrollments}
        empty="Not enrolled in any semester yet."
        columns={[
          { key: 'semesterId', label: 'Semester', render: (e) => data.semesters.find((x) => x.id === e.semesterId)?.label ?? e.semesterId },
          { key: 'sectionId', label: 'Section', render: (e) => data.SE[e.sectionId]?.name ?? '—' },
          { key: 'status', label: 'Status', render: (e) => <Badge kind={e.status === 'ACTIVE' ? 'ok' : e.status === 'WITHDRAWN' ? 'bad' : ''}>{e.status}</Badge> },
        ]}
        actions={(e) => e.status === 'ACTIVE' && (
          <>
            <Button small disabled={busy} onClick={() => confirm.ask({ title: 'Mark this enrollment completed?', body: `${s.name} finishes this semester.`, label: 'Mark completed', danger: false }, () => setStatus(e, 'COMPLETED'))}>Mark completed</Button>{' '}
            <Button small variant="danger" disabled={busy} onClick={() => confirm.ask({ title: 'Withdraw this student?', body: `${s.name} is removed from this class register and marks sheets.`, label: 'Withdraw' }, () => setStatus(e, 'WITHDRAWN'))}>Withdraw</Button>
          </>
        )}
      />
      <div className="row" style={{ marginTop: 16 }}>
        {s.status === 'ACTIVE'
          ? <Button variant="primary" onClick={() => setEnrolling(true)}>Enroll / change section</Button>
          : <p className="muted">Reactivate this student to enroll them.</p>}
      </div>
      {confirm.dialog}
      {enrolling && <EnrollModal s={s} data={data} onClose={(saved) => { setEnrolling(false); if (saved) reload(); }} />}
    </>
  );
}

function EnrollModal({ s, data, onClose }) {
  const { iid, uid } = useCtx();
  // Only the student's own course and department. A record from before either field fits any.
  const semesters = data.semesters.filter((x) => data.open(x) && underParent(x, 'courseId', s.courseId) && underParent(x, 'departmentId', s.departmentId));
  const { values, bind, set } = useForm({ semesterId: '', sectionId: '' });
  const { busy, error, run } = useAction();
  const submit = (ev) => {
    ev.preventDefault();
    run(async () => {
      const section = data.SE[values.sectionId];
      // ID = studentId_semesterId: one enrollment per period, and rules can find it with one lookup.
      const id = `${s.id}_${section.semesterId}`;
      const batch = writeBatch(db);
      audit(batch, { iid, uid }, 'STUDENT_ENROLLED', 'enrollments', id, { name: s.name });
      batch.set(tdoc(iid, 'enrollments', id), {
        studentId: s.id, studentName: s.name, enrollmentNumber: s.enrollmentNumber, courseId: section.courseId,
        semesterId: section.semesterId, sectionId: section.id,
        status: 'ACTIVE', enrolledAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      await batch.commit();
      onClose(true);
    });
  };
  return (
    <Modal title="Enroll or change section" onClose={() => onClose(false)}>
      <form onSubmit={submit}>
        <Alert kind="error">{error}</Alert>
        <div className="form-grid">
          <Select label="Semester" required options={toOptions(semesters, 'label')} value={values.semesterId}
            onChange={(v) => set((st) => ({ ...st, semesterId: v, sectionId: '' }))} />
          <Select label="Section" required options={toOptions(data.sections.filter((x) => x.semesterId === values.semesterId && data.open(x)))} {...bind('sectionId')} />
        </div>
        <div className="row">
          <Button onClick={() => onClose(false)}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Enroll'}</Button>
        </div>
      </form>
    </Modal>
  );
}
