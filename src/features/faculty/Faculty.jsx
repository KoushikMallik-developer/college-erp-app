import { useState } from 'react';
import { doc, orderBy, query, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { Link } from 'react-router-dom';
import { db } from '../../lib/firebase';
import { useCtx } from '../../app/AuthProvider';
import { tcol } from '../../lib/tenant';
import { audit } from '../../lib/audit';
import { assertCodeFree, commitLogin, createLogin, emailNewLogin, employeeCode, list } from '../../lib/data';
import { usePaged } from '../../lib/paged';
import { toCsv } from '../../lib/calc';
import { Alert, Badge, Button, Input, Modal, PageHeader, SearchBox, Select, StatusFilter, Table, downloadCsv, toOptions, useAction, useAsync, useForm, useToast } from '../../components/ui';
import ImportCsv, { LoginLimits } from '../../components/ImportCsv';
import { useRemovePerson } from '../../lib/remove';
import { EditFaculty } from './FacultyDetail';

export default function Faculty() {
  const { iid } = useCtx();
  const [status, setStatus] = useState('ACTIVE');
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState(null);
  const [search, setSearch] = useState('');
  // Names are stored as written, mostly with a capital: so "meera" finds "Meera".
  const from = search.trim().replace(/^./, (c) => c.toUpperCase());
  const filtered = () => query(tcol(iid, 'faculty'), ...(status ? [where('status', '==', status)] : []), ...(from ? [where('name', '>=', from), where('name', '<=', `${from}\uf8ff`)] : []), orderBy('name'));
  const page = usePaged(filtered, [iid, status, from]);
  const exporting = useAction();
  // Every matching person, not only the rows loaded on screen.
  const exportCsv = () => exporting.run(async () => downloadCsv('faculty.csv', toCsv([['Employee code', 'Name', 'Email', 'Phone', 'Designation', 'Status'],
    ...(await list(filtered())).map((r) => [r.employeeCode, r.name, r.email, r.phone, r.designation, r.status])])));
  const del = useRemovePerson('faculty', () => page.reload());
  return (
    <>
      <PageHeader title="Faculty">
        <Button variant="primary" onClick={() => setCreating(true)}>Add faculty</Button>
        <Button onClick={() => setImporting(true)}>Import CSV</Button>
        <Button disabled={!page.rows.length || exporting.busy} onClick={exportCsv}>Export CSV</Button>
      </PageHeader>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <StatusFilter value={status} onChange={setStatus} />
        <SearchBox value={search} onChange={setSearch} placeholder="Search by name (start of the name)" />
      </div>
      <Alert kind="error">{page.error?.message || del.error || exporting.error}</Alert>
      <Table plain paged more={page.more} onMore={page.loadMore}
        rows={page.rows}
        empty={page.loading ? 'Loading…' : 'No faculty found.'}
        columns={[
          { key: 'name', label: 'Name', render: (f) => <Link to={`/faculty/${f.id}`}>{f.name}</Link> },
          { key: 'employeeCode', label: 'Employee code' },
          { key: 'designation', label: 'Designation' },
          { key: 'status', label: 'Status', render: (f) => <Badge kind={f.status === 'ACTIVE' ? 'ok' : 'bad'}>{f.status}</Badge> },
        ]}
        actions={(f) => (
          <>
            <Button small onClick={() => setEditing(f)}>Edit</Button>{' '}
            <Button small variant="danger" disabled={del.busy} onClick={() => del.ask(f)}>Delete</Button>
          </>
        )}
      />
      {del.dialog}
      {editing && <EditFaculty f={editing} onClose={(saved) => { setEditing(null); if (saved) page.reload(); }} />}
      {importing && <ImportFaculty onClose={(saved) => { setImporting(false); if (saved) page.reload(); }} />}
      {creating && <CreateFaculty onClose={(saved) => { setCreating(false); if (saved) page.reload(); }} />}
    </>
  );
}

// Saves one faculty member and their login. Shared by the form and the CSV import.
async function saveFaculty({ iid, uid }, values, notify) {
  const email = values.email.trim().toLowerCase();
  // Check first: a duplicate must not leave an orphaned login behind.
  await assertCodeFree(iid, values.employeeCode);
  const loginUid = await createLogin(iid, 'FACULTY', email);
  const ref = doc(tcol(iid, 'faculty'));
  const batch = writeBatch(db);
  const stamps = { createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
  batch.set(ref, {
    uid: loginUid, employeeCode: employeeCode(values.employeeCode), name: values.name.trim(), email,
    phone: values.phone.trim(), departmentId: values.departmentId, designation: values.designation.trim(),
    status: 'ACTIVE', ...stamps,
  });
  const auditId = audit(batch, { iid, uid }, 'FACULTY_CREATED', 'faculty', ref.id, { name: values.name.trim() });
  batch.set(doc(db, 'users', loginUid), {
    institutionId: iid, role: 'FACULTY', displayName: values.name.trim(), email, facultyId: ref.id,
    active: true, auditId, ...stamps,
  });
  await commitLogin(batch, email);
  await emailNewLogin(email, notify);
}

function CreateFaculty({ onClose }) {
  const { iid, uid } = useCtx();
  const toast = useToast();
  const departments = useAsync(async () => (await list(tcol(iid, 'departments'))).filter((d) => d.status !== 'INACTIVE'), [iid]);
  const { values, bind } = useForm({ employeeCode: '', name: '', email: '', phone: '', departmentId: '', designation: '' });
  const { busy, error, run } = useAction();

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      await saveFaculty({ iid, uid }, values, toast);
      onClose(true);
    });
  };

  return (
    <Modal title="Add faculty" onClose={() => onClose(false)}>
      <form onSubmit={submit}>
        <Alert kind="error">{error}</Alert>
        <div className="form-grid">
          <Input label="Employee code" required {...bind('employeeCode')} />
          <Input label="Full name" required {...bind('name')} />
          <Input label="Email (used to sign in)" type="email" required {...bind('email')} />
          <Input label="Phone" type="tel" {...bind('phone')} />
          <Select label="Department" required options={toOptions(departments.data ?? [])} {...bind('departmentId')} />
          <Input label="Designation" {...bind('designation')} />
        </div>
        <p className="muted">They get an email to set their own password.</p>
        <div className="row">
          <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
          <Button onClick={() => onClose(false)}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}

function ImportFaculty({ onClose }) {
  const { iid, uid } = useCtx();
  const departments = useAsync(async () => (await list(tcol(iid, 'departments'))).filter((d) => d.status !== 'INACTIVE'), [iid]);
  const { values, bind } = useForm({ departmentId: '' });
  return (
    <ImportCsv
      title="Import faculty" noun="faculty member" columns={['employeeCode', 'name', 'email', 'phone', 'designation']}
      sample={['E001', 'Dr. Meera Nair', 'meera@example.com', '9999999999', 'Professor']}
      ready={Boolean(values.departmentId)} onClose={onClose}
      save={(row, notify) => {
        if (!row.employeeCode || !row.name || !row.email) throw new Error('Needs an employee code, a name and an email.');
        return saveFaculty({ iid, uid }, { ...row, departmentId: values.departmentId }, notify);
      }}
    >
      <div className="form-grid">
        <Select label="Department (for every row)" required options={toOptions(departments.data ?? [])} {...bind('departmentId')} />
      </div>
      <LoginLimits />
    </ImportCsv>
  );
}
