import { useState } from 'react';
import { doc, query, serverTimestamp, where } from 'firebase/firestore';
import { useCtx } from '../../app/AuthProvider';
import { tcol, tdoc } from '../../lib/tenant';
import { audit } from '../../lib/audit';
import { nextSectionNames, underParent } from '../../lib/calc';
import { list, onlyOnce } from '../../lib/data';
import { Alert, Button, Input, Modal, Select, toOptions, useAction } from '../../components/ui';

// Adds several sections to one semester at once, named Section A, B, ... A room is added later by editing one.
export default function AddSections({ lookups, open, onClose }) {
  const { iid, uid } = useCtx();
  const [at, setAt] = useState({ courseId: '', departmentId: '', semesterId: '' });
  const [count, setCount] = useState('1');
  const { busy, error, run } = useAction();
  const choices = (name, keep) => toOptions(Object.values(lookups[name]).filter((d) => open(d) && keep(d)));

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      const semester = lookups.semesterId[at.semesterId];
      const save = await onlyOnce(tdoc(iid, 'semesters', semester.id), 'sectionsAdded');
      // Read now, so sections added since the page opened are not named twice.
      const existing = await list(query(tcol(iid, 'sections'), where('semesterId', '==', semester.id)));
      const names = nextSectionNames(existing.map((s) => s.name), Number(count));
      const refs = names.map(() => doc(tcol(iid, 'sections')));
      await save((tx) => {
        names.forEach((name, i) => tx.set(refs[i], {
          name, semesterId: semester.id, courseId: semester.courseId ?? at.courseId, departmentId: semester.departmentId ?? at.departmentId,
          room: '', status: 'ACTIVE', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        }));
        audit(tx, { iid, uid }, 'SECTION_CREATED', 'sections', refs[0].id, { name: `${semester.name}: ${names.join(', ')}` });
      });
      onClose(true);
    });
  };

  return (
    <Modal title="Add sections" onClose={() => onClose(false)}>
      <form onSubmit={submit}>
        <Alert kind="error">{error}</Alert>
        <div className="form-grid">
          <Select label="Course" required options={choices('courseId', () => true)} value={at.courseId} onChange={(v) => setAt({ courseId: v, departmentId: '', semesterId: '' })} />
          <Select label="Department" required options={choices('departmentId', (d) => !!at.courseId && underParent(d, 'courseId', at.courseId))} value={at.departmentId} onChange={(v) => setAt((s) => ({ ...s, departmentId: v, semesterId: '' }))} />
          <Select label="Semester" required options={choices('semesterId', (d) => !!at.departmentId && underParent(d, 'courseId', at.courseId) && underParent(d, 'departmentId', at.departmentId))} value={at.semesterId} onChange={(v) => setAt((s) => ({ ...s, semesterId: v }))} />
          <Input label="Number of sections" type="number" min="1" max="26" step="1" required value={count} onChange={setCount} />
        </div>
        <div className="row mt-3">
          <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Create'}</Button>
          <Button onClick={() => onClose(false)}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}
