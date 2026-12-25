import { useState } from 'react';
import { doc, getDoc, orderBy, query, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { Link } from 'react-router-dom';
import { db } from '../../lib/firebase';
import { useCtx } from '../../app/AuthProvider';
import { tcol, tdoc } from '../../lib/tenant';
import { audit } from '../../lib/audit';
import { academicYear, enrollmentKey, toCsv } from '../../lib/calc';
import { commitLogin, createLogin, emailNewLogin, list } from '../../lib/data';
import { usePaged } from '../../lib/paged';
import { Alert, Badge, Button, Input, Modal, PageHeader, SearchBox, Select, StatusFilter, Table, downloadCsv, toOptions, useAction, useAsync, useForm, useToast } from '../../components/ui';
import ImportCsv, { LoginLimits } from '../../components/ImportCsv';
import { useRemovePerson } from '../../lib/remove';
import { EditStudent, departmentsOf, joinable } from './StudentDetail';
import Promote from './Promote';

export default function Students() {
  const { iid } = useCtx();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ACTIVE');
  const [creating, setCreating] = useState(false);
  const [tool, setTool] = useState(null); // 'import' | 'promote'
  const key = enrollmentKey(search);
  const [editing, setEditing] = useState(null);
  const filtered = () => {
    const c = [];
    if (status) c.push(where('status', '==', status));
    if (key) c.push(where('enrollmentKey', '>=', key), where('enrollmentKey', '<=', `${key}`));
    return query(tcol(iid, 'students'), ...c, orderBy('enrollmentKey'));
  };
  const page = usePaged(filtered, [iid, status, key]);
  const exporting = useAction();
  // Every matching student, not only the rows loaded on screen.
  const exportCsv = () => exporting.run(async () => downloadCsv('students.csv', toCsv([['Enrollment number', 'Name', 'Email', 'Phone', 'Admission date', 'Academic year', 'Status'],
    ...(await list(filtered())).map((r) => [r.enrollmentNumber, r.name, r.email, r.phone, r.admissionDate, r.academicYear, r.status])])));

  const del = useRemovePerson('students', () => page.reload());
  return (
    <>
      <PageHeader title="Students">
        <Button variant="primary" onClick={() => setCreating(true)}>Add student</Button>
        <Button onClick={() => setTool('import')}>Import CSV</Button>
        <Button onClick={() => setTool('promote')}>Promote a class</Button>
        <Button onClick={exportCsv} disabled={!page.rows.length || exporting.busy}>Export CSV</Button>
      </PageHeader>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <StatusFilter value={status} onChange={setStatus} />
        <SearchBox value={search} onChange={setSearch} placeholder="Search by enrollment number" />
      </div>
      <Alert kind="error">{page.error?.message || del.error || exporting.error}</Alert>
      <Table plain paged more={page.more} onMore={page.loadMore}
        rows={page.rows}
        empty={page.loading ? 'Loading…' : 'No students found.'}
        columns={[
          { key: 'enrollmentNumber', label: 'Enrollment no.', render: (s) => <Link to={`/students/${s.id}`}>{s.enrollmentNumber}</Link> },
          { key: 'name', label: 'Name' },
          { key: 'email', label: 'Email' },
          { key: 'academicYear', label: 'Academic year' },
          { key: 'status', label: 'Status', render: (s) => <Badge kind={s.status === 'ACTIVE' ? 'ok' : 'bad'}>{s.status}</Badge> },
        ]}
        actions={(s) => (
          <>
            <Button small onClick={() => setEditing(s)}>Edit</Button>{' '}
            <Button small variant="danger" disabled={del.busy} onClick={() => del.ask(s)}>Delete</Button>
          </>
        )}
      />
      {del.dialog}
      {editing && <EditStudent s={editing} onClose={(saved) => { setEditing(null); if (saved) page.reload(); }} />}
      {tool === 'import' && <ImportStudents onClose={(saved) => { setTool(null); if (saved) page.reload(); }} />}
      {tool === 'promote' && <Promote onClose={() => setTool(null)} />}
      {creating && <CreateStudent onClose={(saved) => { setCreating(false); if (saved) page.reload(); }} />}
    </>
  );
}

// A year error in a CSV row names the column; any other error is passed on untouched, so its code still gets a friendly message.
export const csvYearHint = (e) => (e?.message?.startsWith('Academic year') ? new Error(`${e.message} In the CSV this is the academicYear column.`) : e);

// Saves one student and, when asked, their login. Shared by the form and the CSV import.
export async function saveStudent({ iid, uid }, values, notify) {
  const number = values.enrollmentNumber.trim();
  const key = enrollmentKey(number);
  // Check first: a duplicate must not leave an orphaned Auth account behind.
  if ((await getDoc(tdoc(iid, 'enrollmentNumberIndex', key))).exists()) {
    throw new Error('A student with this enrollment number already exists.');
  }
  const years = academicYear(values.academicYear);
  if (!years) throw new Error('Academic year must look like 2025-2029 (the years the student studies).');
  const email = values.email.trim().toLowerCase();
  const wantLogin = values.login && email;
  const loginUid = wantLogin ? await createLogin(iid, 'STUDENT', email) : null;

  const studentRef = doc(tcol(iid, 'students'));
  const batch = writeBatch(db);
  const stamps = { createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
  batch.set(tdoc(iid, 'enrollmentNumberIndex', key), { studentId: studentRef.id, ...stamps });
  batch.set(studentRef, {
    uid: loginUid, enrollmentNumber: number, enrollmentKey: key, name: values.name.trim(), email,
    phone: values.phone.trim(), admissionDate: values.admissionDate, departmentId: values.departmentId,
    courseId: values.courseId, academicYear: years, status: 'ACTIVE', ...stamps,
  });
  const auditId = audit(batch, { iid, uid }, 'STUDENT_CREATED', 'students', studentRef.id, { name: values.name.trim(), enrollmentNumber: number });
  if (loginUid) {
    batch.set(doc(db, 'users', loginUid), {
      institutionId: iid, role: 'STUDENT', displayName: values.name.trim(), email, studentId: studentRef.id,
      active: true, auditId, ...stamps,
    });
  }
  try {
    await (loginUid ? commitLogin(batch, email) : batch.commit());
  } catch (err) {
    if (err.code === 'permission-denied') {
      throw new Error('Could not save. The enrollment number may have just been taken, or you lack permission.');
    }
    throw err;
  }
  if (loginUid) await emailNewLogin(email, notify);
}

function CreateStudent({ onClose }) {
  const { iid, uid } = useCtx();
  const toast = useToast();
  const refs = useAsync(() => joinable(iid), [iid]);
  const { values, bind, set } = useForm({
    enrollmentNumber: '', name: '', email: '', phone: '', admissionDate: '', academicYear: '', departmentId: '', courseId: '', login: true,
  });
  const { busy, error, run } = useAction();

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      if (values.login && !values.email.trim()) throw new Error('Add an email to create a login, or untick the box. You can also add a login later from their profile.');
      await saveStudent({ iid, uid }, values, toast);
      onClose(true);
    });
  };

  return (
    <Modal title="Add student" onClose={() => onClose(false)}>
      <form onSubmit={submit}>
        <Alert kind="error">{error}</Alert>
        <div className="form-grid">
          <Input label="Enrollment number" required {...bind('enrollmentNumber')} />
          <Input label="Full name" required {...bind('name')} />
          <Input label="Email" type="email" {...bind('email')} />
          <Input label="Phone" type="tel" {...bind('phone')} />
          <Input label="Admission date" type="date" required {...bind('admissionDate')} />
          <Input label="Academic year" required hint="The years they study, e.g. 2025-2029" {...bind('academicYear')} />
          <Select label="Course" required options={toOptions(refs.data?.courses ?? [])} value={values.courseId} onChange={(v) => set((s) => ({ ...s, courseId: v, departmentId: '' }))} />
          <Select label="Department" required options={toOptions(departmentsOf(refs.data, values.courseId))} {...bind('departmentId')} />
        </div>
        <label style={{ display: 'flex', gap: 8, margin: '12px 0' }}>
          <input type="checkbox" className="min-h-5 w-5" checked={values.login} onChange={(e) => bind('login').onChange(e.target.checked)} />
          Create a login and email a link to set the password (needs an email)
        </label>
        <div className="row">
          <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
          <Button onClick={() => onClose(false)}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}

