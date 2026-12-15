import globals from 'globals'

export default [
  {
    files: ['src/**/*.js', 'tests/**/*.js', 'scripts/**/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'commonjs',
      globals: {
        ...globals.node,
        Pool: true,
        crypto: true,
        hasPermission: true,
        verifyToken: true,
        hashPassword: true,
        createToken: true,
        verifyPassword: true,
      },
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-console': 'off',
      'no-undef': 'error',
      'no-constant-condition': 'error',
    },
  },
]
