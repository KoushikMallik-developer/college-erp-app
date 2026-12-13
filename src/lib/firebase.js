import { initializeApp } from 'firebase/app';
import { initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence, connectAuthEmulator } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';

const env = import.meta.env;
const config = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  appId: env.VITE_FIREBASE_APP_ID,
};
const useEmulator = env.VITE_USE_EMULATOR === 'true';

// Not getAuth(): that also sets up popup and redirect sign-in, which loads a script from apis.google.com (blocked by our
// content security policy). Sign-in here is email and password only.
const newAuth = (a) => initializeAuth(a, { persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence] });

export const app = initializeApp(config);
export const auth = newAuth(app);
export const db = getFirestore(app);

// App Check: the SDK attaches its token to Firestore calls. Skipped when no site key is set.
export const appCheck = env.VITE_APPCHECK_SITE_KEY && !useEmulator
  ? initializeAppCheck(app, { provider: new ReCaptchaV3Provider(env.VITE_APPCHECK_SITE_KEY), isTokenAutoRefreshEnabled: true })
  : null;

if (useEmulator) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
}

let secondary = null;

// A second app instance lets an admin create an Auth user without being signed out.
export function secondaryAuth() {
  if (!secondary) {
    secondary = newAuth(initializeApp(config, 'secondary'));
    if (useEmulator) connectAuthEmulator(secondary, 'http://127.0.0.1:9099', { disableWarnings: true });
  }
  return secondary;
}
