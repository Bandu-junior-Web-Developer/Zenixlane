// Pure helpers for the "Install for Android" banner. Kept separate from
// app.js so the platform/label/visibility rules are unit-testable.

export function installPlatform(userAgent = '', { platform = '', maxTouchPoints = 0 } = {}) {
  const ua = String(userAgent || '');
  if (/Android/i.test(ua)) return 'android';
  // iPhone/iPod, plus iPadOS which reports as MacIntel with touch points.
  if (/iPhone|iPad|iPod/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1)) return 'ios';
  return 'other';
}

export function installLabel(platform) {
  return platform === 'android' ? 'Install for Android' : 'Install app';
}

export function installFallback(platform) {
  if (platform === 'android') return 'Browser menu ⋮ → Install app ကို နှိပ်ပါ။';
  if (platform === 'ios') return 'Share → Add to Home Screen ကို နှိပ်ပါ။';
  return 'Browser menu ကနေ Install app ကို နှိပ်ပါ။';
}

// The Home banner shows only when the app is not already installed and the
// user has not dismissed it. The Settings entry ignores dismissal.
export function shouldShowInstallBanner({ standalone = false, dismissed = false, installed = false } = {}) {
  return !standalone && !dismissed && !installed;
}

export function shouldShowInstallSettings({ standalone = false, installed = false } = {}) {
  return !standalone && !installed;
}
