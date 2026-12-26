import { firebaseConfig, hasFirebaseConfig } from './firebase-config.js';

// Firebase JS SDK is version-pinned and self-hosted from js/vendor/firebase/
// (www.gstatic.com is unreachable for some Myanmar users without a VPN, which
// broke Google sign-in). To upgrade: download the three modules for the new
// version from www.gstatic.com/firebasejs/<VERSION>/, replace the vendored
// files, rewrite their firebase-app.js import to ./firebase-app.js, bump
// VERSION and the service-worker cache.
const VERSION = '12.9.0';
let appPromise;
let authModulePromise;
let firestoreModulePromise;

function assertNetworkAvailable() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const error = new Error('Firebase is unavailable while offline; local-only mode remains active.');
    error.code = 'offline';
    throw error;
  }
}

export function loadFirebaseApp() {
  if (!hasFirebaseConfig()) return Promise.reject(new Error('Firebase is not configured; using local-only mode.'));
  try { assertNetworkAvailable(); } catch (error) { return Promise.reject(error); }
  if (!appPromise) appPromise = import('../vendor/firebase/firebase-app.js').then(({ initializeApp, getApps, getApp }) => getApps().length ? getApp() : initializeApp(firebaseConfig));
  return appPromise;
}

export function loadAuthModule() {
  try { assertNetworkAvailable(); } catch (error) { return Promise.reject(error); }
  if (!authModulePromise) authModulePromise = import('../vendor/firebase/firebase-auth.js');
  return authModulePromise;
}

export function loadFirestoreModule() {
  try { assertNetworkAvailable(); } catch (error) { return Promise.reject(error); }
  if (!firestoreModulePromise) firestoreModulePromise = import('../vendor/firebase/firebase-firestore.js');
  return firestoreModulePromise;
}

export async function getFirebaseAuth() {
  const [{ getAuth }, app] = await Promise.all([loadAuthModule(), loadFirebaseApp()]);
  return getAuth(app);
}

export async function getFirestore() {
  const [{ getFirestore }, app] = await Promise.all([loadFirestoreModule(), loadFirebaseApp()]);
  return getFirestore(app);
}
