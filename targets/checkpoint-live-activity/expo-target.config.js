/**
 * The app's widget extension: the checkpoint Live Activity (Lock Screen and
 * Dynamic Island) plus the Home Screen and Lock Screen widgets. Generated into
 * ios/ by `npx expo prebuild`.
 *
 * @type {import('@bacons/apple-targets/app.plugin').ConfigFunction}
 */
module.exports = (config) => ({
  type: 'widget',
  // Must differ from the CheckpointLiveActivity pod, or Swift imports resolve to the widget.
  name: 'CheckpointWidgets',
  displayName: 'Checkpoint',
  bundleIdentifier: '.liveactivity',
  // ActivityContent and stale dates need iOS 16.2.
  deploymentTarget: '16.2',
  frameworks: ['SwiftUI', 'WidgetKit', 'ActivityKit'],
  // Same App Group as the app, so the widgets can read the snapshot that
  // lib/widget-snapshot.ts writes to the shared UserDefaults.
  entitlements: {
    'com.apple.security.application-groups': config.ios.entitlements['com.apple.security.application-groups'],
  },
  colors: {
    $accent: '#C45735',
    $widgetBackground: { light: '#FEF4E8', dark: '#161210' },
  },
});
