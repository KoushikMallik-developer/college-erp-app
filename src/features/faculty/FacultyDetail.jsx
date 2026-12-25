import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { doc, getDoc, query, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useCtx } from '../../app/AuthProvider';
import { tcol, tdoc } from '../../lib/tenant';
import { audit } from '../../lib/audit';
import { assertCodeFree, employeeCode, list, setTeacherOnClasses } from '../../lib/data';
import { useRemovePerson } from '../../lib/remove';
import FilePanel from '../../components/FilePanel';
import { Alert, Badge, Button, Facts, Input, Loading, Modal, PageHeader, Select, Table, Tabs, toOptions, useAction, useAsync, useConfirm, useForm } from '../../components/ui';

export default function FacultyDetail() {
  const { id } = useParams();
  const { iid, has } = useCtx();
  const [tab, setTab] = useState('profile');
  const { data: f, loading, error, reload } = useAsync(async () => {
    const snap = await getDoc(tdoc(iid, 'faculty', id));
    return snap.exists() ? { id: snap.id, ...snap.data() } : null;
  }, [iid, id]);

  if (loading) return <Loading />;
  if (error) return <Alert kind="error">{error.message}</Alert>;
  if (!f) return <><Alert kind="error">Faculty member not found.</Alert><Link to="/faculty">Back to faculty</Link></>;
  return (
    <>
      <PageHeader title={f.name}>
        <Badge kind={f.status === 'ACTIVE' ? 'ok' : 'bad'}>{f.status}</Badge>
        <Link to="/faculty">Back to faculty</Link>
      </PageHeader>
      <Tabs value={tab} onChange={setTab}
        tabs={[{ value: 'profile', label: 'Profile' }, { value: 'classes', label: 'Classes' }, ...(has('attendance') ? [{ value: 'attendance', label: 'Attendance' }] : []), ...(has('documents') ? [{ value: 'documents', label: 'Documents' }] : [])]} />
      {tab === 'profile' && <Profile f={f} reload={reload} />}
      {tab === 'classes' && <Classes f={f} />}
      {tab === 'attendance' && <AttendanceHistory f={f} />}
      {tab === 'documents' && <FilePanel collection="faculty" ownerId={f.id} canUpload />}
    </>
  );
}

function Profile({ f, reload }) {
  const { iid, uid, today } = useCtx();
  const [editing, setEditing] = useState(false);
  const { busy, error, done, run } = useAction();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const del = useRemovePerson('faculty', () => navigate('/faculty'));

  const setActive = (active) =>
    run(async () => {
      // Classes first: if this fails the profile is unchanged and the button can be pressed again.
      await setTeacherOnClasses(iid, f.id, f.name, !active, today());
      const batch = writeBatch(db);
      const auditId = audit(batch, { iid, uid }, active ? 'FACULTY_REACTIVATED' : 'FACULTY_DEACTIVATED', 'faculty', f.id, { name: f.name });
      batch.update(tdoc(iid, 'faculty', f.id), { status: active ? 'ACTIVE' : 'INACTIVE', updatedAt: serverTimestamp() });
      if (f.uid) batch.update(doc(db, 'users', f.uid), { active, updatedAt: serverTimestamp(), auditId });
      await batch.commit();
      reload();
    }, active ? 'Reactivated.' : 'Deactivated. Their login is blocked and their classes show "No teacher". Replace them under Academics.');

  return (
    <div className="card">
      <Alert kind="error">{error || del.error}</Alert>
      <Alert kind="ok">{done}</Alert>
      <Facts items={[['Employee code', f.employeeCode], ['Email', f.email], ['Full name', f.name], ['Phone', f.phone], ['Designation', f.designation]]} />
      <div className="row">
        <Button variant="primary" disabled={busy} onClick={() => setEditing(true)}>Edit details</Button>
        {f.status === 'ACTIVE'
          ? <Button variant="danger" disabled={busy} onClick={() => confirm.ask({ title: `Deactivate ${f.name}?`, body: 'Their login is blocked and their classes show "No teacher" until you replace them under Academics.', label: 'Deactivate' }, () => setActive(false))}>Deactivate</Button>
          : <Button disabled={busy} onClick={() => confirm.ask({ title: `Reactivate ${f.name}?`, body: 'Their login works again.', label: 'Reactivate', danger: false }, () => setActive(true))}>Reactivate</Button>}
        <Button variant="danger" disabled={busy || del.busy} onClick={() => del.ask(f)}>Delete</Button>
      </div>
      {confirm.dialog}
      {del.dialog}
      {editing && <EditFaculty f={f} onClose={(saved) => { setEditing(false); if (saved) reload(); }} />}
    </div>
  );
}

