import { useState } from 'react';
import { collection, doc, getDoc, getDocs, orderBy, query, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useCtx } from '../../app/AuthProvider';
import { platformAudit } from '../../lib/audit';
import { toCsv, validTimeZone } from '../../lib/calc';
import { commitLogin, createAuthUser, sendSetPasswordEmail, slug } from '../../lib/data';
import { eraseCollege } from '../../lib/erase';
import { FEATURES } from '../../lib/features';
import { Alert, Badge, Button, Input, Modal, PageHeader, Table, downloadCsv, useAction, useAsync, useConfirm, useForm, useToast } from '../../components/ui';

const blank = { name: '', code: '', timezone: 'Asia/Kolkata', plan: '', adminName: '', adminEmail: '' };

export default function Colleges() {
  const { uid } = useCtx();
  const [open, setOpen] = useState(false);
  const { data, loading, error, reload } = useAsync(async () => {
    const snap = await getDocs(query(collection(db, 'institutions'), orderBy('name')));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }, []);
  const [editing, setEditing] = useState(null); // the college whose features are open
  const [deleting, setDeleting] = useState(null);
  const action = useAction();
  const confirm = useConfirm();

  const setStatus = (c, status) =>
    action.run(async () => {
      const batch = writeBatch(db);
      const auditId = platformAudit(batch, uid, `COLLEGE_${status}`, c.id, { name: c.name });
      batch.update(doc(db, 'institutions', c.id), { status, updatedAt: serverTimestamp(), auditId });
      await batch.commit();
      reload();
    });

  return (
    <>
      <PageHeader title="Colleges">
        <Button variant="primary" onClick={() => setOpen(true)}>Create college</Button>
      </PageHeader>
      <Alert kind="error">{error?.message || action.error}</Alert>
      <Alert kind="info">
        You manage colleges only. You cannot read any college's students, attendance or marks. Suspending a college locks
        all its users out on their next request. Deleting one removes all of its records for good.
      </Alert>
      {loading ? <p>Loading…</p> : (
        <Table
          rows={data}
          columns={[
            { key: 'name', label: 'College' },
            { key: 'code', label: 'Code' },
            { key: 'timezone', label: 'Time zone' },
            { key: 'status', label: 'Status', render: (c) => <Badge kind={c.status === 'ACTIVE' ? 'ok' : 'bad'}>{c.status}</Badge> },
            { key: 'plan', label: 'Plan note' },
          ]}
          actions={(c) => (c.status === 'DELETING' ? <Button small variant="danger" onClick={() => setDeleting(c)}>Finish deleting</Button> : (
            <>
              <Button small onClick={() => setEditing(c)}>Features</Button>{' '}
              {c.status === 'ACTIVE'
                ? <Button small variant="danger" disabled={action.busy} onClick={() => confirm.ask({ title: `Suspend ${c.name}?`, body: 'All its users are locked out on their next request. Nothing is deleted.', label: 'Suspend' }, () => setStatus(c, 'SUSPENDED'))}>Suspend</Button>
                : <Button small disabled={action.busy} onClick={() => confirm.ask({ title: `Reactivate ${c.name}?`, body: 'Its users can sign in again.', label: 'Reactivate', danger: false }, () => setStatus(c, 'ACTIVE'))}>Reactivate</Button>}{' '}
              <Button small variant="danger" onClick={() => setDeleting(c)}>Delete</Button>
            </>
          ))}
        />
      )}
      {confirm.dialog}
      {open && <CreateCollege onClose={() => { setOpen(false); reload(); }} />}
      {editing && <Features c={editing} onClose={() => { setEditing(null); reload(); }} />}
      {deleting && <DeleteCollege c={deleting} onClose={() => { setDeleting(null); reload(); }} />}
    </>
  );
}

