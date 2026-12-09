import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'data/**/*', 'public/**/*', 'src/**/*', 'tests/**/*', 'api/**/*', 'server.js']
  },
  firebaseRulesPlugin.configs['flat/recommended']
];
