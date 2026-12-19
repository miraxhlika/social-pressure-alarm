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
  // CheckpointNumerals-*.ttf in this folder is written by `npm run numerals:generate` and named in Info.plist.
  frameworks: ['SwiftUI', 'WidgetKit', 'ActivityKit'],
  // Same App Group as the app, so the widgets can read the snapshot that
  // lib/widget-snapshot.ts writes to the shared UserDefaults.
  entitlements: {
    'com.apple.security.application-groups': config.ios.entitlements['com.apple.security.application-groups'],
  },
  colors: {
    $accent: { light: '#2A3F9D', dark: '#D6DF98' },
    $widgetBackground: { light: '#E8E8E4', dark: '#1D130E' },
  },
});
