const { withSentry } = require('@sentry/react-native/expo');

/**
 * Sentry's own plugin, with source map uploads only when the build can sign in.
 *
 * Without a token its upload step fails before the JavaScript is bundled. Don't
 * use SENTRY_ALLOW_FAILURE for that: the build then succeeds without the
 * bundle, and the app crashes at launch.
 *
 * @param {import('expo/config').ExpoConfig} config
 */
function withSentryCrashReports(config) {
  const canUpload = ['SENTRY_AUTH_TOKEN', 'SENTRY_ORG', 'SENTRY_PROJECT'].every((name) => process.env[name]);
  return withSentry(config, { disableAutoUpload: !canUpload });
}

module.exports = withSentryCrashReports;
