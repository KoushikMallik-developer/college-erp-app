import { collection, getDoc, getDocs, query, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { createUserWithEmailAndPassword, sendPasswordResetEmail, signOut } from 'firebase/auth';
import { auth, db, secondaryAuth } from './firebase';
import { isOpen } from './calc';
import { tcol, tdoc } from './tenant';

export const list = async (q) => (await getDocs(q)).docs.map((d) => ({ id: d.id, ...d.data() }));
export const byId = (docs) => Object.fromEntries(docs.map((d) => [d.id, d]));
// The filter for dropdowns that create something new (see isOpen). Existing records keep showing their names.
export async function openFilter(iid, today) {
  const names = ['departments', 'courses', 'academicYears', 'semesters'];
  const refs = Object.fromEntries(await Promise.all(names.map(async (name) => [name, byId(await list(tcol(iid, name)))])));
  return (d) => isOpen(d, refs, today);
}
// The same filter for a few classes: reads only what they point at, not every semester the college ever had.
export async function openClasses(iid, classes, today) {
  const load = async (name, ids) => byId(await Promise.all([...new Set(ids.filter(Boolean))].map(async (id) => ({ id, ...(await getDoc(tdoc(iid, name, id))).data() }))));
  const semesters = await load('semesters', classes.map((c) => c.semesterId));
  const [courses, academicYears] = await Promise.all([
    load('courses', Object.values(semesters).map((s) => s.courseId)), load('academicYears', Object.values(semesters).map((s) => s.academicYearId))]);
  const departments = await load('departments', Object.values(courses).map((c) => c.departmentId));
  return classes.filter((c) => isOpen(c, { departments, courses, academicYears, semesters }, today));
}
export const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

// Classes, timetable periods and posted assignments keep their own copy of the teacher's name, and students read those, not the profile.
// An inactive teacher shows as "No teacher" there; facultyId stays, so reactivating or "Replace teacher" still works.
export async function setTeacherOnClasses(iid, facultyId, name, inactive, today) {
  const mine = (collectionName, field = 'facultyId') => list(query(tcol(iid, collectionName), where(field, '==', facultyId)));
  const [assignments, slots, covers, tasks] = await Promise.all([mine('teachingAssignments'), mine('timetableSlots'), mine('timetableChanges', 'substituteFacultyId'), mine('tasks')]);
  const shown = inactive ? 'No teacher' : name;
  const write = async (collectionName, rows, fields, size) => {
    for (const part of chunk(rows, size)) {
      const batch = writeBatch(db);
      part.forEach((r) => batch.update(tdoc(iid, collectionName, r.id), { ...fields, updatedAt: serverTimestamp() }));
      await batch.commit();
    }
  };
  // A slot write costs 3 rule lookups and one batch allows about 20, so a few at a time.
  await write('timetableSlots', slots, { facultyName: shown }, 5);
  await write('timetableChanges', covers.filter((c) => c.date >= today), { substituteFacultyName: shown }, 100);
  await write('tasks', tasks, { facultyName: shown }, 100);
  await write('teachingAssignments', assignments, { facultyName: shown, teacherInactive: inactive }, 100);
}

// Creates the Auth account with a random password nobody sees; the person sets their own
// through the reset email. Runs on a second app instance so the admin stays signed in.
export async function createAuthUser(email, password = crypto.randomUUID() + crypto.randomUUID()) {
  const secondary = secondaryAuth();
  const cred = await createUserWithEmailAndPassword(secondary, email, password);
  await signOut(secondary);
  return cred.user.uid;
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

export const slug = (s) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
