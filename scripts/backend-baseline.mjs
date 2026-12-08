/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { build as esbuild } from 'esbuild';
import { auditBackendTests } from './lib/audit-backend-tests.mjs';
import {
	REPO_ROOT,
	buildCompatibleEnv,
	resolveCompatibleNodeBinDir,
	scrubPaths,
	startIsolatedServices,
} from './lib/isolated-services.mjs';

const BACKEND_DIR = resolve(REPO_ROOT, 'packages', 'backend');
const COMPAT_DIR = resolve(REPO_ROOT, 'packages', 'mastodon-compat');

function runCmd(cmd, args, options = {}) {
	const started = Date.now();
	const cwd = options.cwd ?? REPO_ROOT;
	const env = options.env ?? buildCompatibleEnv();
	try {
		const stdout = execFileSync(cmd, args, {
			cwd,
			env,
			encoding: 'utf8',
			maxBuffer: 64 * 1024 * 1024,
			stdio: ['ignore', 'pipe', 'pipe'],
		});
		return {
			exitCode: 0,
			durationMs: Date.now() - started,
			stdout: scrubPaths(stdout, options.extraDirs ?? []),
			stderr: '',
		};
	} catch (error) {
		return {
			exitCode: error.status ?? 1,
			durationMs: Date.now() - started,
			stdout: scrubPaths(error.stdout ?? '', options.extraDirs ?? []),
			stderr: scrubPaths(error.stderr ?? '', options.extraDirs ?? []),
		};
	}
}

function writeJson(relPath, data, extraDirs = []) {
	const abs = resolve(REPO_ROOT, relPath);
	mkdirSync(dirname(abs), { recursive: true });
	writeFileSync(abs, JSON.stringify(scrubPaths(data, extraDirs), null, 2) + '\n', 'utf8');
}

function listAllUnitFilesExcludingSearch() {
	const results = [];
	function walk(dir) {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = resolve(dir, entry.name);
			if (entry.isDirectory()) {
				if (entry.name === 'node_modules' || entry.name === 'built' || entry.name === 'built-test') continue;
				walk(full);
			} else if (entry.isFile() && entry.name.endsWith('.ts')) {
				const rel = relative(BACKEND_DIR, full).replaceAll('\\', '/');
				if (rel === 'test/unit/SearchService.ts') continue;
				if (rel.startsWith('test/unit/') || (rel.startsWith('src/') && rel.endsWith('.test.ts'))) {
					results.push(rel);
				}
			}
		}
	}
	walk(resolve(BACKEND_DIR, 'test', 'unit'));
	walk(resolve(BACKEND_DIR, 'src'));
	return results.sort();
}

function normalizeVitestJson(rawReport) {
	const testResults = (rawReport.testResults ?? []).map(suite => {
		const relName = suite.name?.startsWith(REPO_ROOT)
			? relative(REPO_ROOT, suite.name).replaceAll('\\', '/')
			: scrubPaths(suite.name ?? '');
		const assertions = (suite.assertionResults ?? []).map(a => ({
			fullName: scrubPaths(a.fullName ?? a.title ?? ''),
			status: a.status,
			durationMs: a.duration ?? null,
			failureMessages: (a.failureMessages ?? []).map(m => scrubPaths(m)),
		}));
		return {
			file: relName,
			status: suite.status,
			durationMs: typeof suite.startTime === 'number' && typeof suite.endTime === 'number'
				? Math.max(0, suite.endTime - suite.startTime)
				: null,
			numPassed: assertions.filter(a => a.status === 'passed').length,
			numFailed: assertions.filter(a => a.status === 'failed').length,
			numSkipped: assertions.filter(a => a.status === 'pending' || a.status === 'skipped' || a.status === 'todo').length,
			failures: assertions.filter(a => a.status === 'failed'),
		};
	});
	testResults.sort((a, b) => a.file.localeCompare(b.file));
	return {
		numTotalTestSuites: rawReport.numTotalTestSuites ?? testResults.length,
		numPassedTestSuites: rawReport.numPassedTestSuites ?? testResults.filter(s => s.status === 'passed').length,
		numFailedTestSuites: rawReport.numFailedTestSuites ?? testResults.filter(s => s.status === 'failed').length,
		numTotalTests: rawReport.numTotalTests ?? 0,
		numPassedTests: rawReport.numPassedTests ?? 0,
		numFailedTests: rawReport.numFailedTests ?? 0,
		numPendingTests: rawReport.numPendingTests ?? 0,
		success: Boolean(rawReport.success),
		suites: testResults,
	};
}

