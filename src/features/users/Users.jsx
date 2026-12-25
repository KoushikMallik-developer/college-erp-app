import { useState } from 'react';
import { doc, getDoc, orderBy, query, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useCtx } from '../../app/AuthProvider';
import { ROLES, tcol, tdoc } from '../../lib/tenant';
import { audit, describeAction, withTeacherName } from '../../lib/audit';
import { commitLogin, createAuthUser, emailNewLogin, list } from '../../lib/data';
import { usePaged } from '../../lib/paged';
import { Alert, Badge, Button, Input, Loading, Modal, PageHeader, Table, Tabs, useAction, useAsync, useConfirm, useForm, useToast } from '../../components/ui';
import { collection } from 'firebase/firestore';

export default function Users() {
  const [tab, setTab] = useState('users');
  return (
    <>
      <PageHeader title="Users & audit log" />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'users', label: 'Users' }, { value: 'audit', label: 'Audit log' }]} />
      {tab === 'users' ? <UserList /> : <AuditLog />}
    </>
  );
}

function UserList() {
  const { iid, uid, role, has } = useCtx();
  const [creating, setCreating] = useState(false);
  const { data, loading, error, reload } = useAsync(
    // Admin accounts only: the college's students and faculty are thousands of rows with nothing to do here.
    async () => (await Promise.all(['SUPER_ADMIN', 'COLLEGE_ADMIN', ...(has('library') ? ['LIBRARIAN'] : [])].map((r) =>
      list(query(collection(db, 'users'), where('institutionId', '==', iid), where('role', '==', r)))))).flat(),
    [iid],
  );
  const action = useAction();
  const confirm = useConfirm();
  const isSuper = role === ROLES.SUPER_ADMIN;
  // Only the Super Admin blocks College Admins. Faculty and students are deactivated from their own profile pages,
  // which also change the profile status in the same batch.
  const manageable = (u) => ((isSuper && u.role === ROLES.COLLEGE_ADMIN) || u.role === ROLES.LIBRARIAN) && u.id !== uid;

  const setActive = (u, active) =>
    action.run(async () => {
      const batch = writeBatch(db);
      const auditId = audit(batch, { iid, uid }, active ? 'USER_REACTIVATED' : 'USER_DEACTIVATED', 'users', u.id, { name: u.displayName, role: u.role });
      batch.update(doc(db, 'users', u.id), { active, updatedAt: serverTimestamp(), auditId });
      await batch.commit();
      reload();
    });

  return (
    <>
      <div className="row mb-3">
        {isSuper && <Button variant="primary" onClick={() => setCreating(true)}>Add College Admin</Button>}
      </div>
      <Alert kind="info">This list shows admin accounts. Faculty and student logins are created and deactivated from their own profile pages.</Alert>
      <Alert kind="error">{error?.message || action.error}</Alert>
      {loading ? <Loading /> : (
        <Table
          rows={data}
          columns={[
            { key: 'displayName', label: 'Name' }, { key: 'email', label: 'Email' },
            { key: 'role', label: 'Role', render: (u) => u.role.replace('_', ' ').toLowerCase() },
            { key: 'active', label: 'Status', render: (u) => <Badge kind={u.active ? 'ok' : 'bad'}>{u.active ? 'Active' : 'Blocked'}</Badge> },
          ]}
          actions={(u) => manageable(u) && (u.active
            ? <Button small variant="danger" disabled={action.busy} onClick={() => confirm.ask({ title: `Block ${u.displayName}?`, body: 'They cannot sign in until you unblock them.', label: 'Block' }, () => setActive(u, false))}>Block</Button>
            : <Button small disabled={action.busy} onClick={() => setActive(u, true)}>Unblock</Button>)}
        />
      )}
      {confirm.dialog}
      {creating && <CreateAdmin onClose={(saved) => { setCreating(false); if (saved) reload(); }} />}
    </>
  );
}

