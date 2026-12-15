import { collection, doc, limit, query, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { db } from './firebase';
import { useCtx } from '../app/AuthProvider';
import { tcol, tdoc } from './tenant';
import { audit } from './audit';
import { DATASETS } from './backup';
import { list } from './data';
import { useAction, useConfirm } from '../components/ui';

// What counts as a person's history: [collection, field that holds their id].
const HISTORY = {
  students: ['studentAttendance', 'studentMarks', 'results', 'submissions', 'fees', 'loans', 'requests'].map((c) => [c, 'studentId']),
  faculty: [...['teachingAssignments', 'timetableSlots', 'timetableChanges', 'classSessions', 'studentAttendance', 'facultyAttendance', 'tasks', 'requests'].map((c) => [c, 'facultyId']),
    ['timetableChanges', 'substituteFacultyId']],
};

// Deletes a student or faculty member added by mistake. Anyone with history stays, to be deactivated instead.
// shortcut: the history check is in the app, not in the rules, so a record saved in the same second is missed.
export async function removePerson({ iid, uid, has }, kind, p) {
  // A withdrawn enrollment is not history by itself (deactivating a student withdraws them); it goes with the student.
  const enrollments = kind === 'students' ? await list(query(tcol(iid, 'enrollments'), where('studentId', '==', p.id))) : [];
  const found = await Promise.all([enrollments.some((e) => e.status !== 'WITHDRAWN') ? 'enrollments' : null,
    ...HISTORY[kind].map(async ([name, field]) => ((await list(query(tcol(iid, name), where(field, '==', p.id), limit(1)))).length ? name : null))]);
  if ((await list(query(tcol(iid, kind, p.id, 'documents'), limit(1)))).length) found.push('documents');
  const used = [...new Set(found.filter(Boolean).map((name) => {
    const [, label = name, feature] = DATASETS.find(([c]) => c === name) ?? [];
    return feature && !has(feature) ? 'other records' : label.toLowerCase();
  }))];
  if (used.length) throw new Error(`${p.name} has ${used.join(', ')}, so they cannot be deleted. Deactivate them instead.`);

  const student = kind === 'students';
  const parents = student ? await list(query(collection(db, 'users'), where('institutionId', '==', iid), where('role', '==', 'PARENT'), where('studentId', '==', p.id))) : [];
  const batch = writeBatch(db);
  const action = student ? 'STUDENT_DELETED' : 'FACULTY_DELETED';
  const note = () => audit(batch, { iid, uid }, action, kind, p.id, { name: p.name });
  const logins = [p.uid, ...parents.map((x) => x.id)].filter(Boolean);
  // A login cannot be removed from the browser, only blocked. `deleted` lets the same email be used again.
  logins.forEach((id) => batch.update(doc(db, 'users', id), { active: false, deleted: true, auditId: note(), updatedAt: serverTimestamp() }));
  if (!logins.length) note();
  enrollments.forEach((e) => batch.delete(tdoc(iid, 'enrollments', e.id)));
  batch.delete(tdoc(iid, kind, p.id));
  if (student) batch.delete(tdoc(iid, 'enrollmentNumberIndex', p.enrollmentKey));
  await batch.commit();
}

// The confirm dialog and the delete, for the list rows and the profile pages.
export function useRemovePerson(kind, onDone) {
  const ctx = useCtx();
  const { busy, error, run } = useAction();
  const confirm = useConfirm();
  const ask = (p) => confirm.ask(
    { title: `Delete ${p.name}?`, body: 'The record is removed for good and their login is blocked. Only someone with no history (no attendance, marks, fees and so on) can be deleted.', label: 'Delete' },
    () => run(async () => { await removePerson(ctx, kind, p); onDone(); }),
  );
  return { ask, busy, error, dialog: confirm.dialog };
}
