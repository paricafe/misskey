/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

function walkTsFiles(dir) {
	const results = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = resolve(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === 'node_modules' || entry.name === 'built' || entry.name === 'dist' || entry.name === 'resources') continue;
			results.push(...walkTsFiles(full));
		} else if (entry.isFile() && entry.name.endsWith('.ts')) {
			results.push(full);
		}
	}
	return results;
}

function countMatches(text, regex) {
	const matches = text.match(regex);
	return matches ? matches.length : 0;
}

function classify(fileRel) {
	if (fileRel.startsWith('packages/mastodon-compat/test/')) return 'mastodon-compat';
	if (fileRel.startsWith('packages/backend/test/e2e/')) return 'e2e';
	if (fileRel.startsWith('packages/backend/src/')) return 'src-colocated';
	return 'unit';
}

function isTestFile(fileRel) {
	if (fileRel.startsWith('packages/backend/src/')) return fileRel.endsWith('.test.ts');
	if (fileRel.startsWith('packages/mastodon-compat/test/')) return fileRel.endsWith('.test.ts');
	if (fileRel.startsWith('packages/backend/test/unit/') || fileRel.startsWith('packages/backend/test/e2e/')) return true;
	return false;
}

export function auditBackendTests() {
	const roots = [
		resolve(REPO_ROOT, 'packages/backend/test/unit'),
		resolve(REPO_ROOT, 'packages/backend/test/e2e'),
		resolve(REPO_ROOT, 'packages/backend/src'),
		resolve(REPO_ROOT, 'packages/mastodon-compat/test'),
	];

	const files = [];
	for (const root of roots) {
		for (const full of walkTsFiles(root)) {
			const rel = relative(REPO_ROOT, full).replaceAll('\\', '/');
			if (!isTestFile(rel)) continue;
			const src = readFileSync(full, 'utf8');
			const suite = classify(rel);

			const testCount = countMatches(src, /\b(?:test|it)(?:\.each\([^)]*\))?\s*\(/g);
			const behaviorSignals = {
				httpApi: countMatches(src, /\b(?:api|relativeFetch|fetch|app\.inject|request)\s*\(/g),
				websocket: countMatches(src, /\b(?:WebSocket|connectStream|waitFire)\b/g),
				realDb: countMatches(src, /\b(?:DataSource|initTestDb|createPostgresStore|QueryRunner)\b/g),
				statusAndErrorAssertions: countMatches(src, /\b(?:error\.code|statusCode|res\.status|\.status\b)/g),
			};
			const implementationSignals = {
				viMock: countMatches(src, /\bvi\.mock\s*\(/g),
				viSpyOn: countMatches(src, /\bvi\.spyOn\s*\(/g),
				callOrderOrInvocationAssertions: countMatches(src, /\b(?:toHaveBeenCalled|mock\.calls|mockImplementation|mockResolvedValue)\b/g),
			};

			const behaviorScore =
				behaviorSignals.httpApi +
				behaviorSignals.websocket +
				behaviorSignals.realDb +
				behaviorSignals.statusAndErrorAssertions;
			const implScore =
				implementationSignals.viMock * 2 +
				implementationSignals.viSpyOn +
				implementationSignals.callOrderOrInvocationAssertions;

			let classification = 'behavior-heavy';
			if (implScore > 0 && behaviorScore === 0) {
				classification = 'mock-heavy';
			} else if (implScore > behaviorScore) {
				classification = 'mock-heavy';
			} else if (implScore > 0) {
				classification = 'mixed';
			}

			files.push({
				file: rel,
				suite,
				testCount,
				classification,
				behaviorScore,
				implScore,
				behaviorSignals,
				implementationSignals,
			});
		}
	}

	files.sort((a, b) => a.file.localeCompare(b.file));

	const bySuite = {};
	for (const item of files) {
		bySuite[item.suite] ??= {
			files: 0,
			tests: 0,
			behaviorHeavy: 0,
			mixed: 0,
			mockHeavy: 0,
		};
		const bucket = bySuite[item.suite];
		bucket.files += 1;
		bucket.tests += item.testCount;
		if (item.classification === 'behavior-heavy') bucket.behaviorHeavy += 1;
		else if (item.classification === 'mixed') bucket.mixed += 1;
		else bucket.mockHeavy += 1;
	}

	return {
		schemaVersion: 1,
		totalFiles: files.length,
		totalTests: files.reduce((acc, f) => acc + f.testCount, 0),
		bySuite,
		files,
	};
}

function main() {
	let jsonOut = null;
	const args = process.argv.slice(2);
	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--json' && args[i + 1]) {
			jsonOut = args[++i];
		} else {
			console.error(`Unknown argument: ${args[i]}`);
			process.exit(2);
		}
	}

	const report = auditBackendTests();
	if (jsonOut) {
		const absOut = resolve(REPO_ROOT, jsonOut);
		mkdirSync(dirname(absOut), { recursive: true });
		writeFileSync(absOut, JSON.stringify(report, null, 2) + '\n', 'utf8');
	}
	console.log(`Audited ${report.totalFiles} test files (${report.totalTests} test declarations): ${JSON.stringify(report.bySuite)}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
	main();
}