export function EditFaculty({ f, onClose }) {
  const { iid, uid, today } = useCtx();
  const { values, bind } = useForm({ name: f.name, employeeCode: f.employeeCode ?? '', phone: f.phone ?? '', designation: f.designation ?? '', departmentId: f.departmentId ?? '' });
  const { busy, error, run } = useAction();
  // Their own department stays in the list even when it has been retired.
  const departments = useAsync(async () => (await list(tcol(iid, 'departments'))).filter((d) => d.status !== 'INACTIVE' || d.id === f.departmentId), [iid]);
  const save = (e) => {
    e.preventDefault();
    run(async () => {
      const name = values.name.trim();
      const code = employeeCode(values.employeeCode);
      if (code !== f.employeeCode) await assertCodeFree(iid, code, f.id);
      // On every save, not only on a rename, so saving repairs classes still showing a teacher who is inactive.
      // Read the status now: someone may have deactivated this teacher while the form was open.
      const status = (await getDoc(tdoc(iid, 'faculty', f.id))).data()?.status;
      await setTeacherOnClasses(iid, f.id, name, status === 'INACTIVE', today());
      const batch = writeBatch(db);
      batch.update(tdoc(iid, 'faculty', f.id), { ...values, name, employeeCode: code, updatedAt: serverTimestamp() });
      const renamed = name !== f.name;
      const auditId = audit(batch, { iid, uid }, renamed ? 'FACULTY_RENAMED' : 'FACULTY_UPDATED', 'faculty', f.id, { name, ...(renamed && { old: f.name }), ...(code !== f.employeeCode && { oldCode: f.employeeCode, newCode: code }) });
      if (renamed && f.uid) batch.update(doc(db, 'users', f.uid), { displayName: name, updatedAt: serverTimestamp(), auditId });
      await batch.commit();
      onClose(true);
    });
  };
  return (
    <Modal title="Edit faculty member" onClose={() => onClose(false)}>
      <form onSubmit={save}>
        <Alert kind="error">{error}</Alert>
        <div className="form-grid">
          <Input label="Full name" required {...bind('name')} />
          <Input label="Employee code" required {...bind('employeeCode')} />
          <Input label="Phone" type="tel" {...bind('phone')} />
          <Select label="Department" options={toOptions(departments.data ?? [])} {...bind('departmentId')} />
          <Input label="Designation" {...bind('designation')} />
        </div>
        <p className="muted">The email cannot be changed: it is the faculty member's sign-in.</p>
        <div className="row">
          <Button onClick={() => onClose(false)}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function Classes({ f }) {
  const { iid } = useCtx();
  const { data, loading, error } = useAsync(async () => {
    const [rows, sections] = await Promise.all([list(query(tcol(iid, 'teachingAssignments'), where('facultyId', '==', f.id))), list(tcol(iid, 'sections'))]);
    const name = Object.fromEntries(sections.map((s) => [s.id, s.name]));
    return rows.map((a) => ({ ...a, section: name[a.sectionId] ?? '—' }));
  }, [iid, f.id]);
  if (loading) return <Loading />;
  if (error) return <Alert kind="error">{error.message}</Alert>;
  return (
    <Table
      rows={data}
      empty="No classes assigned. Assign them under Academics."
      columns={[
        { key: 'subjectName', label: 'Subject' },
        { key: 'section', label: 'Section' },
        { key: 'createdAt', label: 'Since', text: (a) => a.createdAt?.toMillis?.() ?? 0, render: (a) => a.createdAt?.toDate?.().toLocaleDateString() ?? '' },
        { key: 'active', label: 'Status', render: (a) => <Badge kind={a.active ? 'ok' : ''}>{a.active ? 'Active' : 'Ended'}</Badge> },
      ]}
    />
  );
}

// Every day this person was marked, newest first, with the totals.
function AttendanceHistory({ f }) {
  const { iid } = useCtx();
  const { data, loading, error } = useAsync(
    async () => (await list(query(tcol(iid, 'facultyAttendance'), where('facultyId', '==', f.id)))).sort((a, b) => b.date.localeCompare(a.date)),
    [iid, f.id],
  );
  if (loading) return <Loading />;
  if (error) return <Alert kind="error">{error.message}</Alert>;
  const days = (status) => data.filter((d) => d.status === status).length;
  return (
    <>
      <Facts items={[['Present', String(days('PRESENT'))], ['Absent', String(days('ABSENT'))], ['Leave', String(days('LEAVE'))]]} />
      <Table
        rows={data}
        empty="No attendance marked yet."
        columns={[
          { key: 'date', label: 'Date' },
          { key: 'status', label: 'Status', render: (d) => <Badge kind={d.status === 'PRESENT' ? 'ok' : d.status === 'ABSENT' ? 'bad' : 'warn'}>{d.status}</Badge> },
        ]}
      />
    </>
  );
}
