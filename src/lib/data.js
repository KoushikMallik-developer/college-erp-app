import { collection, documentId, getCountFromServer, getDoc, getDocs, limit, query, runTransaction, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { createUserWithEmailAndPassword, deleteUser, sendPasswordResetEmail, signOut } from 'firebase/auth';
import { auth, db, secondaryAuth } from './firebase';
import { currentEnrollment, isOpen, sectionLabels, semesterLabels, slotLocks } from './calc';
import { tcol, tdoc } from './tenant';

export const list = async (q) => (await getDocs(q)).docs.map((d) => ({ id: d.id, ...d.data() }));
export const byId = (docs) => Object.fromEntries(docs.map((d) => [d.id, d]));
// The filter for dropdowns that create something new (see isOpen). Existing records keep showing their names.
// It also carries the lists it read (departments, courses, semesters), so a screen does not read them again.
export async function openFilter(iid) {
  const names = ['departments', 'courses', 'semesters'];
  const rows = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await list(tcol(iid, name))])));
  const refs = Object.fromEntries(names.map((name) => [name, byId(rows[name])]));
  return Object.assign((d) => isOpen(d, refs), rows);
}
// An inactive semester drops off teachers' screens, so one with a running class cannot become inactive.
// A course or department hides all its semesters' classes, so the same holds for them.
export const taughtSemesters = async (iid) => new Set((await list(query(tcol(iid, 'teachingAssignments'), where('active', '==', true)))).map((a) => a.semesterId));
export const stillTaught = (name) => new Error(`${name} has a running class, so it cannot be made inactive. End its assignments under Teaching assignments first.`);
const semestersOf = async (iid, collectionName, id) => (collectionName === 'semesters' ? [{ id }]
  : list(query(tcol(iid, 'semesters'), where(collectionName === 'courses' ? 'courseId' : 'departmentId', '==', id))));
export const enrolledCount = async (iid, semesterId) =>
  (await getCountFromServer(query(tcol(iid, 'enrollments'), where('semesterId', '==', semesterId), where('status', '==', 'ACTIVE')))).data().count;
// What to tell an admin before students' semesters are made inactive; '' when nobody is enrolled there.
export async function enrolledNote(iid, collectionName, id) {
  const counts = await Promise.all((await semestersOf(iid, collectionName, id)).map((s) => enrolledCount(iid, s.id)));
  const total = counts.reduce((sum, n) => sum + n, 0);
  return total ? `Students still enrolled there: ${total}. Their classes are not offered for new records until it is active again.` : '';
}
export async function assertNotTaught(iid, collectionName, id, name) {
  const semesters = await semestersOf(iid, collectionName, id);
  const taught = await taughtSemesters(iid);
  if (semesters.some((s) => taught.has(s.id))) throw stillTaught(name);
}
// 30 IDs in one query, the most Firestore takes: every request also pays for two rule lookups. A record that is gone is left out.
export const loadByIds = async (iid, name, ids) => byId((await Promise.all(chunk([...new Set(ids.filter(Boolean))], 30)
  .map((part) => list(query(tcol(iid, name), where(documentId(), 'in', part)))))).flat());
// The enrollment a student is in now, if any.
export const currentClass = async (iid, studentId) =>
  currentEnrollment(await list(query(tcol(iid, 'enrollments'), where('studentId', '==', studentId), where('status', '==', 'ACTIVE'))));
