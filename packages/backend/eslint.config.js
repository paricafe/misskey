import tsParser from '@typescript-eslint/parser';
import globals from 'globals';
import sharedConfig from '../shared/eslint.config.js';

export default [
	...sharedConfig,
	{
		ignores: ['**/node_modules', 'built', '@types/**/*', 'migration', 'test-federation/volumes'],
	},
	{
		languageOptions: {
			globals: {
				...globals.node,
			},
		},
	},
	{
		files: ['**/*.ts', '**/*.tsx'],
		languageOptions: {
			parserOptions: {
				parser: tsParser,
				project: ['./tsconfig.json', './test/tsconfig.json', './test-federation/tsconfig.json'],
				sourceType: 'module',
				tsconfigRootDir: import.meta.dirname,
			},
		},
		rules: {
			'import/order': ['warn', {
				groups: [
					'builtin',
					'external',
					'internal',
					'parent',
					'sibling',
					'index',
					'object',
					'type',
				],
				pathGroups: [{
					pattern: '@/**',
					group: 'external',
					position: 'after',
				}],
			}],
			'no-restricted-globals': ['error', {
				name: '__dirname',
				message: 'Not in ESModule. Use `import.meta.url` instead.',
			}, {
				name: '__filename',
				message: 'Not in ESModule. Use `import.meta.url` instead.',
			}],
			'no-restricted-syntax': ['error', {
				selector: 'CallExpression[callee.name="Not"] > Literal[value=null]',
				message: 'Use `Not(IsNull())` instead of `Not(null)` in TypeORM queries.',
			}],
		},
	},
	{
		files: ['src/server/api/endpoints/**/*.ts'],
		ignores: ['**/*.test.ts'],
		rules: {
			'no-restricted-syntax': ['error', {
				selector: 'CallExpression[callee.name="Not"] > Literal[value=null]',
				message: 'Use `Not(IsNull())` instead of `Not(null)` in TypeORM queries.',
			}, {
				selector: 'ExportNamedDeclaration > VariableDeclaration > VariableDeclarator[id.name=/^(meta|paramDef)$/]:not([init.type="TSAsExpression"][init.typeAnnotation.type="TSTypeReference"][init.typeAnnotation.typeName.name="const"])',
				message: 'API endpoint `meta` and `paramDef` must end with `as const`.',
			}],
		},
	},
];
