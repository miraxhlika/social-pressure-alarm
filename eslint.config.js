// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['.expo/**', 'dist/*'],
  },
  {
    // React Compiler advice that is new in the SDK 58 preset. The compiler skips code it can't optimize,
    // so these don't change behavior. Fix them screen by screen, then remove this block.
    rules: {
      'react-hooks/preserve-manual-memoization': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/set-state-in-effect': 'warn',
    },
  },
  {
    files: ['supabase/{functions,tests}/**/*.ts'],
    rules: {
      'import/no-unresolved': 'off',
    },
  },
]);
