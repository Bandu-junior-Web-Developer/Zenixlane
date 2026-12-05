import { AuthService } from './auth-service.js';
import { firebaseAuthAdapter } from '../firebase/firebase-auth.js';

// The factory is intentionally separate from the UI. A local/mock adapter can be
// selected here for development without changing application modules.
export const authService = new AuthService(firebaseAuthAdapter);
