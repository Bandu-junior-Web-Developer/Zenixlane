import { getFirebaseAuth, loadAuthModule } from './firebase-runtime.js';

export const firebaseAuthAdapter = {
  async register(email, password) {
    const authModule = await loadAuthModule();
    return authModule.createUserWithEmailAndPassword(await getFirebaseAuth(), email, password);
  },
  async login(email, password) {
    const authModule = await loadAuthModule();
    return authModule.signInWithEmailAndPassword(await getFirebaseAuth(), email, password);
  },
  async loginWithGoogle() {
    const authModule = await loadAuthModule();
    const provider = new authModule.GoogleAuthProvider();
    return authModule.signInWithPopup(await getFirebaseAuth(), provider);
  },
  async logout() {
    const authModule = await loadAuthModule();
    return authModule.signOut(await getFirebaseAuth());
  },
  async sendPasswordReset(email) {
    const authModule = await loadAuthModule();
    return authModule.sendPasswordResetEmail(await getFirebaseAuth(), email);
  },
  async sendEmailVerification() {
    const authModule = await loadAuthModule();
    const user = (await getFirebaseAuth()).currentUser;
    if (!user) throw new Error('You must be signed in to verify an email address.');
    return authModule.sendEmailVerification(user);
  },
  async reloadCurrentUser() {
    const auth = await getFirebaseAuth();
    if (!auth.currentUser) throw new Error('You must be signed in to refresh verification status.');
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    return auth.currentUser;
  },
  async reauthenticate(password) {
    const authModule = await loadAuthModule();
    const user = (await getFirebaseAuth()).currentUser;
    if (!user?.email) throw new Error('You must be signed in to continue.');
    const providers = (user.providerData || []).map(p => p.providerId);
    if (!password && providers.includes('google.com') && !providers.includes('password')) {
      return authModule.reauthenticateWithPopup(user, new authModule.GoogleAuthProvider());
    }
    const credential = authModule.EmailAuthProvider.credential(user.email, password);
    return authModule.reauthenticateWithCredential(user, credential);
  },
  async deleteCurrentUser() {
    const authModule = await loadAuthModule();
    const user = (await getFirebaseAuth()).currentUser;
    if (!user) throw new Error('You must be signed in to delete the account.');
    return authModule.deleteUser(user);
  },
  async getCurrentUser() { return (await getFirebaseAuth()).currentUser; },
  async onAuthStateChanged(callback) {
    const authModule = await loadAuthModule();
    return authModule.onAuthStateChanged(await getFirebaseAuth(), callback);
  }
};
