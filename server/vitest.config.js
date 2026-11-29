// Vitest config — globals: true exposes describe/it/expect/vi without an
// explicit `require('vitest')`, so test files stay compatible with the
// CommonJS source code they're testing. (Vitest itself only ships ESM,
// so a literal `require('vitest')` from a .js test file fails.)
module.exports = {
  test: {
    globals: true,
    include: ['__tests__/**/*.test.js'],
  },
};
