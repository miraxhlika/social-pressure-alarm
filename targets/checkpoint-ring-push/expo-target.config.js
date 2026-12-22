/**
 * Notification service extension for step 0.4 of BUILD_PLAN.md: a push that
 * carries `ringPush` sets a real AlarmKit alarm, so a server can ring a locked
 * phone. Generated into ios/ by `npx expo prebuild`.
 *
 * @type {import('@bacons/apple-targets/app.plugin').ConfigFunction}
 */
module.exports = (config) => ({
  type: 'notification-service',
  name: 'CheckpointRingPush',
  displayName: 'Checkpoint Ring Push',
  bundleIdentifier: '.ringpush',
  // AlarmKit needs iOS 26. Below that iOS skips the extension and shows the push as it is.
  deploymentTarget: '26.0',
  frameworks: ['UserNotifications', 'AlarmKit', 'AppIntents', 'ActivityKit', 'SwiftUI'],
  // Same App Group as the app, so both write one ring log.
  entitlements: {
    'com.apple.security.application-groups': config.ios.entitlements['com.apple.security.application-groups'],
  },
});
