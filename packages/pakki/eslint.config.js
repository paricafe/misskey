import globals from 'globals';
import tsParser from '@typescript-eslint/parser';
import sharedConfig from '../shared/eslint.config.js';

export default [
	...sharedConfig,
	{
		ignores: [
			'**/node_modules',
			'built',
		],
	},
	{
		files: ['src/**/*.{ts,tsx}', 'test/**/*.{ts,tsx}', '@types/**/*.d.ts'],
		languageOptions: {
			globals: {
				...Object.fromEntries(Object.entries(globals.node).map(([key]) => [key, 'off'])),
				...globals.browser,
				_VERSION_: false,
				_LANGS_: false,
				_DEV_: false,
			},
			parser: tsParser,
			parserOptions: {
				ecmaFeatures: {
					jsx: true,
				},
				project: ['./tsconfig.json'],
				sourceType: 'module',
				tsconfigRootDir: import.meta.dirname,
			},
		},
		rules: {
			'import/consistent-type-specifier-style': ['error', 'prefer-top-level'],
			'no-restricted-globals': [
				'error',
				{ name: 'open', message: 'Use `window.open`.' },
				{ name: 'close', message: 'Use `window.close`.' },
				{ name: 'fetch', message: 'Use `window.fetch`.' },
				{ name: 'location', message: 'Use `window.location`.' },
				{ name: 'document', message: 'Use `window.document`.' },
				{ name: 'history', message: 'Use `window.history`.' },
				{ name: 'scroll', message: 'Use `window.scroll`.' },
				{ name: 'setTimeout', message: 'Use `window.setTimeout`.' },
				{ name: 'setInterval', message: 'Use `window.setInterval`.' },
				{ name: 'clearTimeout', message: 'Use `window.clearTimeout`.' },
				{ name: 'clearInterval', message: 'Use `window.clearInterval`.' },
			],
		},
	},
	{
		files: ['*.config.{ts,js}'],
		languageOptions: {
			globals: globals.node,
		},
	},
];
