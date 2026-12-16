import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import prettier from 'eslint-config-prettier'

export default tseslint.config(
  {
    ignores: [
      'out/**',
      'dist/**',
      'release/**',
      'node_modules/**',
      'scripts/.venv/**',
      'promo-video/**',
      'assets/**',
      'data/**',
      'docs/**',
      '.tmp/**',
      '*.cjs',
      'scripts/**/*.mjs',
      'scripts/**/*.cjs'
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks
    },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn'
    }
  },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }
      ],
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-require-imports': 'off'
    }
  },
  // ---- 分层红线守卫（对应 CLAUDE.md） ----
  {
    files: ['src/shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: ['electron', 'node:*', 'better-sqlite3', '@main/*', '@renderer/*']
        }
      ]
    }
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: ['@main/*', 'electron', 'better-sqlite3', 'node:*']
        }
      ]
    }
  },
  {
    files: ['src/main/services/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: ['better-sqlite3', 'drizzle-orm', '**/db/index', '**/db/schema']
        }
      ]
    }
  },
  {
    files: ['src/main/db/repositories/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: ['electron', '**/utils/paths', '**/shared/audio-url']
        }
      ]
    }
  },
  {
    files: ['src/main/ipc/*.ipc.ts'],
    ignores: ['src/main/ipc/helpers.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.object.name='ipcMain'][callee.property.name='handle']",
          message: '请统一使用 helpers.ts 的 typedValidatedHandle / typedValidatedHandleAsync 注册 IPC 通道'
        }
      ]
    }
  },
  {
    files: ['src/main/**/*.ts'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname
      }
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': [
        'error',
        {
          checksVoidReturn: {
            arguments: false
          }
        }
      ]
    }
  },
  prettier
)
