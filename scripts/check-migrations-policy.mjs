/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check
/** Validate migration immutability and naming/shape invariants for new migrations. */

import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_INTEGRATION_REFS, findClosestMergeBase, gitLines, gitMergeBase, gitPaths } from './lib/git.mjs';

const MIGRATION_DIR_REL = 'packages/backend/migration';
const MIGRATION_NAME_RE = /^(\d{13})-([a-zA-Z0-9-]+)\.js$/;

/**
 * @param {string} fileName
 * @param {string} content
 * @returns {string[]}
 */
export function inspectNewMigration(fileName, content) {
	/** @type {string[]} */
	const errors = [];

	if (fileName.endsWith('.ts')) {
		errors.push(`${fileName}: migrations must be written in ESM .js, not .ts`);
		return errors;
	}

	const match = MIGRATION_NAME_RE.exec(fileName);
	if (!match) {
		errors.push(`${fileName}: filename must match {13-digit-unixMs}-{name}.js`);
		return errors;
	}

	const timestamp = match[1];
	const classMatch = content.match(new RegExp(`export\\s+class\\s+([A-Za-z0-9_]+${timestamp})\\b`));
	if (!classMatch) {
		errors.push(`${fileName}: missing \`export class <Name>${timestamp}\``);
	} else {
		const className = classMatch[1];
		const namePropRe = new RegExp(`name\\s*=\\s*['"\`]${className}['"\`]`);
		if (!namePropRe.test(content)) {
			errors.push(`${fileName}: migration class must define \`name = '${className}'\``);
		}
	}

	const upMatch = content.match(/async\s+up\s*\(\s*[a-zA-Z0-9_]+(?:\s*:\s*[^)]+)?\)\s*\{([\s\S]*?)\n\t\}/);
	if (!upMatch || upMatch[1].trim() === '') {
		errors.push(`${fileName}: missing non-empty \`async up(queryRunner)\` implementation`);
	}

	const downMatch = content.match(/async\s+down\s*\(\s*[a-zA-Z0-9_]+(?:\s*:\s*[^)]+)?\)\s*\{([\s\S]*?)\n\t\}/);
	if (!downMatch || downMatch[1].trim() === '') {
		errors.push(`${fileName}: missing non-empty \`async down(queryRunner)\` implementation`);
	}

	if (/CREATE\s+INDEX\s+CONCURRENTLY/i.test(content) && !/\btransaction\s*=/.test(content)) {
		errors.push(`${fileName}: uses CREATE INDEX CONCURRENTLY without setting \`transaction =\` property`);
	}

	return errors;
}

/**
 * @param {string} repoRoot
 * @param {string} base
 * @returns {string[]}
 */
export function checkMigrationChanges(repoRoot, base) {
	/** @type {string[]} */
	const errors = [];

	const baseMigrations = new Set(gitPaths(['ls-tree', '-r', '--name-only', '-z', base, '--', MIGRATION_DIR_REL]));

	const committedDiff = gitLines(['diff', '--name-status', `${base}...HEAD`, '--', MIGRATION_DIR_REL]);
	const workingDiff = gitLines(['diff', '--name-status', 'HEAD', '--', MIGRATION_DIR_REL]);
	const untracked = gitPaths(['ls-files', '--others', '--exclude-standard', '-z', '--', MIGRATION_DIR_REL]);

	/** @type {Set<string>} */
	const addedFiles = new Set(untracked);

	for (const line of [...committedDiff, ...workingDiff]) {
		const parts = line.split('\t');
		const status = parts[0];
		const firstPath = parts[1];
		const secondPath = parts[2];

		if (status.startsWith('A')) {
			if (!baseMigrations.has(firstPath)) {
				addedFiles.add(firstPath);
			}
			continue;
		}

		if (status.startsWith('R') || status.startsWith('C')) {
			if (baseMigrations.has(firstPath)) {
				errors.push(`${firstPath}: merged migration cannot be renamed or modified (${status})`);
			}
			if (secondPath && !baseMigrations.has(secondPath)) {
				addedFiles.add(secondPath);
			}
			continue;
		}

		if (baseMigrations.has(firstPath)) {
			errors.push(`${firstPath}: merged migration cannot be modified or deleted (${status})`);
		}
	}

	for (const relPath of [...addedFiles].sort()) {
		if (relPath.endsWith('README.md')) continue;
		const fullPath = resolve(repoRoot, relPath);
		if (!existsSync(fullPath)) continue;
		const content = readFileSync(fullPath, 'utf8');
		errors.push(...inspectNewMigration(basename(relPath), content));
	}

	return errors;
}

/**
 * @param {string[]} args
 * @returns {string | null | undefined}
 */
function parseBaseRef(args) {
	if (args.length === 0) return process.env.MISSKEY_BASE_REF || null;
	if (args.length === 2 && args[0] === '--base' && args[1] !== '' && !args[1].startsWith('--')) return args[1];
	return undefined;
}

function main() {
	const baseRef = parseBaseRef(process.argv.slice(2));
	if (baseRef === undefined) {
		console.error('usage: node scripts/check-migrations-policy.mjs [--base <ref>]');
		return 2;
	}

	const repoRoot = gitLines(['rev-parse', '--show-toplevel'])[0];
	if (repoRoot === undefined) {
		console.error('check-migrations-policy: not inside a git repository');
		return 2;
	}
	process.chdir(repoRoot);

	const base = baseRef !== null ? gitMergeBase(baseRef) : findClosestMergeBase(DEFAULT_INTEGRATION_REFS);
	const errors = checkMigrationChanges(repoRoot, base);
	if (errors.length > 0) {
		for (const err of errors) console.error(`ERROR: ${err}`);
		return 1;
	}

	console.log('Migrations policy: PASS');
	return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	process.exitCode = main();
}
