import { doc, collection, serverTimestamp } from 'firebase/firestore';
import { db } from './firebase';
import { tcol } from './tenant';

// Adds a NEW audit entry to the batch and returns its id. Rules require the id to be unused,
// so one entry can never cover several writes.
export function audit(batch, ctx, action, entityType, entityId, metadata = {}) {
  const ref = doc(tcol(ctx.iid, 'auditLogs'));
  batch.set(ref, {
    actorUid: ctx.uid,
    action,
    entityType,
    entityId,
    metadata,
    timestamp: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

// "FACULTY_CREATED" -> "added a faculty member". Actions that read badly this way are listed by name.
const SAID = {
  STUDENT_ENROLLED: 'enrolled a student', ENROLLMENT_COMPLETED: 'marked an enrollment completed', ENROLLMENT_WITHDRAWN: 'withdrew a student from a class', PAPER_ADDED: 'added an exam paper', CLASS_CHANGED: 'changed a class for one day', CLASS_CHANGE_REMOVED: 'undid a one-day class change',
  RESULTS_PUBLISHED: 'published results', RESULTS_UNPUBLISHED: 'unpublished results', PAPER_REMOVED: 'removed an exam paper',
  MARKS_RECORD_REMOVED: 'removed a marks record', ATTENDANCE_EDIT: 'corrected attendance', MARKS_EDIT: 'corrected marks', CLASS_PROMOTED: 'promoted a class',
  ASSIGNMENT_REPLACED: 'replaced a teacher', COPIES_ADDED: 'added copies of a book', BOOK_ISSUED: 'issued a book', BOOK_RETURNED: 'took a book back',
  USER_CREATED: 'added an admin', USER_DEACTIVATED: 'blocked a user', USER_REACTIVATED: 'unblocked a user', FEE_CHARGED: 'charged a fee', FEE_PAYMENT_RECORDED: 'recorded a payment',
  SEMESTERS_UPDATED: 'updated the semesters of a course', SETTINGS_UPDATED: 'changed the college settings', TIMETABLE_GENERATED: 'generated a timetable', SLOT_CREATED: 'added a timetable period', SLOT_UPDATED: 'edited a timetable period', SLOT_DELETED: 'deleted a timetable period', FACULTY_ATTENDANCE_SAVED: 'saved faculty attendance', LIBRARY_TURNED_OFF: 'turned a library off', LIBRARY_TURNED_ON: 'turned a library on',
};
const NOUN = { TASK: 'a posted assignment', FACULTY: 'a faculty member', ASSIGNMENT: 'a teaching assignment', ACADEMIC_YEAR: 'an academic year', EVENT: 'a calendar event', PARENT: 'a parent login' };
const VERB = { CREATED: 'added', UPDATED: 'edited', DELETED: 'deleted', DEACTIVATED: 'deactivated', REACTIVATED: 'reactivated', RENAMED: 'renamed', PUBLISHED: 'published', ARCHIVED: 'archived', RESTORED: 'restored', ENDED: 'ended' };
export function describeAction(action) {
  if (SAID[action]) return SAID[action];
  const at = action.lastIndexOf('_');
  const noun = action.slice(0, at), verb = VERB[action.slice(at + 1)];
  if (!verb) return action.toLowerCase().replaceAll('_', ' ');
  const plain = noun.toLowerCase().replaceAll('_', ' ');
  return `${verb} ${NOUN[noun] ?? `${/^[aeiou]/.test(plain) ? 'an' : 'a'} ${plain}`}`;
}

// Assignment entries written before the name was recorded hold only the teacher's id (and the replaced assignment's).
export function withTeacherName({ facultyId, replaced, ...rest } = {}, names) {
  return facultyId ? { name: names[facultyId] ?? 'a teacher since removed', ...rest } : rest;
}

export function platformAudit(batch, uid, action, institutionId, metadata = {}) {
  const ref = doc(collection(db, 'platformAuditLogs'));
  batch.set(ref, { actorUid: uid, action, institutionId, metadata, timestamp: serverTimestamp(), updatedAt: serverTimestamp() });
  return ref.id;
}
