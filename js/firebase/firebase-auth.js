import { firebaseConfig, hasFirebaseConfig } from './firebase-config.js';

const FIREBASE_VERSION = '12.9.0';
const APP_URL = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app.js`;
const AUTH_URL = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-auth.js`;
let firebasePromise;
let authPromise;

async function loadFirebase() {
  if (!hasFirebaseConfig()) throw new Error('Firebase is not configured; using local-only mode.');
  if (!firebasePromise) {
    firebasePromise = import(APP_URL).then(module => module.initializeApp(firebaseConfig));
  }
  return firebasePromise;
}

async function getAuthModule() {
  if (!authPromise) authPromise = import(AUTH_URL);
  return authPromise;
}

async function getAuth() {
  const [app, authModule] = await Promise.all([loadFirebase(), getAuthModule()]);
  return authModule.getAuth(app);
}

export const firebaseAuthAdapter = {
  async register(email, password) {
    const authModule = await getAuthModule();
    return authModule.createUserWithEmailAndPassword(await getAuth(), email, password);
  },
  async login(email, password) {
    const authModule = await getAuthModule();
    return authModule.signInWithEmailAndPassword(await getAuth(), email, password);
  },
  async logout() {
    const authModule = await getAuthModule();
    return authModule.signOut(await getAuth());
  },
  async sendPasswordReset(email) {
    const authModule = await getAuthModule();
    return authModule.sendPasswordResetEmail(await getAuth(), email);
  },
  async sendEmailVerification() {
    const authModule = await getAuthModule();
    const user = (await getAuth()).currentUser;
    if (!user) throw new Error('You must be signed in to verify an email address.');
    return authModule.sendEmailVerification(user);
  },
  async reloadCurrentUser() {
    const auth = await getAuth();
    if (!auth.currentUser) throw new Error('You must be signed in to refresh verification status.');
    await auth.currentUser.reload();
    return auth.currentUser;
  },
  async getCurrentUser() { return (await getAuth()).currentUser; },
  async onAuthStateChanged(callback) {
    const authModule = await getAuthModule();
    return authModule.onAuthStateChanged(await getAuth(), callback);
  }
};