// Their attendance in this semester: a good earlier one must not hide that they are under 75% now. Someone in no class sees it all.
// shortcut: for someone repeating a semester, last year's marks in it still count. Compare with enrolledAt if a college needs that.
export async function semesterAttendance(iid, studentId) {
  const now = await currentClass(iid, studentId);
  return list(query(tcol(iid, 'studentAttendance'), where('studentId', '==', studentId), ...(now ? [where('semesterId', '==', now.semesterId)] : [])));
}
// A student's published results, each with its exam. Asks only about the semesters they were enrolled in: on results day every
// student opens this. Rules do not filter: a query that could touch an unpublished result is refused as a whole, so each is read by its ID.
export async function publishedResults(iid, studentId) {
  const semesters = (await list(query(tcol(iid, 'enrollments'), where('studentId', '==', studentId)))).map((e) => e.semesterId);
  const exams = (await Promise.all(chunk(semesters, 30).map((part) =>
    list(query(tcol(iid, 'exams'), where('status', '==', 'PUBLISHED'), where('semesterId', 'in', part)))))).flat();
  const snaps = await Promise.all(exams.map((e) => getDoc(tdoc(iid, 'results', `${e.id}_${studentId}`))));
  return snaps.flatMap((s, i) => (s.exists() ? [{ id: s.id, ...s.data(), exam: exams[i] }] : []));
}
// The same section name exists in every semester, so each class also says which semester its section is in.
// openOnly drops classes under anything inactive. Reads only what the classes point at: students open these screens too.
export async function namedClasses(iid, classes, openOnly) {
  const load = (name, ids) => loadByIds(iid, name, ids);
  const sections = await load('sections', classes.map((c) => c.sectionId));
  const semesters = await load('semesters', [...classes, ...Object.values(sections)].map((x) => x.semesterId));
  const courses = await load('courses', Object.values(semesters).map((s) => s.courseId));
  const departments = await load('departments', [...Object.values(semesters).map((s) => s.departmentId), ...Object.values(courses).map((c) => c.departmentId)]);
  const labels = byId(sectionLabels(Object.values(sections), semesterLabels(Object.values(semesters), departments, courses)));
  return classes.filter((c) => !openOnly || isOpen(c, { departments, courses, semesters }))
    .map((c) => ({ ...c, sectionName: labels[c.sectionId]?.label || undefined }));
}
// Call before reading what already exists. The returned function then writes only if nobody else has saved through the
// same counter since, so two admins cannot add the same records.
export async function onlyOnce(ref, field) {
  const count = async (get) => (await get(ref)).data()?.[field] ?? 0;
  const before = await count(getDoc);
  return (write) => runTransaction(db, async (tx) => {
    if ((await count((r) => tx.get(r))) !== before) throw new Error('Someone else just saved changes here. Try again.');
    write(tx);
    tx.update(ref, { [field]: before + 1 });
  });
}
// shortcut: checked in the app, not the rules, so two admins saving the same code in the same second both succeed. Codes are kept in capitals.
export const employeeCode = (raw) => raw.trim().toUpperCase();
export async function assertCodeFree(iid, raw, exceptId) {
  const taken = (await list(query(tcol(iid, 'faculty'), where('employeeCode', 'in', [...new Set([raw.trim(), employeeCode(raw)])])))).find((f) => f.id !== exceptId);
  if (taken) throw new Error(`The employee code ${employeeCode(raw)} already belongs to ${taken.name}.`);
}
export const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

async function updateInParts(iid, collectionName, rows, fields, size = 100) {
  for (const part of chunk(rows, size)) {
    const batch = writeBatch(db);
    part.forEach((r) => batch.update(tdoc(iid, collectionName, r.id), { ...fields, updatedAt: serverTimestamp() }));
    await batch.commit();
  }
}
// A slot write costs 3 rule lookups and one batch allows about 20, so a few at a time.
const SLOTS_PER_BATCH = 5;

// Classes, periods, coming substitute days, posted assignments and draft exam papers keep their own copy of the
// subject's name. Published papers and results stay as they were issued. Only stale copies are written.
export async function setSubjectNameOnClasses(iid, subjectId, name, today) {
  const where_ = (collectionName, field, value) => list(query(tcol(iid, collectionName), where(field, '==', value)));
  const [assignments, slots, papers, drafts, covers] = await Promise.all([
    where_('teachingAssignments', 'subjectId', subjectId), where_('timetableSlots', 'subjectId', subjectId),
    where_('examSubjects', 'subjectId', subjectId), where_('exams', 'status', 'DRAFT'),
    list(query(tcol(iid, 'timetableChanges'), where('date', '>=', today)))]);
  const tasks = (await Promise.all(assignments.map((a) => where_('tasks', 'assignmentId', a.id)))).flat();
  const write = (collectionName, rows, size) => updateInParts(iid, collectionName, rows.filter((r) => r.subjectName !== name), { subjectName: name }, size);
  await write('timetableSlots', slots, SLOTS_PER_BATCH);
  await write('timetableChanges', covers.filter((c) => slots.some((s) => s.id === c.slotId)));
  await write('examSubjects', papers.filter((p) => drafts.some((e) => e.id === p.examId)));
  await write('tasks', tasks);
  await write('teachingAssignments', assignments);
}

