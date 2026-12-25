import { useState } from 'react';
import { doc, limit, orderBy, query, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useCtx } from '../../app/AuthProvider';
import { ROLES, isAdminRole, tcol, tdoc } from '../../lib/tenant';
import { audit } from '../../lib/audit';
import { forAudience } from '../../lib/calc';
import { list } from '../../lib/data';
import { usePaged } from '../../lib/paged';
import { Alert, Badge, Button, Input, Loading, Modal, PageHeader, Textarea, useAction, useAsync, useConfirm, useForm } from '../../components/ui';

const AUDIENCES = [ROLES.COLLEGE_ADMIN, ROLES.FACULTY, ROLES.STUDENT];
const AUDIENCE_NAME = { [ROLES.COLLEGE_ADMIN]: 'College admins', [ROLES.FACULTY]: 'Faculty', [ROLES.STUDENT]: 'Students' };
const posted = (a) => a.publishedAt?.toDate?.().toLocaleDateString() ?? '';

// audienceRoles only filters what each screen shows; it is not an access control.
export function AnnouncementList({ limitTo = 50 }) {
  const { iid, role } = useCtx();
  const { data, loading, error } = useAsync(
    // shortcut: reads 15 to find the few this role may see; 15 in a row for other roles still hide an older one. Query by role if that happens.
    () => list(query(tcol(iid, 'announcements'), where('status', '==', 'PUBLISHED'), orderBy('publishedAt', 'desc'), limit(Math.max(limitTo, 15)))),
    [iid],
  );
  if (loading) return <Loading />;
  if (error) return <Alert kind="error">{error.message}</Alert>;
  const mine = data.filter((a) => forAudience(a, role)).slice(0, limitTo);
  if (!mine.length) return <p className="muted">No announcements.</p>;
  return mine.map((a) => (
    <article key={a.id} style={{ marginBottom: 12 }}>
      <h3>{a.title}</h3>
      <p className="muted mt-0">{posted(a)}</p>
      <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{a.body}</p>
    </article>
  ));
}

export default function Announcements() {
  const { role } = useCtx();
  if (!isAdminRole(role)) return <><PageHeader title="Announcements" /><AnnouncementList /></>;
  return <AdminAnnouncements />;
}

function AdminAnnouncements() {
  const { iid, uid } = useCtx();
  const [editing, setEditing] = useState(null);
  const { rows, loading, error, more, loadMore, reload } = usePaged(() => query(tcol(iid, 'announcements'), orderBy('publishedAt', 'desc')), [iid], undefined, 50);
  const action = useAction();
  const confirm = useConfirm();

  const toggle = (a) =>
    action.run(async () => {
      const publish = a.status !== 'PUBLISHED';
      const batch = writeBatch(db);
      audit(batch, { iid, uid }, publish ? 'ANNOUNCEMENT_PUBLISHED' : 'ANNOUNCEMENT_ARCHIVED', 'announcements', a.id, { title: a.title });
      batch.update(tdoc(iid, 'announcements', a.id), { status: publish ? 'PUBLISHED' : 'ARCHIVED', updatedAt: serverTimestamp() });
      await batch.commit();
      reload();
    });

  const remove = (a) =>
    action.run(async () => {
      const batch = writeBatch(db);
      audit(batch, { iid, uid }, 'ANNOUNCEMENT_DELETED', 'announcements', a.id, { title: a.title });
      batch.delete(tdoc(iid, 'announcements', a.id));
      await batch.commit();
      reload();
    });

  return (
    <>
      <PageHeader title="Announcements">
        <Button variant="primary" onClick={() => setEditing({})}>New announcement</Button>
      </PageHeader>
      <Alert kind="error">{error?.message || action.error}</Alert>
      {loading && !rows.length ? <Loading /> : rows.map((a) => (
        <div className="card" key={a.id}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h3>{a.title} <Badge kind={a.status === 'PUBLISHED' ? 'ok' : ''}>{a.status}</Badge></h3>
            <div className="row">
              <Button small onClick={() => setEditing(a)}>Edit</Button>
              <Button small disabled={action.busy} onClick={() => (a.status === 'PUBLISHED'
                ? confirm.ask({ title: `Archive "${a.title}"?`, body: 'It disappears from everyone\'s announcements. You can publish it again later.', label: 'Archive' }, () => toggle(a))
                : toggle(a))}>{a.status === 'PUBLISHED' ? 'Archive' : 'Publish again'}</Button>
              <Button small variant="danger" disabled={action.busy} onClick={() => confirm.ask({ title: `Delete "${a.title}"?`, body: 'It is removed for good. To only hide it, archive it.', label: 'Delete' }, () => remove(a))}>Delete</Button>
            </div>
          </div>
          <p className="whitespace-pre-wrap">{a.body}</p>
          <p className="muted">For: {a.audienceRoles?.length ? a.audienceRoles.map((r) => AUDIENCE_NAME[r] ?? r).join(', ') : 'everyone'} · posted {posted(a)}</p>
        </div>
      ))}
      {!loading && !error && !rows.length && <p className="muted">No announcements yet.</p>}
      {more && <Button disabled={action.busy} onClick={() => action.run(loadMore)}>Show older</Button>}
      {confirm.dialog}
      {editing && <Editor a={editing} onClose={(saved) => { setEditing(null); if (saved) reload(); }} />}
    </>
  );
}

function Editor({ a, onClose }) {
  const { iid, uid } = useCtx();
  const { values, bind, set } = useForm({ title: a.title ?? '', body: a.body ?? '', audienceRoles: a.audienceRoles ?? [] });
  const { busy, error, run } = useAction();
  const toggleRole = (r) =>
    set((s) => ({ ...s, audienceRoles: s.audienceRoles.includes(r) ? s.audienceRoles.filter((x) => x !== r) : [...s.audienceRoles, r] }));

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      const data = { title: values.title.trim(), body: values.body.trim(), audienceRoles: values.audienceRoles, updatedAt: serverTimestamp() };
      if (!data.body) throw new Error('Please write a message, not only spaces.');
      const ref = a.id ? tdoc(iid, 'announcements', a.id) : doc(tcol(iid, 'announcements'));
      const batch = writeBatch(db);
      audit(batch, { iid, uid }, a.id ? 'ANNOUNCEMENT_UPDATED' : 'ANNOUNCEMENT_PUBLISHED', 'announcements', ref.id, { title: data.title });
      if (a.id) batch.update(ref, data);
      else batch.set(ref, { ...data, status: 'PUBLISHED', publishedAt: serverTimestamp(), createdBy: uid, createdAt: serverTimestamp() });
      await batch.commit();
      onClose(true);
    });
  };

  return (
    <Modal title={a.id ? 'Edit announcement' : 'New announcement'} onClose={() => onClose(false)}>
      <form onSubmit={submit}>
        <Alert kind="error">{error}</Alert>
        <div className="form-grid" style={{ flexDirection: 'column' }}>
          <Input label="Title" required {...bind('title')} />
          <Textarea label="Message" required {...bind('body')} />
          <fieldset>
            <legend>Show to (leave empty for everyone)</legend>
            {AUDIENCES.map((r) => (
              <label key={r} style={{ marginRight: 16 }}>
                <input type="checkbox" className="min-h-5 w-5" checked={values.audienceRoles.includes(r)} onChange={() => toggleRole(r)} /> {r.replace('_', ' ').toLowerCase()}
              </label>
            ))}
          </fieldset>
        </div>
        <div className="row mt-3">
          <Button variant="primary" type="submit" disabled={busy}>Save</Button>
          <Button onClick={() => onClose(false)}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}
