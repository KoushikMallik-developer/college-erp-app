import { collection, doc, limit, query, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { db } from './firebase';
import { tcol, tdoc } from './tenant';
import { DATASETS, NOT_BACKED_UP } from './backup';
import { chunk, list } from './data';

// Removes everything a college has, for good. The college must already be marked DELETING: that locks its users out and
// is the only time the rules let a Platform Admin read or delete its records. Safe to run again after a stop part-way.
// shortcut: runs in the browser, so a big college can use up the free plan's 20,000 deletes a day and finish the next day.
// Sign-in accounts cannot be deleted from a browser; `onLogins` gets them before their records go.

const FILES = ['students', 'faculty', 'teachingAssignments'];

async function deleteAll(paths, size = 300) {
  for (const part of chunk(paths, size)) {
    const batch = writeBatch(db);
    part.forEach((p) => batch.delete(p));
    await batch.commit();
  }
}

// What hangs under one record; a parent's deletion leaves these behind.
async function under(iid, name, id) {
  if (name === 'calendarEvents') return { bytes: [], records: (await list(tcol(iid, name, id, 'rsvps'))).map((r) => tdoc(iid, name, id, 'rsvps', r.id)) };
  const files = FILES.includes(name) ? await list(tcol(iid, name, id, 'documents')) : [];
  return { bytes: files.map((f) => tdoc(iid, name, id, 'documents', f.id, 'content', 'data')), records: files.map((f) => tdoc(iid, name, id, 'documents', f.id)) };
}

// Bytes go first, so a stop can still find them. A file is up to 900 KB, and a batch may delete 10 MiB at most.
async function deleteUnder(iid, name, ids) {
  const found = await Promise.all(ids.map((id) => under(iid, name, id)));
  await deleteAll(found.flatMap((f) => f.bytes), 8);
  await deleteAll(found.flatMap((f) => f.records));
}

export async function eraseCollege(iid, { onStep, onLogins, last }) {
  // A deleted event leaves its sign-ups behind; only the audit log still knows its id, so this runs before that goes.
  onStep('event sign-ups');
  const dead = await list(query(tcol(iid, 'auditLogs'), where('action', '==', 'EVENT_DELETED')));
  await deleteUnder(iid, 'calendarEvents', dead.map((a) => a.entityId));
  for (const [name, label = name] of [...DATASETS, ...NOT_BACKED_UP.map((n) => [n])]) {
    onStep(label);
    for (;;) {
      const rows = await list(query(tcol(iid, name), limit(300)));
      if (!rows.length) break;
      // Children first, so a stop can find them again.
      await deleteUnder(iid, name, rows.map((r) => r.id));
      await deleteAll(rows.map((r) => tdoc(iid, name, r.id)));
    }
  }
  onStep('sign-in records');
  const users = await list(query(collection(db, 'users'), where('institutionId', '==', iid)));
  if (users.length) onLogins(users);
  await deleteAll(users.map((u) => doc(db, 'users', u.id)));
  const batch = writeBatch(db);
  last(batch);
  batch.set(doc(db, 'retiredCodes', iid), { at: serverTimestamp() });
  batch.delete(doc(db, 'institutions', iid));
  await batch.commit();
}