// Names are remembered for 10 minutes: these screens reload whenever the college changes, and the free plan counts every read.
const NAME_MS = 10 * 60_000;
const nameCache = new Map();
async function currentName(iid, collectionName, id, field) {
  const key = `${iid}/${collectionName}/${id}`;
  let hit = nameCache.get(key);
  if (!hit || Date.now() - hit.at >= NAME_MS) {
    // A refused read (a librarian, once their library is turned off) must not lose the list: the written name stays.
    hit = { at: Date.now(), data: getDoc(tdoc(iid, collectionName, id)).then((d) => d.data(), () => undefined) };
    nameCache.set(key, hit);
  }
  return (await hit.data)?.[field];
}

// Requests, loans and fee entries keep the name as it was when written. Screens show today's,
// and fall back to the written one when the record is gone or cannot be read.
export async function withCurrentNames(iid, rows, collectionName, idField, nameField, sourceField = 'name') {
  const ids = [...new Set(rows.map((r) => r[idField]).filter(Boolean))];
  const names = new Map(await Promise.all(ids.map(async (id) => [id, await currentName(iid, collectionName, id, sourceField)])));
  return rows.map((r) => (names.get(r[idField]) ? { ...r, [nameField]: names.get(r[idField]) } : r));
}

// Classes, timetable periods and posted assignments keep their own copy of the teacher's name, and students read those, not the profile.
// An inactive teacher shows as "No teacher" there; facultyId stays, so reactivating or "Replace teacher" still works.
export async function setTeacherOnClasses(iid, facultyId, name, inactive, today) {
  const mine = (collectionName, field = 'facultyId') => list(query(tcol(iid, collectionName), where(field, '==', facultyId)));
  const [assignments, slots, covers, tasks] = await Promise.all([mine('teachingAssignments'), mine('timetableSlots'), mine('timetableChanges', 'substituteFacultyId'), mine('tasks')]);
  const shown = inactive ? 'No teacher' : name;
  await updateInParts(iid, 'timetableSlots', slots, { facultyName: shown }, SLOTS_PER_BATCH);
  await updateInParts(iid, 'timetableChanges', covers.filter((c) => c.date >= today), { substituteFacultyName: shown });
  await updateInParts(iid, 'tasks', tasks, { facultyName: shown });
  await updateInParts(iid, 'teachingAssignments', assignments, { facultyName: shown, teacherInactive: inactive });
}

// A section's running classes. teacherInactive is also set for a teacher deactivated before assignments carried the flag.
export async function sectionClasses(iid, sectionId) {
  const [rows, faculty] = await Promise.all([
    list(query(tcol(iid, 'teachingAssignments'), where('sectionId', '==', sectionId), where('active', '==', true))),
    list(tcol(iid, 'faculty'))]);
  const F = byId(faculty);
  return rows.map((a) => ({ ...a, teacherInactive: a.teacherInactive || F[a.facultyId]?.status !== 'ACTIVE' }));
}

// Removes timetable periods: their substitute or cancelled days from today on, then the periods and their locks.
// A substitute's class is shown from the booking itself, so a booking left behind still sends them to it.
// Bookings go first, so a run that stops part way can still find them through the periods. `log` joins the first period batch.
export async function removeSlots(iid, slots, today, log) {
  if (!slots.length) return;
  const coming = await list(query(tcol(iid, 'timetableChanges'), where('date', '>=', today)));
  for (const part of chunk(coming.filter((c) => slots.some((s) => s.id === c.slotId)), 100)) {
    const batch = writeBatch(db);
    part.forEach((c) => batch.delete(tdoc(iid, 'timetableChanges', c.id)));
    await batch.commit();
  }
  for (const [i, part] of chunk(slots, 100).entries()) {
    const batch = writeBatch(db);
    if (i === 0) log?.(batch);
    part.forEach((s) => { slotLocks(s).forEach((id) => batch.delete(tdoc(iid, 'timetableLocks', id))); batch.delete(tdoc(iid, 'timetableSlots', s.id)); });
    await batch.commit();
  }
}
export const removeFromTimetable = async (iid, assignmentId, today) =>
  removeSlots(iid, await list(query(tcol(iid, 'timetableSlots'), where('assignmentId', '==', assignmentId))), today);

