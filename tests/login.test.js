import { expect, it, vi } from 'vitest';

// Every email is already taken in Auth; `gone` is this college's deleted logins for it.
const state = vi.hoisted(() => ({ gone: [], code: 'auth/email-already-in-use' }));
vi.mock('firebase/auth', () => ({
  createUserWithEmailAndPassword: async () => { throw Object.assign(new Error(state.code), { code: state.code }); },
}));
vi.mock('firebase/firestore', () => ({
  collection: () => 0, query: () => 0, where: () => 0,
  getDocs: async () => ({ docs: state.gone.map(({ id, ...d }) => ({ id, data: () => d })) }),
}));
vi.mock('../src/lib/firebase', () => ({ db: {}, secondaryAuth: () => 0 }));
vi.mock('../src/lib/tenant', () => ({}));

const { createLogin } = await import('../src/lib/data');

it('takes over only a deleted login of the same role', async () => {
  state.gone = [{ id: 'u1', role: 'STUDENT' }];
  await expect(createLogin('i', 'STUDENT', 'a@b.c')).resolves.toBe('u1');
  await expect(createLogin('i', 'FACULTY', 'a@b.c')).rejects.toThrow('only be used for a student again');
  state.gone = [];
  await expect(createLogin('i', 'STUDENT', 'a@b.c')).rejects.toThrow('auth/email-already-in-use');
  state.code = 'auth/invalid-email';
  state.gone = [{ id: 'u1', role: 'STUDENT' }];
  await expect(createLogin('i', 'STUDENT', 'a@b.c')).rejects.toThrow('auth/invalid-email');
});
