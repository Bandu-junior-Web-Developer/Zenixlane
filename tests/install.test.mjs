import assert from 'node:assert/strict';
import { installPlatform, installLabel, installFallback, shouldShowInstallBanner, shouldShowInstallSettings } from '../js/core/install-utils.js';

// Platform detection
assert.equal(installPlatform('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120'), 'android');
assert.equal(installPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari'), 'ios');
assert.equal(installPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X)', { platform: 'MacIntel', maxTouchPoints: 5 }), 'ios');
assert.equal(installPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X)', { platform: 'MacIntel', maxTouchPoints: 0 }), 'other');
assert.equal(installPlatform('Mozilla/5.0 (Windows NT 10.0) Chrome/120'), 'other');
assert.equal(installPlatform(''), 'other');

// Labels: Android wording only on Android
assert.equal(installLabel('android'), 'Install for Android');
assert.equal(installLabel('ios'), 'Install app');
assert.equal(installLabel('other'), 'Install app');

// Fallback instructions per platform
assert.match(installFallback('android'), /Install app/);
assert.match(installFallback('ios'), /Add to Home Screen/);
assert.ok(installFallback('other').length > 0);

// Banner visibility
assert.equal(shouldShowInstallBanner({}), true);
assert.equal(shouldShowInstallBanner({ standalone: true }), false);
assert.equal(shouldShowInstallBanner({ dismissed: true }), false);
assert.equal(shouldShowInstallBanner({ installed: true }), false);

// Settings entry survives banner dismissal, hides once installed
assert.equal(shouldShowInstallSettings({}), true);
assert.equal(shouldShowInstallSettings({ standalone: true }), false);
assert.equal(shouldShowInstallSettings({ installed: true }), false);

console.log('install tests passed');
