import { firebaseConfig, hasFirebaseConfig } from './firebase-config.js';

// Firebase JS SDK is version-pinned. Review release notes monthly and bump
// VERSION deliberately; CSP script-src only allows www.gstatic.com (S9).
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
  if (!appPromise) appPromise = import(`https://www.gstatic.com/firebasejs/${VERSION}/firebase-app.js`).then(({ initializeApp, getApps, getApp }) => getApps().length ? getApp() : initializeApp(firebaseConfig));
  return appPromise;
}

export function loadAuthModule() {
  try { assertNetworkAvailable(); } catch (error) { return Promise.reject(error); }
  if (!authModulePromise) authModulePromise = import(`https://www.gstatic.com/firebasejs/${VERSION}/firebase-auth.js`);
  return authModulePromise;
}

export function loadFirestoreModule() {
  try { assertNetworkAvailable(); } catch (error) { return Promise.reject(error); }
  if (!firestoreModulePromise) firestoreModulePromise = import(`https://www.gstatic.com/firebasejs/${VERSION}/firebase-firestore.js`);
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
