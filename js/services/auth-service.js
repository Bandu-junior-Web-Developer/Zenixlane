export class AuthService {
  constructor(adapter) {
    this.adapter = adapter;
  }

  register(email, password) { return this.adapter.register(email, password); }
  login(email, password) { return this.adapter.login(email, password); }
  loginWithGoogle() { return this.adapter.loginWithGoogle(); }
  logout() { return this.adapter.logout(); }
  sendPasswordReset(email) { return this.adapter.sendPasswordReset(email); }
  sendEmailVerification() { return this.adapter.sendEmailVerification(); }
  reloadCurrentUser() { return this.adapter.reloadCurrentUser(); }
  reauthenticate(password) { return this.adapter.reauthenticate(password); }
  deleteCurrentUser() { return this.adapter.deleteCurrentUser(); }
  getCurrentUser() { return this.adapter.getCurrentUser(); }
  onAuthStateChanged(callback) { return this.adapter.onAuthStateChanged(callback); }
}
