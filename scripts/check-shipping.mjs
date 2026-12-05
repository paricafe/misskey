/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check
/** Validate changed-file lint, SPDX headers, and locale safety. */

import { statSync } from 'node:fs';
import { join } from 'node:path';
import { execaSync } from 'execa';

import { DEFAULT_INTEGRATION_REFS, findClosestMergeBase, gitLines, gitMergeBase, gitPaths } from './lib/git.mjs';

const LINT_TARGETS = [
	{ root: 'packages/backend', pattern: /^packages\/backend\/(src|test-federation)\/.*\.ts$/ },
	{ root: 'packages/frontend', pattern: /^packages\/frontend\/src\/.*\.(ts|vue)$/ },
	{ root: 'packages/frontend-embed', pattern: /^packages\/frontend-embed\/src\/.*\.(ts|vue)$/ },
	{ root: 'packages/pakki', pattern: /^packages\/pakki\/src\/.*\.(ts|tsx)$/ },
	{ root: 'packages/pakki-standalone', pattern: /^packages\/pakki-standalone\/src\/.*\.(ts|tsx)$/ },
	{ root: 'packages/icons-subsetter', pattern: /^packages\/icons-subsetter\/src\/.*\.ts$/ },
	{ root: 'packages/sw', pattern: /^packages\/sw\/src\/.*\.ts$/ },
	...['frontend-shared', 'frontend-builder', 'i18n', 'misskey-js', 'misskey-bubble-game', 'misskey-reversi'].map((name) => ({
		root: `packages/${name}`,
		pattern: new RegExp(`^packages/${name}/.*\\.(js|jsx|ts|tsx)$`),
	})),
	...['changelog-checker', 'diagnostics-backend', 'diagnostics-frontend', 'diagnostics-shared'].map((name) => ({
		root: `packages-private/${name}`,
		pattern: new RegExp(`^packages-private/${name}/.*\\.(js|jsx|ts|tsx)$`),
	})),
];

class OperationalError extends Error {}

/**
 * @param {string | null} explicitRef
 * @returns {string}
 */
function resolveMergeBase(explicitRef) {
	if (explicitRef !== null) return gitMergeBase(explicitRef);

	try {
		return findClosestMergeBase(DEFAULT_INTEGRATION_REFS);
	} catch (error) {
		const detail = error instanceof Error ? ` — ${error.message}` : '';
		throw new OperationalError(`統合先の merge-base を解決できない。--base <ref> または MISSKEY_BASE_REF を指定すること${detail}`);
	}
}

/**
 * @param {string} base
 * @returns {string[]}
 */
function listChangedFiles(base) {
	return [...new Set([
		...gitPaths(['diff', '--name-only', '-z', `${base}...HEAD`]),
		...gitPaths(['diff', '--name-only', '-z', 'HEAD']),
		...gitPaths(['ls-files', '--others', '--exclude-standard', '-z']),
	])].sort();
}

/**
 * @param {string} file
 * @returns {boolean}
 */
function isRegularFile(file) {
	try {
		return statSync(file).isFile();
	} catch (error) {
		if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return false;
		throw new OperationalError(`${file}: ファイル種別を確認できない`);
	}
}

/**
 * @param {string} command
 * @param {string[]} args
 * @param {string} cwd
 * @returns {number}
 */
function runCommand(command, args, cwd) {
	const result = execaSync(command, args, {
		cwd,
		stdio: 'inherit',
		preferLocal: true,
		reject: false,
	});
	if (result.exitCode === undefined) {
		throw new OperationalError(`${command} を実行できない: ${result.shortMessage}`);
	}
	return result.exitCode;
}

/**
 * @param {number} status
 * @returns {0 | 1 | 2}
 */
function normalizeStatus(status) {
	if (status === 0) return 0;
	if (status === 1) return 1;
	return 2;
}

/**
 * @param {string[]} changedFiles
 * @param {string} repoRoot
 * @returns {{ status: 0 | 1 | 2, summary: 'PASS' | 'FAIL' | 'ERROR' | 'SKIPPED' }}
 */
function runChangedFileLint(changedFiles, repoRoot) {
	let ran = false;
	/** @type {0 | 1 | 2} */ let status = 0;

	for (const target of LINT_TARGETS) {
		try {
			const files = changedFiles
				.filter((file) => target.pattern.test(file) && isRegularFile(file))
				.map((file) => file.slice(target.root.length + 1));
			if (files.length === 0) continue;

			ran = true;
			console.log(`Lint: ${target.root} (${files.length} files)`);
			const current = normalizeStatus(runCommand('pnpm', ['exec', 'eslint', '--quiet', '--', ...files], join(repoRoot, target.root)));
			if (current > status) status = current;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			console.error(`Lint: 検査不能 — ${message}`);
			status = 2;
		}
	}

	if (!ran && status === 0) {
		console.log('Lint: SKIPPED (対象ファイルなし)');
		return { status: 0, summary: 'SKIPPED' };
	}
	return { status, summary: status === 0 ? 'PASS' : status === 1 ? 'FAIL' : 'ERROR' };
}

/**
 * @param {string} base
 * @param {string} repoRoot
 * @returns {0 | 1 | 2}
 */
function runSpdx(base, repoRoot) {
	try {
		let status = normalizeStatus(runCommand(process.execPath, ['scripts/check-spdx.mjs'], repoRoot));
		if (status !== 1) return status;

		console.log('SPDX: 違反を検出。ローカル変更の欠落だけを自動修正する。');
		const fixStatus = normalizeStatus(runCommand(process.execPath, ['scripts/check-spdx.mjs', '--fix', '--base', base], repoRoot));
		if (fixStatus === 2) return 2;

		status = normalizeStatus(runCommand(process.execPath, ['scripts/check-spdx.mjs'], repoRoot));
		return status;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(`SPDX: 検査不能 — ${message}`);
		return 2;
	}
}

