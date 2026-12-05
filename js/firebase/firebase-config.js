export function hasFirebaseConfig(config = firebaseConfig) {
  return ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId']
    .every(field => typeof config[field] === 'string' && config[field].trim().length > 0);
}

// ========================================
// FIREBASE CONFIGURATION - EDIT VALUES BELOW
// ========================================
// Firebase web identifiers are public application configuration, not admin secrets.
// Keep Admin SDK credentials and private keys out of this file.
export const firebaseConfig = Object.freeze({
 apiKey: "AIzaSyAghtmJ94WIewUaci-xYZOK7qROVLegEVA",
  authDomain: "student-management-app-820f8.firebaseapp.com",
  projectId: "student-management-app-820f8",
  storageBucket: "student-management-app-820f8.firebasestorage.app",
  messagingSenderId: "715153322169",
  appId: "1:715153322169:web:d0af7f401001b334d1ab68",
  measurementId: "G-EFE90QR5QK"
});
