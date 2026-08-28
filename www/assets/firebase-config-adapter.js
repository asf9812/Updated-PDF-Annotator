'use strict';

(function installFirebaseConfigAdapter(root) {
  // Google AI Studio's Firebase integration generates Firebase source for the imported app rather than exposing a documented runtime config global.
  // After AI Studio enables Firebase Auth, its generated initialization code should register the SAME Auth instance/functions here:
  // PDFStudioFirebaseConfigAdapter.registerNativeIntegration({ auth, app, GoogleAuthProvider, signInWithPopup, reauthenticateWithPopup });
  // This bridge copies no Firebase config values and does not initialize or use Firestore.
  const SOURCE_NATIVE = 'ai-studio-native';
  const SOURCE_MANUAL = 'manual-fallback';
  const SOURCE_NONE = 'none';

  let nativeIntegration = null;
  let initializationState = 'not-configured';
  let initializationError = '';
  let firebaseSignedIn = false;
  let driveConnected = false;

  function isFunction(value) {
    return typeof value === 'function';
  }

  function normalizeNativeIntegration(value) {
    if (!value || typeof value !== 'object') return null;
    const auth = value.auth || null;
    const GoogleAuthProvider = value.GoogleAuthProvider || value.authSdk?.GoogleAuthProvider || null;
    const signInWithPopup = value.signInWithPopup || value.authSdk?.signInWithPopup || null;
    const reauthenticateWithPopup = value.reauthenticateWithPopup || value.authSdk?.reauthenticateWithPopup || null;
    const credentialFromResult = value.credentialFromResult || value.authSdk?.credentialFromResult || null;
    if (!auth || !isFunction(GoogleAuthProvider) || !isFunction(signInWithPopup)) return null;
    return {
      app: value.app || null,
      auth,
      authSdk: {
        GoogleAuthProvider,
        signInWithPopup,
        ...(isFunction(reauthenticateWithPopup) ? { reauthenticateWithPopup } : {}),
        ...(isFunction(credentialFromResult) ? { credentialFromResult } : {})
      }
    };
  }

  function registerNativeIntegration(value) {
    const normalized = normalizeNativeIntegration(value);
    if (!normalized) {
      initializationState = 'failed';
      initializationError = 'AI Studio Firebase integration was detected but its Authentication bridge is incomplete.';
      return false;
    }
    nativeIntegration = normalized;
    initializationState = 'detected';
    initializationError = '';
    firebaseSignedIn = Boolean(normalized.auth?.currentUser);
    return true;
  }

  function clearNativeIntegration() {
    nativeIntegration = null;
    initializationState = 'not-configured';
    initializationError = '';
    firebaseSignedIn = false;
    driveConnected = false;
  }

  function markInitialized() {
    initializationState = 'initialized';
    initializationError = '';
    firebaseSignedIn = Boolean(nativeIntegration?.auth?.currentUser) || firebaseSignedIn;
  }

  function markInitializationFailed(error) {
    initializationState = 'failed';
    initializationError = String(error?.message || error || 'Firebase initialization failed.');
  }

  function setFirebaseSignedIn(value) {
    firebaseSignedIn = Boolean(value);
  }

  function setDriveConnected(value) {
    driveConnected = Boolean(value);
  }

  function getStatus(manualFallbackConfigured = false) {
    const source = nativeIntegration ? SOURCE_NATIVE : (manualFallbackConfigured ? SOURCE_MANUAL : SOURCE_NONE);
    return {
      source,
      nativeDetected: Boolean(nativeIntegration),
      manualFallbackDetected: !nativeIntegration && Boolean(manualFallbackConfigured),
      configured: Boolean(nativeIntegration || manualFallbackConfigured),
      initializationState,
      initialized: initializationState === 'initialized',
      initializationFailed: initializationState === 'failed',
      initializationError: initializationError || null,
      firebaseSignedIn: Boolean(firebaseSignedIn || nativeIntegration?.auth?.currentUser),
      driveConnected: Boolean(driveConnected)
    };
  }

  root.PDFStudioFirebaseConfigAdapter = {
    SOURCE_NATIVE,
    SOURCE_MANUAL,
    SOURCE_NONE,
    registerNativeIntegration,
    clearNativeIntegration,
    getNativeIntegration: () => nativeIntegration,
    markInitialized,
    markInitializationFailed,
    setFirebaseSignedIn,
    setDriveConnected,
    getStatus,
    normalizeNativeIntegration
  };
})(globalThis);
