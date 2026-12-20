import { useEffect, useRef, useState } from 'react';
import { doc, getDoc, serverTimestamp } from 'firebase/firestore';
import { useCtx } from '../../app/AuthProvider';
import { tcol, tdoc } from '../../lib/tenant';
import { audit } from '../../lib/audit';
import { semesterNumberClash, semesterPlan } from '../../lib/calc';
import { byId, enrolledCount, list, onlyOnce, stillTaught, taughtSemesters } from '../../lib/data';
import { Alert, Badge, Button, Loading, Modal, useAction, useAsync } from '../../components/ui';

const KIND = { create: ['New', 'ok'], restore: ['Bring back', 'ok'], retire: ['Retire', 'warn'] };
const key = (p) => p.id ?? `${p.departmentId}_${p.was ?? p.number}`;

// Shows the proposed semester changes of one course. Nothing is written until Approve. auto: it opened by itself after a
// save, so it closes by itself when there is nothing to propose.
export default function SemesterReview({ courseId, auto, onClose }) {
  const { iid, uid } = useCtx();
  const [rows, setRows] = useState(null);
  const action = useAction();
  const warned = useRef('');
  const read = async () => {
    const [snap, departments, semesters] = await Promise.all([getDoc(tdoc(iid, 'courses', courseId)), list(tcol(iid, 'departments')), list(tcol(iid, 'semesters'))]);
    const course = { id: courseId, ...snap.data() };
    return { course, D: byId(departments), semesters, plan: semesterPlan(course, departments, semesters) };
  };
  const { data, loading, error } = useAsync(async () => {
    const found = await read();
    // Only the first time: a later quiet reload must not tick rows again or drop what was typed.
    setRows((kept) => kept ?? found.plan.map((p) => ({ ...p, was: p.number, include: true })));
    return found;
  }, [iid, courseId]);
  const nothing = data && !data.plan.length;
  useEffect(() => { if (auto && nothing) onClose(false); }, [auto, nothing]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = (row, field, value) => setRows((all) => all.map((r) => (r === row ? { ...r, [field]: value } : r)));

  const approve = (e) => {
    e.preventDefault();
    action.run(async () => {
      const save = await onlyOnce(tdoc(iid, 'courses', courseId), 'semesterChanges');
      const now = await read(); // another admin may have changed things while this was open
      const still = new Set(now.plan.map(key));
      const chosen = rows.filter((r) => r.include).map((r) => ({ ...r, name: r.name.trim(), number: Number(r.number) }));
      if (!chosen.length) throw new Error('Tick at least one change, or press Cancel.');
      if (chosen.some((r) => !still.has(key(r)))) throw new Error('The semesters changed while you were reviewing. Close this and open it again.');
      const others = [...now.semesters];
      for (const r of chosen) {
        if (!r.name) throw new Error('Every semester needs a name.');
        if (r.kind === 'retire' || r.status === 'INACTIVE') continue;
        if (!Number.isInteger(r.number) || r.number < 1) throw new Error(`${r.name}: the number must be from 1 to ${now.course.duration}.`);
        const clash = semesterNumberClash(r, now.course, others);
        if (clash) throw new Error(`${r.name}: ${clash}`);
        others.push({ ...r, status: 'ACTIVE' });
      }
      const retiring = chosen.filter((x) => x.kind === 'retire');
      const taught = retiring.length ? await taughtSemesters(iid) : null;
      const running = retiring.find((r) => taught.has(r.id));
      if (running) throw stillTaught(running.name.replace(/_old$/, ''));
      const counts = await Promise.all(retiring.map((r) => enrolledCount(iid, r.id)));
      const enrolled = retiring.flatMap((r, i) => (counts[i] ? [`${r.name.replace(/_old$/, '')}: ${counts[i]}`] : [])).join(', ');
      if (enrolled && warned.current !== enrolled) {
        warned.current = enrolled;
        throw new Error(`Students are still enrolled (${enrolled}). Press Approve again to retire anyway.`);
      }
      // shortcut: one transaction, so all or nothing; Firestore allows 500 writes, far above 20 semesters for each department.
      await save((tx) => {
        for (const r of chosen) {
          const fields = { name: r.name, status: r.status, updatedAt: serverTimestamp() };
          if (r.kind === 'create') tx.set(doc(tcol(iid, 'semesters')), { ...fields, courseId, departmentId: r.departmentId, number: r.number, createdAt: serverTimestamp() });
          else tx.update(tdoc(iid, 'semesters', r.id), fields);
        }
        audit(tx, { iid, uid }, 'SEMESTERS_UPDATED', 'courses', courseId, { name: now.course.name, changes: chosen.map((r) => `${r.kind} ${r.name}`) });
      });
      onClose(true);
    });
  };

  if (auto && (loading || nothing)) return null;
  return (
    <Modal title={data ? `Semesters of ${data.course.name}` : 'Semesters'} wide onClose={() => onClose(false)}>
      <Alert kind="error">{error?.message || action.error}</Alert>
      {loading || !rows ? <Loading /> : (
        <form onSubmit={approve}>
          {nothing ? (
            <p>Nothing to propose. Every active department has its semesters, up to the course's duration. An inactive course, or one with no active department, gets none.</p>
          ) : (
            <>
              <p className="muted mt-0">Nothing changes until you approve. Untick a row to leave it out. A retired semester is not deleted: its sections, students and records stay.</p>
              <div className="overflow-x-auto">
                <table>
                  <thead><tr><th>Include</th><th>Change</th><th>Department</th><th>Number</th><th>Name</th><th>Status</th></tr></thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={key(r)}>
                        <td><input type="checkbox" aria-label={`Include ${r.name}`} checked={r.include} onChange={(e) => change(r, 'include', e.target.checked)} /></td>
                        <td><Badge kind={KIND[r.kind][1]}>{KIND[r.kind][0]}</Badge></td>
                        <td>{data.D[r.departmentId]?.name ?? '—'}</td>
                        <td>{r.kind === 'create' ? <input type="number" min="1" max={data.course.duration} className="w-20" aria-label={`Number of ${r.name}`} value={r.number} onChange={(e) => change(r, 'number', e.target.value)} /> : r.number}</td>
                        <td><input className="min-w-48" aria-label={`Name of semester ${r.was}`} value={r.name} onChange={(e) => change(r, 'name', e.target.value)} /></td>
                        <td>
                          {r.kind !== 'create' ? (r.status === 'ACTIVE' ? 'Active' : 'Inactive') : (
                            <select aria-label={`Status of ${r.name}`} value={r.status} onChange={(e) => change(r, 'status', e.target.value)}>
                              <option value="ACTIVE">Active</option>
                              <option value="INACTIVE">Inactive</option>
                            </select>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <div className="row mt-3">
            {!nothing && <Button variant="primary" type="submit" disabled={action.busy}>{action.busy ? 'Saving…' : 'Approve'}</Button>}
            <Button onClick={() => onClose(false)}>{nothing ? 'Close' : 'Cancel'}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