function mergeVitestNormalized(parts) {
	const suites = parts.flatMap(p => p.suites).sort((a, b) => a.file.localeCompare(b.file));
	return {
		numTotalTestSuites: parts.reduce((acc, p) => acc + p.numTotalTestSuites, 0),
		numPassedTestSuites: parts.reduce((acc, p) => acc + p.numPassedTestSuites, 0),
		numFailedTestSuites: parts.reduce((acc, p) => acc + p.numFailedTestSuites, 0),
		numTotalTests: parts.reduce((acc, p) => acc + p.numTotalTests, 0),
		numPassedTests: parts.reduce((acc, p) => acc + p.numPassedTests, 0),
		numFailedTests: parts.reduce((acc, p) => acc + p.numFailedTests, 0),
		numPendingTests: parts.reduce((acc, p) => acc + p.numPendingTests, 0),
		success: parts.every(p => p.success),
		suites,
	};
}

function parseNodeTestTapSummary(stdout) {
	const passMatch = stdout.match(/^(?:ℹ|#)\s+pass\s+(\d+)/m);
	const failMatch = stdout.match(/^(?:ℹ|#)\s+fail\s+(\d+)/m);
	const skipMatch = stdout.match(/^(?:ℹ|#)\s+skipped\s+(\d+)/m);
	const suitesMatch = stdout.match(/^(?:ℹ|#)\s+suites\s+(\d+)/m);
	const testsMatch = stdout.match(/^(?:ℹ|#)\s+tests\s+(\d+)/m);
	return {
		tests: testsMatch ? Number(testsMatch[1]) : null,
		suites: suitesMatch ? Number(suitesMatch[1]) : null,
		pass: passMatch ? Number(passMatch[1]) : null,
		fail: failMatch ? Number(failMatch[1]) : null,
		skipped: skipMatch ? Number(skipMatch[1]) : null,
	};
}

async function runStaticGates(outDir) {
	console.log('[baseline] Running static gates...');
	const tscSrc = runCmd('pnpm', ['--filter', 'backend', 'exec', 'tsc', '--noEmit']);
	const tscTest = runCmd('pnpm', ['--filter', 'backend', 'exec', 'tsc', '-p', 'test', '--noEmit']);
	const tscFed = runCmd('pnpm', ['--filter', 'backend', 'exec', 'tsc', '-p', 'test-federation', '--noEmit']);
	const backendEslint = runCmd('pnpm', ['--filter', 'backend', 'eslint']);
	const contractEslint = runCmd('pnpm', ['--filter', 'backend', 'exec', 'eslint', '--quiet', '--', 'test/e2e/baseline-contract.ts']);
	const compatTsc = runCmd('pnpm', ['--filter', '@pari/mastodon-compat', 'typecheck']);
	const compatLint = runCmd('pnpm', ['--filter', '@pari/mastodon-compat', 'lint']);
	const spdx = runCmd('node', ['scripts/check-spdx.mjs']);

	const parseTscErrors = text => text.split('\n').filter(line => /error TS\d+:/.test(line));
	const srcErrors = parseTscErrors(`${tscSrc.stdout}\n${tscSrc.stderr}`);
	const testErrors = parseTscErrors(`${tscTest.stdout}\n${tscTest.stderr}`);
	const newTestHasError = testErrors.some(line => line.includes('baseline-contract.ts'));

	const result = {
		schemaVersion: 1,
		checks: {
			backendTscSrc: {
				status: tscSrc.exitCode === 0 ? 'PASS' : 'BASELINE',
				exitCode: tscSrc.exitCode,
				durationMs: tscSrc.durationMs,
				errors: srcErrors,
			},
			backendTscTest: {
				status: tscTest.exitCode === 0 ? 'PASS' : (newTestHasError ? 'FAIL' : 'BASELINE'),
				exitCode: tscTest.exitCode,
				durationMs: tscTest.durationMs,
				newFileErrors: testErrors.filter(l => l.includes('baseline-contract.ts')),
				baselineErrors: testErrors.filter(l => !l.includes('baseline-contract.ts')),
			},
			backendTscFederation: {
				status: tscFed.exitCode === 0 ? 'PASS' : 'FAIL',
				exitCode: tscFed.exitCode,
				durationMs: tscFed.durationMs,
			},
			backendEslint: {
				status: backendEslint.exitCode === 0 ? 'PASS' : 'FAIL',
				exitCode: backendEslint.exitCode,
				durationMs: backendEslint.durationMs,
			},
			baselineContractEslint: {
				status: contractEslint.exitCode === 0 ? 'PASS' : 'FAIL',
				exitCode: contractEslint.exitCode,
				durationMs: contractEslint.durationMs,
			},
			compatTypecheck: {
				status: compatTsc.exitCode === 0 ? 'PASS' : 'FAIL',
				exitCode: compatTsc.exitCode,
				durationMs: compatTsc.durationMs,
			},
			compatLint: {
				status: compatLint.exitCode === 0 ? 'PASS' : 'FAIL',
				exitCode: compatLint.exitCode,
				durationMs: compatLint.durationMs,
			},
			spdx: {
				status: spdx.exitCode === 0 ? 'PASS' : 'FAIL',
				exitCode: spdx.exitCode,
				summary: spdx.stdout.trim(),
			},
		},
	};
	writeJson(join(outDir, 'static-gates.json'), result);
	return result;
}

async function runMigrationsAndCompat(outDir) {
	console.log('[baseline] Running isolated migrations and @pari/mastodon-compat...');
	const svc = await startIsolatedServices({ prefix: 'baseline-mig-', urlMode: 'e2e' });
	try {
		const migrateRun = runCmd('pnpm', ['--filter', 'backend', 'migrate'], { env: svc.env, extraDirs: [svc.runDir] });
		const checkMig = runCmd('pnpm', ['--filter', 'backend', 'check-migrations'], { env: svc.env, extraDirs: [svc.runDir] });

		const appliedCountRaw = execFileSync(svc.psqlBin, [
			'-h', '127.0.0.1',
			'-p', String(svc.ports.pgPort),
			'-U', 'postgres',
			'-d', 'test-misskey',
			'-tAc', 'SELECT COUNT(*) FROM migrations;',
		], { encoding: 'utf8', env: svc.env }).trim();

		const migrationsResult = {
			schemaVersion: 1,
			pgroongaAvailable: svc.pgroongaAvailable,
			appliedMigrationCount: Number(appliedCountRaw),
			migrateStatus: migrateRun.exitCode === 0 ? 'PASS' : 'FAIL',
			migrateDurationMs: migrateRun.durationMs,
			checkMigrationsStatus: checkMig.exitCode === 0 ? 'PASS' : 'FAIL',
			checkMigrationsOutput: checkMig.stdout.trim(),
		};
		writeJson(join(outDir, 'migrations-results.json'), migrationsResult, [svc.runDir]);

		const compatMem = runCmd('pnpm', ['--filter', '@pari/mastodon-compat', 'test']);
		const compatPg = runCmd('pnpm', ['--filter', '@pari/mastodon-compat', 'test'], {
			env: buildCompatibleEnv({ MASTODON_TEST_DATABASE_URL: svc.databaseUrl }),
			extraDirs: [svc.runDir],
		});

		const compatResult = {
			schemaVersion: 1,
			memoryMode: {
				status: compatMem.exitCode === 0 ? 'PASS' : 'FAIL',
				durationMs: compatMem.durationMs,
				summary: parseNodeTestTapSummary(compatMem.stdout),
			},
			postgresMode: {
				status: compatPg.exitCode === 0 ? 'PASS' : 'FAIL',
				durationMs: compatPg.durationMs,
				summary: parseNodeTestTapSummary(compatPg.stdout),
			},
		};
		writeJson(join(outDir, 'mastodon-compat-results.json'), compatResult, [svc.runDir]);
		return { migrationsResult, compatResult };
	} finally {
		await svc.stop();
	}
}

async function runUnitBaseline(outDir) {
	console.log('[baseline] Running backend unit tests (excluding Meilisearch)...');
	const svc = await startIsolatedServices({ prefix: 'baseline-unit-', urlMode: 'e2e' });
	const tmpReportDir = mkdtempSync(join(os.tmpdir(), 'baseline-unit-json-'));
	try {
		const buildUnit = runCmd('pnpm', ['--filter', 'backend', 'build:unit'], { env: svc.env });
		if (buildUnit.exitCode !== 0) {
			throw new Error(`backend build:unit failed: ${buildUnit.stderr || buildUnit.stdout}`);
		}

		const nonSearchFiles = listAllUnitFilesExcludingSearch();
		const mainJsonFile = join(tmpReportDir, 'unit-main.json');
		const searchJsonFile = join(tmpReportDir, 'unit-search.json');

		const mainRun = runCmd('pnpm', [
			'--filter', 'backend', 'exec', 'vitest', 'run',
			'--config', 'vitest.config.unit.ts',
			'--reporter=json',
			`--outputFile=${mainJsonFile}`,
			...nonSearchFiles,
		], { env: { ...svc.env, NODE_ENV: 'test' }, extraDirs: [svc.runDir, tmpReportDir] });

		const searchPattern = svc.pgroongaAvailable ? 'sqlLike|sqlPgroonga' : 'sqlLike';
		const searchEnv = {
			...svc.env,
			NODE_ENV: 'test',
			...(svc.pgroongaAvailable ? { MISSKEY_TEST_PGROONGA: '1' } : {}),
		};
		const searchRun = runCmd('pnpm', [
			'--filter', 'backend', 'exec', 'vitest', 'run',
			'--config', 'vitest.config.unit.ts',
			'-t', searchPattern,
			'--reporter=json',
			`--outputFile=${searchJsonFile}`,
			'test/unit/SearchService.ts',
		], { env: searchEnv, extraDirs: [svc.runDir, tmpReportDir] });

		const mainParsed = normalizeVitestJson(JSON.parse(readFileSync(mainJsonFile, 'utf8')));
		const searchParsed = normalizeVitestJson(JSON.parse(readFileSync(searchJsonFile, 'utf8')));
		const merged = mergeVitestNormalized([mainParsed, searchParsed]);

		const report = {
			schemaVersion: 1,
			meilisearch: 'EXCLUDED',
			sqlPgroonga: svc.pgroongaAvailable ? 'VERIFIED' : 'SKIPPED',
			mainExitCode: mainRun.exitCode,
			searchExitCode: searchRun.exitCode,
			...merged,
		};
		writeJson(join(outDir, 'unit-results.json'), report, [svc.runDir, tmpReportDir]);
		return report;
	} finally {
		rmSync(tmpReportDir, { recursive: true, force: true });
		await svc.stop();
	}
}

async function runContractBaseline() {
	console.log('[baseline] Running isolated behavior-contract E2E suite...');
	const svc = await startIsolatedServices({ prefix: 'baseline-contract-', urlMode: 'e2e' });
	try {
		if (!existsSync(resolve(BACKEND_DIR, 'built-test', 'entry.js'))) {
			const buildE2e = runCmd('pnpm', ['--filter', 'backend', 'build:e2e'], { env: svc.env });
			if (buildE2e.exitCode !== 0) {
				throw new Error(`backend build:e2e failed: ${buildE2e.stderr || buildE2e.stdout}`);
			}
		}

		const run = runCmd('pnpm', [
			'--filter', 'backend', 'exec', 'vitest', 'run',
			'--config', 'vitest.config.e2e.ts',
			'baseline-contract.ts',
		], { env: { ...svc.env, NODE_ENV: 'test' }, extraDirs: [svc.runDir] });

		if (run.stdout.trim()) console.log(run.stdout.trim());
		if (run.stderr.trim()) console.error(run.stderr.trim());
		if (run.exitCode !== 0) {
			throw new Error(`baseline-contract.ts failed with exit code ${run.exitCode}`);
		}
	} finally {
		await svc.stop();
	}
}

async function runE2eBaseline(outDir) {
	console.log('[baseline] Running full backend E2E suite...');
	const svc = await startIsolatedServices({ prefix: 'baseline-e2e-', urlMode: 'e2e' });
	const tmpReportDir = mkdtempSync(join(os.tmpdir(), 'baseline-e2e-json-'));
	try {
		const buildE2e = runCmd('pnpm', ['--filter', 'backend', 'build:e2e'], { env: svc.env });
		if (buildE2e.exitCode !== 0) {
			throw new Error(`backend build:e2e failed: ${buildE2e.stderr || buildE2e.stdout}`);
		}

		const e2eJsonFile = join(tmpReportDir, 'e2e.json');
		const e2eRun = runCmd('pnpm', [
			'--filter', 'backend', 'exec', 'vitest', 'run',
			'--config', 'vitest.config.e2e.ts',
			'--reporter=json',
			`--outputFile=${e2eJsonFile}`,
		], { env: { ...svc.env, NODE_ENV: 'test' }, extraDirs: [svc.runDir, tmpReportDir] });

		const normalized = normalizeVitestJson(JSON.parse(readFileSync(e2eJsonFile, 'utf8')));
		const report = {
			schemaVersion: 1,
			meilisearch: 'EXCLUDED',
			exitCode: e2eRun.exitCode,
			durationMs: e2eRun.durationMs,
			...normalized,
		};
		writeJson(join(outDir, 'e2e-results.json'), report, [svc.runDir, tmpReportDir]);
		return report;
	} finally {
		rmSync(tmpReportDir, { recursive: true, force: true });
		await svc.stop();
	}
}

async function runOpenApiManifest(outDir) {
	console.log('[baseline] Generating OpenAPI contract manifest...');
	const svc = await startIsolatedServices({ prefix: 'baseline-openapi-', urlMode: 'e2e' });
	try {
		const gen = runCmd('node', ['./scripts/generate_api_json.js', '--no-build'], {
			cwd: BACKEND_DIR,
			env: svc.env,
			extraDirs: [svc.runDir],
		});
		if (gen.exitCode !== 0) {
			throw new Error(`generate_api_json failed: ${gen.stderr || gen.stdout}`);
		}
		const apiJsonPath = resolve(BACKEND_DIR, 'built', 'api.json');
		const rawSpec = JSON.parse(readFileSync(apiJsonPath, 'utf8'));
		const paths = rawSpec.paths ?? {};
		const endpoints = [];
		const tagCounts = {};

		for (const route of Object.keys(paths).sort()) {
			const item = paths[route] ?? {};
			for (const method of Object.keys(item).sort()) {
				const op = item[method] ?? {};
				const tags = Array.isArray(op.tags) ? [...op.tags].sort() : [];
				for (const t of tags) {
					tagCounts[t] = (tagCounts[t] ?? 0) + 1;
				}
				endpoints.push({
					path: route,
					method: method.toUpperCase(),
					tags,
					requiresAuth: Array.isArray(op.security) && op.security.length > 0,
				});
			}
		}

		const canonicalBuffer = Buffer.from(JSON.stringify(rawSpec));
		const sha256 = createHash('sha256').update(canonicalBuffer).digest('hex');

		const manifest = {
			schemaVersion: 1,
			openapi: rawSpec.openapi ?? null,
			infoVersion: rawSpec.info?.version ?? null,
			apiJsonSha256: sha256,
			endpointCount: Object.keys(paths).length,
			operationCount: endpoints.length,
			componentSchemaCount: Object.keys(rawSpec.components?.schemas ?? {}).length,
			tagCounts: Object.fromEntries(Object.entries(tagCounts).sort(([a], [b]) => a.localeCompare(b))),
			endpoints,
		};
		writeJson(join(outDir, 'openapi-manifest.json'), manifest);
		return manifest;
	} finally {
		await svc.stop();
	}
}

async function runBenchmarks(outDir) {
	console.log('[baseline] Running streaming and timeline microbenchmarks...');
	const svc = await startIsolatedServices({ prefix: 'baseline-bench-', urlMode: 'e2e' });
	const builtRoot = resolve(BACKEND_DIR, 'built');
	mkdirSync(builtRoot, { recursive: true });
	const tmpDir = mkdtempSync(join(builtRoot, '.bench-tmp-'));
	const benchBundle = join(tmpDir, 'benchmark.mjs');

	try {
		await esbuild({
			entryPoints: [resolve(BACKEND_DIR, 'test', 'performance', 'benchmark.ts')],
			outfile: benchBundle,
			bundle: true,
			platform: 'node',
			format: 'esm',
			target: 'node24',
			tsconfig: resolve(BACKEND_DIR, 'tsconfig.json'),
			alias: {
				'@': resolve(BACKEND_DIR, 'src'),
			},
			packages: 'external',
			nodePaths: [
				resolve(BACKEND_DIR, 'node_modules'),
				resolve(REPO_ROOT, 'node_modules'),
			],
		});

		const nodeBin = join(resolveCompatibleNodeBinDir(REPO_ROOT), 'node');
		const commit = runCmd('git', ['rev-parse', '--short', 'HEAD']).stdout.trim();

		const runOne = (scenario, size, iterations) => {
			const opts = JSON.stringify({
				scenario,
				samples: '3',
				size: String(size),
				iterations: String(iterations),
				role: 'combined',
				'source-ref': commit,
			});
			const res = runCmd(nodeBin, ['--expose-gc', benchBundle, opts], {
				cwd: BACKEND_DIR,
				env: { ...svc.env, NODE_ENV: 'test' },
				extraDirs: [svc.runDir, tmpDir],
			});
			if (res.exitCode !== 0) {
				throw new Error(`Benchmark ${scenario} failed: ${res.stderr || res.stdout}`);
			}
			return JSON.parse(res.stdout);
		};

		const streaming = runOne('streaming', 100, 200);
		const timeline = runOne('timeline', 1000, 50);

		writeJson(join(outDir, 'bench-streaming.json'), streaming, [svc.runDir, tmpDir]);
		writeJson(join(outDir, 'bench-timeline.json'), timeline, [svc.runDir, tmpDir]);
		return { streaming, timeline };
	} finally {
		rmSync(tmpDir, { recursive: true, force: true });
		await svc.stop();
	}
}

function parseArgs(argv) {
	let mode = 'all';
	let outDir = 'baseline/pari.8';
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === '--mode' && argv[i + 1]) mode = argv[++i];
		else if (argv[i] === '--out' && argv[i + 1]) outDir = argv[++i];
		else {
			console.error(`Unknown argument: ${argv[i]}`);
			process.exit(2);
		}
	}
	return { mode, outDir };
}

async function main() {
	const { mode, outDir } = parseArgs(process.argv.slice(2));
	const allModes = new Set(['all', 'static', 'migrations', 'compat', 'unit', 'e2e', 'contract', 'openapi', 'bench', 'audit', 'tla', 'summary']);
	if (!allModes.has(mode)) {
		console.error(`Unsupported --mode "${mode}"`);
		process.exit(2);
	}

	const selected = mode === 'all'
		? new Set(['static', 'migrations', 'compat', 'unit', 'e2e', 'openapi', 'bench', 'audit', 'tla'])
		: new Set([mode]);

	let staticRes = null;
	let migRes = null;
	let compatRes = null;
	let unitRes = null;
	let e2eRes = null;
	let openApiRes = null;
	let benchRes = null;
	let auditRes = null;
	let tlaRes = null;
	let replayRes = null;

	if (selected.has('static')) {
		staticRes = await runStaticGates(outDir);
	}
	if (selected.has('migrations') || selected.has('compat')) {
		const res = await runMigrationsAndCompat(outDir);
		migRes = res.migrationsResult;
		compatRes = res.compatResult;
	}
	if (selected.has('unit')) {
		unitRes = await runUnitBaseline(outDir);
	}
	if (selected.has('e2e')) {
		e2eRes = await runE2eBaseline(outDir);
	}
	if (selected.has('contract')) {
		await runContractBaseline();
	}
	if (selected.has('openapi')) {
		openApiRes = await runOpenApiManifest(outDir);
	}
	if (selected.has('bench')) {
		benchRes = await runBenchmarks(outDir);
	}
	if (selected.has('audit')) {
		console.log('[baseline] Running backend test behavior-vs-mock audit...');
		auditRes = auditBackendTests();
		writeJson(join(outDir, 'test-audit.json'), auditRes);
	}
	if (selected.has('tla')) {
		console.log('[baseline] Running TLA+ TLC and real-code replay...');
		runCmd('node', ['.claude/skills/verify-backend-invariants-tla/scripts/run-tla.mjs', '--json', join(outDir, 'tla-results.json')]);
		runCmd('node', ['.claude/skills/verify-backend-invariants-tla/scripts/replay-invariants.mjs', '--json', join(outDir, 'tla-replay.json')]);
		tlaRes = JSON.parse(readFileSync(resolve(REPO_ROOT, outDir, 'tla-results.json'), 'utf8'));
		replayRes = JSON.parse(readFileSync(resolve(REPO_ROOT, outDir, 'tla-replay.json'), 'utf8'));
	}

	if (mode === 'all' || mode === 'summary') {
		const loadJsonIfMissing = (existing, filename) => {
			if (existing != null) return existing;
			const p = resolve(REPO_ROOT, outDir, filename);
			return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
		};

		staticRes = loadJsonIfMissing(staticRes, 'static-gates.json');
		migRes = loadJsonIfMissing(migRes, 'migrations-results.json');
		compatRes = loadJsonIfMissing(compatRes, 'mastodon-compat-results.json');
		unitRes = loadJsonIfMissing(unitRes, 'unit-results.json');
		e2eRes = loadJsonIfMissing(e2eRes, 'e2e-results.json');
		openApiRes = loadJsonIfMissing(openApiRes, 'openapi-manifest.json');
		const streamingRes = loadJsonIfMissing(benchRes?.streaming ?? null, 'bench-streaming.json');
		const timelineRes = loadJsonIfMissing(benchRes?.timeline ?? null, 'bench-timeline.json');
		auditRes = loadJsonIfMissing(auditRes, 'test-audit.json');
		tlaRes = loadJsonIfMissing(tlaRes, 'tla-results.json');
		replayRes = loadJsonIfMissing(replayRes, 'tla-replay.json');
		const verifyProof = loadJsonIfMissing(null, 'verify-skill-proof.json');
		const leverRes = loadJsonIfMissing(null, 'lever-proof.json');

		const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'));
		const pariCommit = runCmd('git', ['rev-parse', 'pari']).stdout.trim();
		const branch = runCmd('git', ['branch', '--show-current']).stdout.trim();
		const nodeVer = runCmd(join(resolveCompatibleNodeBinDir(REPO_ROOT), 'node'), ['-v']).stdout.trim();

		const meta = {
			schemaVersion: 1,
			branch,
			baseBranch: 'pari',
			baseCommit: pariCommit,
			testedRevision: pariCommit,
			version: pkg.version,
			nodeVersion: nodeVer,
			meilisearch: 'EXCLUDED',
			dockerFederation: 'SKIPPED (non-Docker isolated host)',
		};
		writeJson(join(outDir, 'meta.json'), meta);

		const unitSuites = unitRes?.suites ?? [];
		const unitFailedFiles = unitSuites.filter(s => s.status !== 'passed').map(s => s.file).sort();
		const e2eSuites = e2eRes?.suites ?? [];
		const e2eFailedFiles = e2eSuites.filter(s => s.status !== 'passed').map(s => s.file).sort();
		const baselineContractSuite = e2eSuites.find(s => s.file === 'packages/backend/test/e2e/baseline-contract.ts');
		const baselineContractStatus = baselineContractSuite && baselineContractSuite.status === 'passed' && baselineContractSuite.numFailed === 0
			? 'PASS'
			: 'FAIL';

		const summary = {
			schemaVersion: 1,
			version: pkg.version,
			baseBranch: 'pari',
			gates: {
				static: {
					backendEslint: staticRes?.checks.backendEslint.status,
					compatLint: staticRes?.checks.compatLint.status,
					compatTypecheck: staticRes?.checks.compatTypecheck.status,
					spdx: staticRes?.checks.spdx.status,
					backendTscSrc: staticRes?.checks.backendTscSrc.status,
					backendTscTest: staticRes?.checks.backendTscTest.status,
				},
				migrations: {
					status: migRes?.migrateStatus === 'PASS' && migRes?.checkMigrationsStatus === 'PASS' ? 'PASS' : 'FAIL',
					appliedMigrationCount: migRes?.appliedMigrationCount,
					pgroongaAvailable: migRes?.pgroongaAvailable,
				},
				mastodonCompat: {
					memoryMode: compatRes?.memoryMode.status,
					postgresMode: compatRes?.postgresMode.status,
				},
				unit: {
					status: unitRes?.success ? 'PASS' : 'FAIL',
					exitCode: unitRes?.mainExitCode ?? null,
					searchExitCode: unitRes?.searchExitCode ?? null,
					totalFiles: unitSuites.length,
					passedFiles: unitSuites.length - unitFailedFiles.length,
					failedFiles: unitFailedFiles.length,
					failedFileList: unitFailedFiles,
					passedTests: unitRes?.numPassedTests,
					failedTests: unitRes?.numFailedTests,
					pendingTests: unitRes?.numPendingTests,
					meilisearch: unitRes?.meilisearch,
					sqlPgroonga: unitRes?.sqlPgroonga,
				},
				e2e: {
					status: e2eRes?.success ? 'PASS' : 'FAIL',
					exitCode: e2eRes?.exitCode ?? null,
					totalFiles: e2eSuites.length,
					passedFiles: e2eSuites.length - e2eFailedFiles.length,
					failedFiles: e2eFailedFiles.length,
					failedFileList: e2eFailedFiles,
					describeBlocks: e2eRes?.numTotalTestSuites ?? 0,
					passedTests: e2eRes?.numPassedTests,
					failedTests: e2eRes?.numFailedTests,
					pendingTests: e2eRes?.numPendingTests,
					baselineContractStatus,
				},
				openapi: {
					endpointCount: openApiRes?.endpointCount,
					operationCount: openApiRes?.operationCount,
					componentSchemaCount: openApiRes?.componentSchemaCount,
					apiJsonSha256: openApiRes?.apiJsonSha256,
				},
				benchmarks: {
					streamingChannel0MedianMs: streamingRes?.results?.['benchmark:0']?.medianMs ?? null,
					streamingUnsubscribedMedianMs: streamingRes?.results?.unsubscribed?.medianMs ?? null,
					streamingBroadcastMedianMs: streamingRes?.results?.broadcast?.medianMs ?? null,
					timelineMedianMs: timelineRes?.results?.medianMs ?? null,
				},
				testAudit: {
					totalFiles: auditRes?.totalFiles,
					totalTests: auditRes?.totalTests,
					bySuite: auditRes?.bySuite,
				},
				tla: {
					specsChecked: tlaRes?.specs?.length ?? 0,
					violatedInvariants: tlaRes?.specs?.flatMap(s => s.invariants.filter(i => i.status === 'VIOLATED').map(i => `${s.spec}:${i.invariant}`)) ?? [],
					holdingInvariants: tlaRes?.specs?.flatMap(s => s.invariants.filter(i => i.status === 'HOLDS').map(i => `${s.spec}:${i.invariant}`)) ?? [],
					replayPassed: replayRes?.passed ?? false,
				},
				liveVerificationSkill: verifyProof ? {
					launchedAndDrainedCleanly: verifyProof.launchedAndDrainedCleanly,
					evidenceCount: verifyProof.evidenceCount,
				} : null,
				leverProof: {
					behaviorMutationCaught: leverRes?.behaviorMutationProof?.mutatedExitCode === 1,
					formalReplayMutationCaught: leverRes?.formalReplayMutationProof?.mutatedExitCode === 1,
				},
			},
		};
		writeJson(join(outDir, 'summary.json'), summary);
	}
	console.log('[baseline] Done.');
}

main().catch(err => {
	console.error(err?.message ?? err);
	process.exit(1);
});
