import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'

const processImports = ['child_process', 'node:child_process'].map((name) => ({
  name,
  message:
    'Only src/main/scan/git/runner.ts, src/main/scan/network/glab.ts, src/main/scan/network/gh.ts, src/main/skills/runner.ts and src/main/open.ts may start processes.'
}))

export default tseslint.config(
  { ignores: ['node_modules', 'out', 'dist', 'coverage', '.scratch'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules
  },
  {
    files: ['src/main/**/*.ts', 'src/preload/**/*.ts', '*.ts', '*.mjs'],
    languageOptions: { globals: globals.node }
  },
  // Read-only by construction: only the git runner, the glab runner, the gh runner, the runner of the check for
  // skill updates and the module that opens other applications may start a process.
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: processImports }
      ]
    }
  },
  {
    files: [
      'src/main/scan/git/runner.ts',
      'src/main/scan/network/glab.ts',
      'src/main/scan/network/gh.ts',
      'src/main/skills/runner.ts',
      'src/main/open.ts',
      'src/main/scan/git/testRepos.ts'
    ],
    rules: { 'no-restricted-imports': 'off' }
  },
  // The renderer talks to the main process only through the preload API and `src/shared`.
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: processImports,
          patterns: [
            {
              group: ['**/main/**', '@main', '@main/**', '**/src/main'],
              message: 'The renderer must not import from src/main; use src/shared.'
            }
          ]
        }
      ]
    }
  }
)
