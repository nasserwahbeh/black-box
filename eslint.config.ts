import eslint from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

const ALLOWED_SHORT_IDENTIFIERS = ['i', 'j', 'k', '_', 'T', 'U', 'K', 'V', 'R', 'E', 'id', 'ui', 'db'];

const BANNED_IDENTIFIERS = ['data', 'info', 'tmp', 'temp', 'flag', 'obj', 'manager', 'helper', 'utils'];

export default defineConfig(
    { ignores: ['**/node_modules/**', '**/build/**', '**/dist/**', 'coverage/**'] },
    eslint.configs.recommended,
    ...tseslint.configs.strictTypeChecked,
    {
        languageOptions: {
            parserOptions: {
                projectService: true,
                tsconfigRootDir: import.meta.dirname,
            },
        },
        rules: {
            curly: ['error', 'all'],
            'id-denylist': ['error', ...BANNED_IDENTIFIERS],
            'id-length': ['error', { min: 3, exceptions: ALLOWED_SHORT_IDENTIFIERS, properties: 'never' }],
            'no-console': 'error',
            '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
            '@typescript-eslint/no-floating-promises': 'error',
            '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
            '@typescript-eslint/naming-convention': [
                'error',
                {
                    selector: 'variable',
                    types: ['boolean'],
                    format: ['PascalCase'],
                    prefix: ['is', 'has', 'can', 'should', 'was', 'did', 'will'],
                },
            ],
        },
    },
);
