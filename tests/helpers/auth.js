// A stand-in for Firebase Auth. Tests sign a seeded user in and can make any call fail.
import { vi } from 'vitest';
import { error } from './firestore.js';

let current = null;
let listener = null;
let auto = 0;
const emit = () => listener?.(current);
export const accounts = new Map(); // email -> { uid, password }

export function resetAuth() {
  current = null; listener = null; auto = 0; accounts.clear();
  Object.values(api).forEach((f) => f.mockClear());
}
export const signInAs = (uid, email = `${uid}@demo.test`) => { current = uid ? { uid, email } : null; emit(); };
export const currentUser = () => current;

const api = {
  initializeAuth: vi.fn((app) => ({ secondary: app?.name === 'secondary', get currentUser() { return current; } })),
  connectAuthEmulator: vi.fn(),
  onAuthStateChanged: vi.fn((auth, next) => { listener = next; next(current); return () => { listener = null; }; }),
  signInWithEmailAndPassword: vi.fn(async (auth, email, password) => {
    const found = accounts.get(email);
    if (!found || found.password !== password) throw error('auth/invalid-credential');
    current = { uid: found.uid, email };
    emit();
    return { user: current };
  }),
  createUserWithEmailAndPassword: vi.fn(async (auth, email, password) => {
    if (accounts.has(email)) throw error('auth/email-already-in-use');
    const uid = `new${++auto}`;
    accounts.set(email, { uid, password });
    return { user: { uid, email } };
  }),
  deleteUser: vi.fn(async (user) => { accounts.delete(user.email); }),
  signOut: vi.fn(async (auth) => { if (auth?.secondary) return; current = null; emit(); }),
  sendPasswordResetEmail: vi.fn(async () => {}),
  updatePassword: vi.fn(async () => {}),
  reauthenticateWithCredential: vi.fn(async () => {}),
};

export const {
  initializeAuth, connectAuthEmulator, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  deleteUser, signOut, sendPasswordResetEmail, updatePassword, reauthenticateWithCredential,
} = api;
export const EmailAuthProvider = { credential: (email, password) => ({ email, password }) };
export const indexedDBLocalPersistence = 'indexedDB';
export const browserLocalPersistence = 'local';
export const browserSessionPersistence = 'session';
