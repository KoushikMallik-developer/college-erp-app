import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { nowIn, todayIn } from '../lib/calc';
import { featureOn } from '../lib/features';

const Ctx = createContext(null);
export const useCtx = () => useContext(Ctx);

// verifying: signed in with Firebase, but the account and college are still being read, so the sign-in page must not look idle.
const EMPTY = { loading: false, verifying: false, user: null, profile: null, institution: null, error: '' };

export function AuthProvider({ children }) {
  const [state, setState] = useState({ ...EMPTY, loading: true });

  useEffect(
    () =>
      onAuthStateChanged(auth, async (user) => {
        if (!user) return setState(EMPTY);
        setState((s) => ({ ...s, verifying: true }));
        const reject = async (error) => {
          await signOut(auth);
          setState({ ...EMPTY, error });
        };
        try {
          const snap = await getDoc(doc(db, 'users', user.uid));
          const profile = snap.exists() ? snap.data() : null;
          if (!profile || profile.active !== true) return reject('This account is not active. Contact your college admin.');
          let institution = null;
          if (profile.role !== 'PLATFORM_ADMIN') {
            try {
              const inst = await getDoc(doc(db, 'institutions', profile.institutionId));
              institution = { id: inst.id, ...inst.data() };
            } catch (e) {
              if (e?.code !== 'permission-denied') throw e; // a dropped network is not a suspended college
              return reject('This college is suspended or unavailable. Contact the platform owner.');
            }
          }
          // Logins that exist only for one feature are refused while it is off.
          const needs = { PARENT: 'parents', LIBRARIAN: 'library' }[profile.role];
          if (needs && !featureOn(institution.off, needs)) return reject('This kind of access is switched off for your college.');
          setState({ ...EMPTY, user, profile, institution });
        } catch (e) {
          if (e?.code === 'permission-denied') return reject('Could not load your account.');
          // Offline or timed out: keep the sign-in, so a reload tries again without asking for the password.
          setState({ ...EMPTY, error: 'Could not reach the server. Check your connection and reload the page.' });
        }
      }),
    [],
  );

  const value = useMemo(() => {
    const { user, profile, institution } = state;
    const tz = institution?.timezone ?? 'UTC';
    return {
      ...state,
      uid: user?.uid,
      role: profile?.role,
      iid: profile?.institutionId,
      has: (feature) => featureOn(institution?.off, feature),
      today: () => todayIn(tz),
      dateOf: (timestamp) => (timestamp ? todayIn(tz, timestamp.toDate()) : ''), // '' (before any date) when it was not recorded
      now: () => nowIn(tz),
      logout: () => signOut(auth),
    };
  }, [state]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
