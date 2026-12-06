import { firebaseConfig, hasFirebaseConfig } from './firebase-config.js';

const VERSION = '12.9.0';
let appPromise;
let authModulePromise;
let firestoreModulePromise;

export function loadFirebaseApp() {
  if (!hasFirebaseConfig()) return Promise.reject(new Error('Firebase is not configured; using local-only mode.'));
  if (!appPromise) appPromise = import(`https://www.gstatic.com/firebasejs/${VERSION}/firebase-app.js`).then(({ initializeApp, getApps, getApp }) => getApps().length ? getApp() : initializeApp(firebaseConfig));
  return appPromise;
}

export function loadAuthModule() {
  if (!authModulePromise) authModulePromise = import(`https://www.gstatic.com/firebasejs/${VERSION}/firebase-auth.js`);
  return authModulePromise;
}

export function loadFirestoreModule() {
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
