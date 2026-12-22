// Marks each bundle so Sentry can match a crash to its source maps.
const { getSentryExpoConfig } = require('@sentry/react-native/metro');

module.exports = getSentryExpoConfig(__dirname, { includeWebReplay: false, includeWebFeedback: false });