// What was recorded under a teaching assignment.
async function assignmentHistory(iid, id) {
  const any = async (q) => (await list(query(q, limit(1)))).length;
  const under = (name) => query(tcol(iid, name), where('assignmentId', '==', id));
  const found = await Promise.all([
    any(under('studentAttendance')), any(under('classSessions')), any(under('studentMarks')), any(under('tasks')),
    any(tcol(iid, 'teachingAssignments', id, 'documents'))]);
  return [...new Set(['attendance', 'attendance', 'marks', 'posted assignments', 'study materials'].filter((_, i) => found[i]))];
}

// An ended assignment with anything recorded under it stays, or those records would belong to no class.
export async function deleteAssignment(iid, id, today, log) {
  const used = await assignmentHistory(iid, id);
  if (used.length) throw new Error(`This assignment has ${used.join(', ')}, so it cannot be deleted. It stays as the record of who taught the class.`);
  await removeFromTimetable(iid, id, today); // one ended before End removed periods may still have some
  const batch = writeBatch(db);
  log(batch);
  batch.delete(tdoc(iid, 'teachingAssignments', id));
  await batch.commit();
}

// Creates the Auth account with a random password nobody sees; the person sets their own
// through the reset email. Runs on a second app instance so the admin stays signed in.
// Logins made here whose records are not saved yet, by email: a retry reuses one instead of being told the email is taken.
const unsaved = new Map();
// A typed password is reused only with the same password: a different one must not silently keep the old login's.
export async function createAuthUser(email, password) {
  const kept = unsaved.get(email);
  if (kept && (!password || password === kept.password)) return kept.user.uid;
  const secondary = secondaryAuth();
  const chosen = password ?? crypto.randomUUID() + crypto.randomUUID();
  const cred = await createUserWithEmailAndPassword(secondary, email, chosen);
  await signOut(secondary);
  unsaved.set(email, { user: cred.user, password: chosen });
  return cred.user.uid;
}

// Saves the records that go with a new login. If that fails, the login is removed too, or the email could never be used.
export async function commitLogin(batch, email) {
  try {
    await batch.commit();
  } catch (err) {
    const user = unsaved.get(email)?.user;
    if (user && await deleteUser(user).then(() => true, () => false)) unsaved.delete(email);
    throw err;
  }
  unsaved.delete(email);
}

// A deleted person's login cannot be removed from the browser, only blocked, so adding the same email again takes it over.
export async function createLogin(iid, role, email) {
  try {
    return await createAuthUser(email);
  } catch (err) {
    if (err.code !== 'auth/email-already-in-use') throw err;
    const gone = await list(query(collection(db, 'users'), where('institutionId', '==', iid), where('email', '==', email), where('deleted', '==', true)));
    const old = gone.find((u) => u.role === role);
    if (old) return old.id;
    // A login's role can never change, so say why this email is stuck.
    if (gone.length) throw new Error(`This email belonged to a deleted ${gone[0].role.toLowerCase()} login, so it can only be used for a ${gone[0].role.toLowerCase()} again.`);
    throw err;
  }
}

export const sendSetPasswordEmail = (email) => sendPasswordResetEmail(auth, email);
// The person is saved by now, so a failed email must not look like a failed save; `notify` gets the message instead.
export const emailNewLogin = (email, notify) => sendSetPasswordEmail(email)
  .catch(() => notify(`Saved, but the email did not go to ${email}. They can use "Forgot password" on the sign-in page.`));

export const slug = (s) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