function CreateAdmin({ onClose }) {
  const { iid, uid } = useCtx();
  const toast = useToast();
  const { values, bind } = useForm({ name: '', email: '' });
  const { busy, error, run } = useAction();
  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      const email = values.email.trim().toLowerCase();
      const newUid = await createAuthUser(email);
      const batch = writeBatch(db);
      const auditId = audit(batch, { iid, uid }, 'USER_CREATED', 'users', newUid, { name: values.name.trim(), role: ROLES.COLLEGE_ADMIN });
      batch.set(doc(db, 'users', newUid), {
        institutionId: iid, role: ROLES.COLLEGE_ADMIN, displayName: values.name.trim(), email, active: true,
        auditId, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      await commitLogin(batch, email);
      await emailNewLogin(email, toast);
      onClose(true);
    });
  };
  return (
    <Modal title="Add College Admin" onClose={() => onClose(false)}>
      <form onSubmit={submit}>
        <Alert kind="error">{error}</Alert>
        <div className="form-grid">
          <Input label="Full name" required {...bind('name')} />
          <Input label="Email" type="email" required {...bind('email')} />
        </div>
        <p className="muted">They get an email to set their own password.</p>
        <div className="row">
          <Button variant="primary" type="submit" disabled={busy}>Create</Button>
          <Button onClick={() => onClose(false)}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}

const THING = { faculty: 'Faculty', students: 'Student', teachingAssignments: 'Teaching assignment', calendarEvents: 'Calendar event', academicYears: 'Academic year', auditLogs: 'Audit log', timetableSlots: 'Timetable period', announcements: 'Announcement', facultyAttendance: 'Faculty attendance', enrollments: 'Enrollment', exams: 'Exam', examSubjects: 'Exam paper', studentMarks: 'Marks of', studentAttendance: 'Attendance of', users: 'User', fees: 'Fee entry', libraries: 'Library', books: 'Library book', loans: 'Book loan', tasks: 'Posted assignment', timetableChanges: 'Timetable change', institutions: 'College settings', departments: 'Department', courses: 'Course', subjects: 'Subject', semesters: 'Semester', sections: 'Section' };
const nameOf = (l) => l.metadata?.name || l.metadata?.title || l.metadata?.label || '';
// Everything in the details except the name, as "key: value" text instead of raw JSON.
const detail = (l) => Object.entries(l.metadata ?? {}).filter(([k, v]) => !['name', 'title', 'label'].includes(k) && v !== null && v !== '').map(([k, v]) => `${k.replace(/([A-Z])/g, ' $1').toLowerCase()}: ${v}`).join(', ');

function AuditLog() {
  const { iid } = useCtx();
  // 100 at a time: Next on the last page reads the older ones.
  const { rows, loading, error, more, loadMore } = usePaged(() => query(tcol(iid, 'auditLogs'), orderBy('timestamp', 'desc')), [iid], async (logs) => {
    // Only the people these entries name: reading every user would cost a read per student on each visit.
    // A missing or foreign record is refused by the rules, so it just stays unnamed.
    const readEach = async (ids, ref) => Object.fromEntries(await Promise.all([...new Set(ids.filter(Boolean))]
      .map(async (id) => [id, (await getDoc(ref(id)).catch(() => null))?.data()])));
    const [people, faculty] = await Promise.all([
      readEach(logs.map((l) => l.actorUid), (id) => doc(db, 'users', id)),
      readEach(logs.map((l) => l.metadata?.facultyId), (id) => tdoc(iid, 'faculty', id)),
    ]);
    const teachers = Object.fromEntries(Object.entries(faculty).map(([id, f]) => [id, f?.name]));
    return logs.map((l) => ({ ...l, metadata: withTeacherName(l.metadata, teachers), who: people[l.actorUid]?.displayName || people[l.actorUid]?.email || 'Someone else' }));
  }, 100);
  if (loading) return <Loading />;
  if (error) return <Alert kind="error">{error.message}</Alert>;
  return (
    <Table
      rows={rows}
      more={more} onMore={loadMore}
      empty="Nothing logged yet."
      columns={[
        { key: 'timestamp', label: 'When', text: (l) => l.timestamp?.toMillis?.() ?? 0, render: (l) => l.timestamp?.toDate?.().toLocaleString() ?? '' },
        { key: 'who', label: 'By' },
        { key: 'action', label: 'Action', text: (l) => describeAction(l.action), render: (l) => describeAction(l.action) },
        { key: 'entityType', label: 'Record', text: (l) => `${THING[l.entityType] ?? l.entityType} ${nameOf(l)}`, render: (l) => `${THING[l.entityType] ?? l.entityType}${nameOf(l) ? `: ${nameOf(l)}` : ''}` },
        { key: 'metadata', label: 'Details', text: detail, render: detail },
      ]}
    />
  );
}