function ImportStudents({ onClose }) {
  const { iid, uid } = useCtx();
  const refs = useAsync(() => joinable(iid), [iid]);
  const { values, bind, set } = useForm({ departmentId: '', courseId: '', login: true });
  return (
    <ImportCsv
      title="Import students" noun="student" columns={['enrollmentNumber', 'name', 'email', 'phone', 'admissionDate', 'academicYear']}
      sample={['A001', 'Asha Rao', 'asha@example.com', '9999999999', '2026-07-01', '2026-2030']}
      ready={Boolean(values.departmentId && values.courseId)} onClose={onClose}
      save={(row, notify) => {
        if (!row.enrollmentNumber || !row.name || !/^\d{4}-\d{2}-\d{2}$/.test(row.admissionDate)) throw new Error('Needs an enrollment number, a name and an admission date like 2026-07-01.');
        return saveStudent({ iid, uid }, { ...row, departmentId: values.departmentId, courseId: values.courseId, login: values.login }, notify)
          .catch((e) => { throw csvYearHint(e); });
      }}
    >
      <div className="form-grid">
        <Select label="Course (for every row)" required options={toOptions(refs.data?.courses ?? [])} value={values.courseId} onChange={(v) => set((s) => ({ ...s, courseId: v, departmentId: '' }))} />
        <Select label="Department (for every row)" required options={toOptions(departmentsOf(refs.data, values.courseId))} {...bind('departmentId')} />
      </div>
      <label style={{ display: 'flex', gap: 8, margin: '12px 0' }}>
        <input type="checkbox" className="min-h-5 w-5" checked={values.login} onChange={(e) => bind('login').onChange(e.target.checked)} />
        Create a login for rows that have an email
      </label>
      {values.login && <LoginLimits />}
    </ImportCsv>
  );
}