/**
 * @param {string[]} changedFiles
 * @returns {0 | 1}
 */
function runLocaleSafety(changedFiles) {
	const badLocales = changedFiles.filter((file) => (
		file.startsWith('locales/') &&
		file.endsWith('.yml') &&
		file !== 'locales/ja-JP.yml'
	));
	if (badLocales.length === 0) {
		console.log('Locale safety: PASS');
		return 0;
	}
	for (const file of badLocales) console.error(`forbidden locale change: ${file}`);
	return 1;
}

/**
 * @param {string[]} changedFiles
 * @returns {0 | 1}
 */
function runSecretsSafety(changedFiles) {
	const badFiles = changedFiles.filter((file) => {
		if (/^\.env(?:\.|$)/.test(file) && !file.endsWith('.example')) return true;
		if (/^\.config\/[^/]+\.ya?ml$/.test(file) && !/example|playwright-devcontainer\.ya?ml/.test(file)) return true;
		if (/\.(?:pem|key|p12)$/i.test(file)) return true;
		return false;
	});
	if (badFiles.length === 0) {
		console.log('Secrets safety: PASS');
		return 0;
	}
	for (const file of badFiles) console.error(`forbidden secret/config file in diff: ${file}`);
	return 1;
}

/**
 * @param {string[]} changedFiles
 * @param {boolean} allowChangelog
 * @returns {0 | 1}
 */
function runChangelogGuard(changedFiles, allowChangelog) {
	if (allowChangelog || !changedFiles.includes('CHANGELOG.md')) {
		console.log('Changelog guard: PASS');
		return 0;
	}
	console.error('unexpected edit to CHANGELOG.md (re-run with --allow-changelog only if user explicitly requested)');
	return 1;
}

/**
 * @param {string} label
 * @param {string} scriptPath
 * @param {string} base
 * @param {string} repoRoot
 * @returns {0 | 1 | 2}
 */
function runPolicyScript(label, scriptPath, base, repoRoot) {
	try {
		return normalizeStatus(runCommand(process.execPath, [scriptPath, '--base', base], repoRoot));
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(`${label}: 検査不能 — ${message}`);
		return 2;
	}
}

/**
 * @param {string[]} args
 * @returns {{ baseRef: string | null, allowChangelog: boolean } | undefined}
 */
function parseArgs(args) {
	/** @type {string | null} */
	let baseRef = process.env.MISSKEY_BASE_REF || null;
	let explicitBase = false;
	let allowChangelog = false;

	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === '--allow-changelog') {
			allowChangelog = true;
			continue;
		}
		if (arg === '--base') {
			if (explicitBase || args[i + 1] === undefined || args[i + 1] === '' || args[i + 1].startsWith('--')) return undefined;
			baseRef = args[++i];
			explicitBase = true;
			continue;
		}
		return undefined;
	}
	return { baseRef, allowChangelog };
}

/**
 * @returns {number}
 */
function main() {
	const parsed = parseArgs(process.argv.slice(2));
	if (parsed === undefined) {
		console.error('usage: node scripts/check-shipping.mjs [--base <ref>] [--allow-changelog]');
		return 2;
	}

	try {
		const repoRoot = gitLines(['rev-parse', '--show-toplevel'])[0];
		if (repoRoot === undefined) throw new OperationalError('git リポジトリの外で実行された');
		process.chdir(repoRoot);

		const base = resolveMergeBase(parsed.baseRef);
		const changedFiles = listChangedFiles(base);
		const lint = runChangedFileLint(changedFiles, repoRoot);
		const spdxStatus = runSpdx(base, repoRoot);
		const localeStatus = runLocaleSafety(changedFiles);
		const secretsStatus = runSecretsSafety(changedFiles);
		const changelogStatus = runChangelogGuard(changedFiles, parsed.allowChangelog);
		const endpointsStatus = runPolicyScript('Endpoints', 'scripts/check-endpoints.mjs', base, repoRoot);
		const migrationsStatus = runPolicyScript('Migrations policy', 'scripts/check-migrations-policy.mjs', base, repoRoot);
		const frontendStatus = runPolicyScript('Frontend conventions', 'scripts/check-frontend-conventions.mjs', base, repoRoot);

		const format = (/** @type {0 | 1 | 2} */ s) => (s === 0 ? 'PASS' : s === 1 ? 'FAIL' : 'ERROR');

		console.log('');
		console.log('Shipping checks:');
		console.log(`Lint:                 ${lint.summary}`);
		console.log(`SPDX:                 ${format(spdxStatus)}`);
		console.log(`Locale safety:        ${localeStatus === 0 ? 'PASS' : 'FAIL'}`);
		console.log(`Secrets safety:       ${secretsStatus === 0 ? 'PASS' : 'FAIL'}`);
		console.log(`Changelog guard:      ${changelogStatus === 0 ? 'PASS' : 'FAIL'}`);
		console.log(`Endpoints:            ${format(endpointsStatus)}`);
		console.log(`Migrations policy:    ${format(migrationsStatus)}`);
		console.log(`Frontend conventions: ${format(frontendStatus)}`);

		if (lint.status === 2 || spdxStatus === 2 || endpointsStatus === 2 || migrationsStatus === 2 || frontendStatus === 2) return 2;
		if (lint.status === 1 || spdxStatus === 1 || localeStatus === 1 || secretsStatus === 1 || changelogStatus === 1 || endpointsStatus === 1 || migrationsStatus === 1 || frontendStatus === 1) return 1;
		return 0;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(`Shipping checks: 検査不能 — ${message}`);
		return 2;
	}
}

process.exitCode = main();
