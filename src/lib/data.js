import { getDocs } from 'firebase/firestore';
import { createUserWithEmailAndPassword, sendPasswordResetEmail, signOut } from 'firebase/auth';
import { auth, secondaryAuth } from './firebase';
import { isOpen } from './calc';
import { tcol } from './tenant';

export const list = async (q) => (await getDocs(q)).docs.map((d) => ({ id: d.id, ...d.data() }));
export const byId = (docs) => Object.fromEntries(docs.map((d) => [d.id, d]));
// The filter for dropdowns that create something new (see isOpen). Existing records keep showing their names.
export async function openFilter(iid, today) {
  const names = ['departments', 'courses', 'academicYears', 'semesters'];
  const refs = Object.fromEntries(await Promise.all(names.map(async (name) => [name, byId(await list(tcol(iid, name)))])));
  return (d) => isOpen(d, refs, today);
}
export const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

// Creates the Auth account with a random password nobody sees; the person sets their own
// through the reset email. Runs on a second app instance so the admin stays signed in.
export async function createAuthUser(email, password = crypto.randomUUID() + crypto.randomUUID()) {
  const secondary = secondaryAuth();
  const cred = await createUserWithEmailAndPassword(secondary, email, password);
  await signOut(secondary);
  return cred.user.uid;
}

export const sendSetPasswordEmail = (email) => sendPasswordResetEmail(auth, email);

export const slug = (s) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