export function DeleteCollege({ c, onClose }) {
  const { uid } = useCtx();
  const { values, bind } = useForm({ code: '' });
  const [step, setStep] = useState('');
  const { busy, error, done, run } = useAction();
  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      if (values.code.trim().toLowerCase() !== c.id) throw new Error(`Type the college code, ${c.id}, to confirm.`);
      const mark = writeBatch(db);
      const auditId = platformAudit(mark, uid, 'COLLEGE_DELETING', c.id, { name: c.name });
      mark.update(doc(db, 'institutions', c.id), { status: 'DELETING', updatedAt: serverTimestamp(), auditId });
      await mark.commit();
      await eraseCollege(c.id, {
        onStep: (label) => setStep(label.toLowerCase()),
        onLogins: (users) => downloadCsv(`${c.id}-sign-in-accounts.csv`, toCsv([['Email', 'User ID', 'Role'], ...users.map((u) => [u.email, u.id, u.role])])),
        last: (batch) => platformAudit(batch, uid, 'COLLEGE_DELETED', c.id, { name: c.name }),
      });
    }, `${c.name} has been deleted.`);
  };
  return (
    <Modal title={`Delete ${c.name} for good`} onClose={busy ? () => {} : onClose}>
      <form onSubmit={submit}>
        <Alert kind="error">{error}</Alert>
        <Alert kind="ok">{done}</Alert>
        {done ? (
          <p>A file of its sign-in accounts was downloaded. Delete those accounts in Firebase console, Authentication, before using any of the emails again.</p>
        ) : (
          <>
            <p className="muted mt-0">Every record of this college is removed: students, faculty, attendance, marks, fees, files and logins. This cannot be undone, the code {c.id} can never be used again, and there is no backup unless the college downloaded one (a backup never holds uploaded files). Its users are locked out as soon as you start.</p>
            <Input label={`Type the college code (${c.id}) to confirm`} required {...bind('code')} />
            {busy && step && <p className="muted" role="status">Deleting {step}… Keep this window open.</p>}
          </>
        )}
        <div className="row mt-3">
          {!done && <Button variant="danger" type="submit" disabled={busy}>{busy ? 'Deleting…' : 'Delete for good'}</Button>}
          <Button disabled={busy} onClick={onClose}>{done ? 'Close' : 'Cancel'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function Features({ c, onClose }) {
  const { uid } = useCtx();
  const [off, setOff] = useState(c.off ?? []);
  const { busy, error, run } = useAction();
  const save = (e) => {
    e.preventDefault();
    run(async () => {
      const batch = writeBatch(db);
      const auditId = platformAudit(batch, uid, 'COLLEGE_FEATURES', c.id, { name: c.name, off });
      batch.update(doc(db, 'institutions', c.id), { off, updatedAt: serverTimestamp(), auditId });
      await batch.commit();
      onClose();
    });
  };
  return (
    <Modal title={`Features for ${c.name}`} onClose={onClose}>
      <form onSubmit={save}>
        <Alert kind="error">{error}</Alert>
        <p className="muted mt-0">A feature you untick disappears for everyone in this college the next time they load the app. Its records are kept and come back when you tick it again.</p>
        {FEATURES.map(([key, label]) => (
          <label className="flex items-center gap-2.5 py-1.5" key={key}>
            <input type="checkbox" checked={!off.includes(key)} onChange={(e) => setOff((now) => (e.target.checked ? now.filter((k) => k !== key) : [...now, key]))} />
            {label}
          </label>
        ))}
        <div className="row">
          <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}

function CreateCollege({ onClose }) {
  const { uid } = useCtx();
  const { values, bind } = useForm(blank);
  const { busy, error, run } = useAction();
  const toast = useToast();

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      if (!validTimeZone(values.timezone.trim())) throw new Error('That is not a valid time zone name (example: Asia/Kolkata).');
      const iid = slug(values.code);
      if (!iid) throw new Error('Enter a college code using letters or numbers.');
      if (iid === 'platform') throw new Error('The code "platform" is reserved. Choose another.');
      // Check first: a taken code must not leave an orphaned login behind.
      if ((await getDoc(doc(db, 'institutions', iid))).exists()) throw new Error('That college code is already taken.');
      if ((await getDoc(doc(db, 'retiredCodes', iid))).exists()) throw new Error('That code belonged to a deleted college and cannot be used again.');
      const email = values.adminEmail.trim().toLowerCase();
      const adminUid = await createAuthUser(email);
      const batch = writeBatch(db);
      const auditId = platformAudit(batch, uid, 'COLLEGE_CREATED', iid, { name: values.name });
      batch.set(doc(db, 'institutions', iid), {
        name: values.name.trim(), code: iid, timezone: values.timezone.trim(), plan: values.plan,
        status: 'ACTIVE', createdAt: serverTimestamp(), updatedAt: serverTimestamp(), auditId,
      });
      batch.set(doc(db, 'users', adminUid), {
        institutionId: iid, role: 'SUPER_ADMIN', displayName: values.adminName.trim(), email, active: true,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(), auditId,
      });
      await commitLogin(batch, email);
      // The college exists by now, so a failed email must not look like a failed save.
      await sendSetPasswordEmail(email).catch(() => toast('College created, but the email did not go. The Super Admin can use "Forgot password" on the sign-in page.'));
      onClose();
    });
  };

  return (
    <Modal title="Create college" onClose={onClose}>
      <form onSubmit={submit}>
        <Alert kind="error">{error}</Alert>
        <div className="form-grid">
          <Input label="College name" required {...bind('name')} />
          <Input label="Code" hint="Used as the college's ID. Letters and numbers only." required {...bind('code')} />
          <Input label="Time zone" hint="IANA name, e.g. Asia/Kolkata" required {...bind('timezone')} />
          <Input label="Plan note" {...bind('plan')} />
          <Input label="First Super Admin name" required {...bind('adminName')} />
          <Input label="First Super Admin email" type="email" required {...bind('adminEmail')} />
        </div>
        <p className="muted">The Super Admin gets an email to set their own password. You can create the Super Admin only now, together with the college.</p>
        <div className="row">
          <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create'}</Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}
