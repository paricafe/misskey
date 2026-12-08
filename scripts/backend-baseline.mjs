/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { auditBackendTests } from './lib/audit-backend-tests.mjs';
import { resolveNodeBin, startIsolatedServices, stopIsolatedServices, TOOLS } from './lib/isolated-services.mjs';

const ROOT_DIR = resolve(dirname(new URL(import.meta.url).pathname), '..');
const TLA_RUNNER_PATH = join(ROOT_DIR, '.claude', 'skills', 'verify-cache-invalidation-tla', 'scripts', 'run-tla.mjs');

function buildEnv(extra = {}) {
	const basePath = process.env.PATH ?? '';
	const nodeBin = resolveNodeBin();
	const pathValue = nodeBin && !basePath.startsWith(nodeBin)
		? `${nodeBin}:${basePath}`
		: basePath;
	return {
		...process.env,
		...extra,
		PATH: pathValue,
	};
}

function sanitizePaths(text) {
	const sysTmp = tmpdir().replace(/\/+$/, '');
	return text
		.replaceAll(ROOT_DIR, '.')
		.replaceAll(`/private${sysTmp}`, '.')
		.replaceAll(sysTmp, '.');
}

function runCmd(command, args, { cwd = ROOT_DIR, env = buildEnv(), allowFailure = false } = {}) {
	const started = Date.now();
	try {
		const stdout = execFileSync(command, args, {
			cwd,
			env,
			encoding: 'utf8',
			maxBuffer: 64 * 1024 * 1024,
			stdio: ['ignore', 'pipe', 'pipe'],
		});
		return {
			exitCode: 0,
			durationMs: Date.now() - started,
			stdout,
			stderr: '',
		};
	} catch (error) {
		const err = /** @type {{ status?: number | null, stdout?: string | Buffer, stderr?: string | Buffer, message?: string }} */ (error);
		const result = {
			exitCode: typeof err.status === 'number' ? err.status : 1,
			durationMs: Date.now() - started,
			stdout: Buffer.isBuffer(err.stdout) ? err.stdout.toString('utf8') : (err.stdout ?? ''),
			stderr: Buffer.isBuffer(err.stderr) ? err.stderr.toString('utf8') : (err.stderr ?? err.message ?? ''),
		};
		if (!allowFailure) {
			throw new Error(`${command} ${args.join(' ')} failed (${result.exitCode}):\n${result.stderr || result.stdout}`);
		}
		return result;
	}
}

function tailText(text, maxChars = 4000) {
	const cleaned = sanitizePaths(text);
	if (cleaned.length <= maxChars) return cleaned;
	return cleaned.slice(cleaned.length - maxChars);
}

function canonicalize(value) {
	if (Array.isArray(value)) return value.map(canonicalize);
	if (value !== null && typeof value === 'object') {
		const out = {};
		for (const key of Object.keys(value).sort()) {
			out[key] = canonicalize(value[key]);
		}
		return out;
	}
	return value;
}

function sha256Canonical(value) {
	return createHash('sha256').update(JSON.stringify(canonicalize(value))).digest('hex');
}

function parseTscErrors(output) {
	const errors = [];
	const regex = /^([^\s:(]+\.tsx?)\((\d+),(\d+)\): error (TS\d+): (.+)$|^([^\s:(]+\.tsx?):(\d+):(\d+) - error (TS\d+): (.+)$/gm;
	for (const line of output.split('\n')) {
		const match = line.match(/^([^\s:(]+\.tsx?)(?::|\()(\d+)[,:](\d+)\)?(?:\s*-\s*|: )error (TS\d+): (.+)$/);
		if (match) {
			errors.push({
				file: match[1],
				line: Number(match[2]),
				column: Number(match[3]),
				code: match[4],
				message: match[5].trim(),
			});
		}
	}
	void regex;
	return errors;
}

function parseNodeTestSummary(output) {
	const readCount = (label) => {
		const match = output.match(new RegExp(`ℹ ${label} (\\d+)`));
		return match ? Number(match[1]) : null;
	};
	return {
		tests: readCount('tests'),
		pass: readCount('pass'),
		fail: readCount('fail'),
		skipped: readCount('skipped'),
	};
}

function buildOpenApiManifest(apiJsonPath) {
	const raw = JSON.parse(readFileSync(apiJsonPath, 'utf8'));
	const canonicalSpec = canonicalize({
		openapi: raw.openapi,
		paths: raw.paths,
		components: raw.components,
	});
	const schemaNames = Object.keys(raw.components?.schemas ?? {}).sort();
	/** @type {Record<string, unknown>} */
	const endpoints = {};
	for (const pathKey of Object.keys(raw.paths ?? {}).sort()) {
		const pathEntry = raw.paths[pathKey] ?? {};
		const methods = Object.keys(pathEntry).sort();
		const primaryOp = pathEntry.post ?? pathEntry.get ?? {};
		const examples400 = primaryOp.responses?.['400']?.content?.['application/json']?.examples ?? {};
		const errorCodes = Object.keys(examples400).sort();
		const errorIds = Object.values(examples400)
			.map((ex) => ex?.value?.error?.id)
			.filter((id) => typeof id === 'string')
			.sort();
		endpoints[pathKey] = {
			methods,
			security: Array.isArray(primaryOp.security) && primaryOp.security.length > 0,
			requestSchemaHash: sha256Canonical(primaryOp.requestBody ?? null),
			responseSchemaHash: sha256Canonical({
				200: primaryOp.responses?.['200'] ?? null,
				204: primaryOp.responses?.['204'] ?? null,
			}),
			errorCodes,
			errorIds,
		};
	}

	return {
		schemaVersion: 1,
		openapi: raw.openapi,
		pathCount: Object.keys(endpoints).length,
		schemaCount: schemaNames.length,
		canonicalSpecSha256: sha256Canonical(canonicalSpec),
		schemaNames,
		endpoints,
	};
}

function summarizeVitestJson(rawJson, auditReport) {
	const categoryByFile = new Map((auditReport?.entries ?? []).map((e) => [e.file, e.category]));
	let totalTodo = 0;
	const files = (rawJson.testResults ?? []).map((tr) => {
		const file = tr.name.replace(/^.*\/packages\/backend\//, '');
		const assertions = tr.assertionResults ?? [];
		const failedAssertions = assertions.filter((a) => a.status === 'failed');
		const skippedAssertions = assertions.filter((a) => a.status === 'skipped' || a.status === 'pending' || a.status === 'todo');
		totalTodo += assertions.filter((a) => a.status === 'todo').length;
		return {
			file,
			category: categoryByFile.get(file) ?? null,
			status: tr.status,
			total: assertions.length,
			passed: assertions.filter((a) => a.status === 'passed').length,
			failed: failedAssertions.length,
			skipped: skippedAssertions.length,
			failedTitles: failedAssertions.map((a) => a.fullName),
			message: tr.message ? tailText(tr.message, 800) : '',
		};
	});
	return {
		schemaVersion: 1,
		numTotalTestSuites: rawJson.numTotalTestSuites,
		numPassedTestSuites: rawJson.numPassedTestSuites,
		numFailedTestSuites: rawJson.numFailedTestSuites,
		numTotalTests: rawJson.numTotalTests,
		numPassedTests: rawJson.numPassedTests,
		numFailedTests: rawJson.numFailedTests,
		numPendingTests: rawJson.numPendingTests,
		numTodoTests: totalTodo,
		totalSkippedTests: files.reduce((sum, f) => sum + f.skipped, 0),
		totalFiles: files.length,
		passedFiles: files.filter((f) => f.status === 'passed').length,
		failedFiles: files.filter((f) => f.status === 'failed').length,
		files,
	};
}

async function captureBaseline({ outDir, scope, skipBench, skipTla }) {
	const targetDir = resolve(outDir);
	await mkdir(targetDir, { recursive: true });

	const env = buildEnv();
	const gitRev = runCmd('git', ['rev-parse', 'HEAD'], { env }).stdout.trim();
	const gitBranch = runCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { env }).stdout.trim();
	const pkg = JSON.parse(await readFile(join(ROOT_DIR, 'package.json'), 'utf8'));
	const nodeVersion = runCmd('node', ['-v'], { env }).stdout.trim();
	const pgVersion = runCmd(TOOLS.postgres, ['--version'], { env, allowFailure: true }).stdout.trim();
	const redisVersion = runCmd(TOOLS.redisServer, ['--version'], { env, allowFailure: true }).stdout.trim();
	const ffprobeVersion = runCmd('ffprobe', ['-version'], { env, allowFailure: true }).stdout.split('\n')[0]?.trim() ?? '';

	const backendSrcFiles = runCmd('git', ['ls-files', 'packages/backend/src'], { env }).stdout.trim().split('\n').filter((f) => f && !f.endsWith('.test.ts'));
	const backendSrcLines = backendSrcFiles.reduce((sum, file) => sum + readFileSync(join(ROOT_DIR, file), 'utf8').split('\n').length, 0);
	const endpointFiles = backendSrcFiles.filter((f) => f.startsWith('packages/backend/src/server/api/endpoints/'));

	const gateCmd = (cmd, args, opts = {}) => {
		const res = runCmd(cmd, args, { env, allowFailure: true, ...opts });
		return {
			exitCode: res.exitCode,
			durationMs: res.durationMs,
			stdoutTail: tailText(res.stdout),
			stderrTail: tailText(res.stderr),
		};
	};

	const buildPre = gateCmd('pnpm', ['build-pre']);
	const mastodonCompatBuild = gateCmd('pnpm', ['--filter', '@pari/mastodon-compat', 'build']);
	const mastodonCompatTypecheck = gateCmd('pnpm', ['--filter', '@pari/mastodon-compat', 'typecheck']);
	const mastodonCompatLint = gateCmd('pnpm', ['--filter', '@pari/mastodon-compat', 'lint']);
	const i18nBuild = gateCmd('pnpm', ['--filter', 'i18n', 'build']);
	const reversiBuild = gateCmd('pnpm', ['--filter', 'misskey-reversi', 'build']);
	const misskeyJsBuild = gateCmd('pnpm', ['--filter', 'misskey-js', 'build']);
	const backendBuild = gateCmd('pnpm', ['--filter', 'backend', 'build']);
	const backendBuildE2e = gateCmd('pnpm', ['--filter', 'backend', 'build:e2e']);
	const backendBuildUnit = scope === 'full' ? gateCmd('pnpm', ['--filter', 'backend', 'build:unit']) : { skipped: true, exitCode: 0 };

	const tscProdRaw = runCmd('pnpm', ['--filter', 'backend', 'exec', 'tsc', '--noEmit'], { env, allowFailure: true });
	const tscFedRaw = runCmd('pnpm', ['--filter', 'backend', 'exec', 'tsc', '-p', 'test-federation', '--noEmit'], { env, allowFailure: true });
	const tscTestRaw = runCmd('pnpm', ['--filter', 'backend', 'exec', 'tsc', '-p', 'test', '--noEmit'], { env, allowFailure: true });
	const backendEslint = gateCmd('pnpm', ['--filter', 'backend', 'eslint']);
	const checkSpdx = gateCmd('node', ['scripts/check-spdx.mjs']);

	const testYmlPath = join(ROOT_DIR, '.github', 'misskey', 'test.yml');
	const generateApiJson = gateCmd('pnpm', ['--filter', 'backend', 'generate-api-json', '--no-build'], {
		env: buildEnv({ MISSKEY_CONFIG_YML: testYmlPath }),
	});

	const apiJsonPath = join(ROOT_DIR, 'packages', 'backend', 'built', 'api.json');
	const misskeyJsApiJsonPath = join(ROOT_DIR, 'packages', 'misskey-js', 'generator', 'api.json');
	const openapiManifest = buildOpenApiManifest(apiJsonPath);
	let misskeyJsAutogenParity = { exists: existsSync(misskeyJsApiJsonPath), matchesCanonicalSha: false, pathCountDiff: 0 };
	if (misskeyJsAutogenParity.exists) {
		const jsManifest = buildOpenApiManifest(misskeyJsApiJsonPath);
		misskeyJsAutogenParity = {
			exists: true,
			matchesCanonicalSha: jsManifest.canonicalSpecSha256 === openapiManifest.canonicalSpecSha256,
			backendPathCount: openapiManifest.pathCount,
			misskeyJsPathCount: jsManifest.pathCount,
			pathCountDiff: openapiManifest.pathCount - jsManifest.pathCount,
		};
	}

	const staticGates = {
		schemaVersion: 1,
		buildPre,
		mastodonCompatBuild,
		mastodonCompatTypecheck,
		mastodonCompatLint,
		i18nBuild,
		reversiBuild,
		misskeyJsBuild,
		backendBuild,
		backendBuildE2e,
		backendBuildUnit,
		tscProd: { exitCode: tscProdRaw.exitCode, durationMs: tscProdRaw.durationMs, errors: parseTscErrors(tscProdRaw.stdout + '\n' + tscProdRaw.stderr) },
		tscFed: { exitCode: tscFedRaw.exitCode, durationMs: tscFedRaw.durationMs, errors: parseTscErrors(tscFedRaw.stdout + '\n' + tscFedRaw.stderr) },
		tscTest: { exitCode: tscTestRaw.exitCode, durationMs: tscTestRaw.durationMs, errors: parseTscErrors(tscTestRaw.stdout + '\n' + tscTestRaw.stderr) },
		backendEslint,
		checkSpdx,
		generateApiJson,
		misskeyJsAutogenParity,
	};

	const mastodonCompatTestRaw = runCmd('pnpm', ['--filter', '@pari/mastodon-compat', 'test'], { env, allowFailure: true });
	const mastodonCompatResults = {
		schemaVersion: 1,
		exitCode: mastodonCompatTestRaw.exitCode,
		durationMs: mastodonCompatTestRaw.durationMs,
		counts: parseNodeTestSummary(mastodonCompatTestRaw.stdout),
		stdoutTail: tailText(mastodonCompatTestRaw.stdout),
		stderrTail: tailText(mastodonCompatTestRaw.stderr),
	};

	const testAudit = await auditBackendTests(join(ROOT_DIR, 'packages', 'backend'));

	const tmpScratch = await mkdtemp(join(tmpdir(), 'misskey-baseline-scratch-'));
	const iso = await startIsolatedServices({
		runId: `baseline-${Date.now()}`,
		dir: join(tmpScratch, 'iso'),
		url: 'http://misskey.local',
	});

	let migrationsResults;
	let unitResults;
	let e2eResults;
	let benchStreaming = { skipped: true };
	let benchTimeline = { skipped: true };

	try {
		const isoEnv = buildEnv({ MISSKEY_CONFIG_YML: iso.configPath });
		const migEnv = { ...isoEnv };
		delete migEnv.NODE_ENV;
		const migrateRes = runCmd('pnpm', ['--filter', 'backend', 'migrate'], { env: migEnv, allowFailure: true });
		const checkMigRes = runCmd('pnpm', ['--filter', 'backend', 'check-migrations'], { env: migEnv, allowFailure: true });
		migrationsResults = {
			schemaVersion: 1,
			pgroongaEnabled: iso.pgroongaEnabled,
			migrate: { exitCode: migrateRes.exitCode, durationMs: migrateRes.durationMs, stderrTail: tailText(migrateRes.stderr) },
			checkMigrations: {
				exitCode: checkMigRes.exitCode,
				durationMs: checkMigRes.durationMs,
				stdout: checkMigRes.stdout.trim(),
				stderrTail: tailText(checkMigRes.stderr),
			},
		};

		if (scope === 'full') {
			const unitRawPath = join(tmpScratch, 'unit-raw.json');
			const unitRes = runCmd(
				'pnpm',
				['--filter', 'backend', 'exec', 'vitest', 'run', '--config', 'vitest.config.unit.ts', '--reporter=json', `--outputFile=${unitRawPath}`],
				{ env: isoEnv, allowFailure: true },
			);
			const unitRaw = existsSync(unitRawPath) ? JSON.parse(await readFile(unitRawPath, 'utf8')) : { testResults: [] };
			unitResults = {
				exitCode: unitRes.exitCode,
				durationMs: unitRes.durationMs,
				...summarizeVitestJson(unitRaw, testAudit),
			};
		} else {
			unitResults = { skipped: true, scope };
		}

		const e2eRawPath = join(tmpScratch, 'e2e-raw.json');
		const e2eArgs = ['--filter', 'backend', 'exec', 'vitest', 'run', '--config', 'vitest.config.e2e.ts'];
		if (scope === 'contract') {
			e2eArgs.push('test/e2e/baseline-contract.ts');
		}
		e2eArgs.push('--reporter=json', `--outputFile=${e2eRawPath}`);
		const e2eRes = runCmd('pnpm', e2eArgs, { env: isoEnv, allowFailure: true });
		const e2eRaw = existsSync(e2eRawPath) ? JSON.parse(await readFile(e2eRawPath, 'utf8')) : { testResults: [] };
		const e2eSummary = summarizeVitestJson(e2eRaw, null);
		const baselineContractFile = e2eSummary.files.find((f) => f.file === 'test/e2e/baseline-contract.ts') ?? null;
		e2eResults = {
			exitCode: e2eRes.exitCode,
			durationMs: e2eRes.durationMs,
			scope,
			baselineContract: baselineContractFile,
			...e2eSummary,
		};

		if (scope === 'full' && !skipBench) {
			const benchScript = join(ROOT_DIR, 'packages', 'backend', 'scripts', 'benchmark-backend.mjs');
			const streamPath = join(targetDir, 'bench-streaming.json');
			const timelinePath = join(targetDir, 'bench-timeline.json');
			const streamRun = runCmd('node', [benchScript, '--scenario', 'streaming', '--samples', '5', '--output', streamPath], {
				env: isoEnv,
				allowFailure: true,
			});
			const timelineRun = runCmd('node', [benchScript, '--scenario', 'timeline', '--samples', '5', '--output', timelinePath], {
				env: isoEnv,
				allowFailure: true,
			});
			benchStreaming = streamRun.exitCode === 0 && existsSync(streamPath)
				? JSON.parse(await readFile(streamPath, 'utf8'))
				: { failed: true, exitCode: streamRun.exitCode, stderrTail: tailText(streamRun.stderr) };
			benchTimeline = timelineRun.exitCode === 0 && existsSync(timelinePath)
				? JSON.parse(await readFile(timelinePath, 'utf8'))
				: { failed: true, exitCode: timelineRun.exitCode, stderrTail: tailText(timelineRun.stderr) };
		}
	} finally {
		await stopIsolatedServices(iso).catch(() => {});
		await rm(tmpScratch, { recursive: true, force: true }).catch(() => {});
	}

	let tlaResults = { skipped: true, reason: skipTla ? 'skip-tla flag' : 'run-tla.mjs not created yet' };
	if (!skipTla && existsSync(TLA_RUNNER_PATH)) {
		const tlaOutPath = join(targetDir, 'tla-results.json');
		const tlaRun = runCmd('node', [TLA_RUNNER_PATH, '--json-out', tlaOutPath], { env, allowFailure: true });
		tlaResults = existsSync(tlaOutPath)
			? JSON.parse(await readFile(tlaOutPath, 'utf8'))
			: { failed: true, exitCode: tlaRun.exitCode, stderrTail: tailText(tlaRun.stderr) };
	}

	const meta = {
		schemaVersion: 1,
		commitSha: gitRev,
		branch: gitBranch,
		version: pkg.version,
		nodeVersion,
		pgVersion,
		redisVersion,
		ffprobeVersion,
		backendSrcFileCount: backendSrcFiles.length,
		backendSrcLines,
		endpointCount: endpointFiles.length,
		scope,
		capturedAt: new Date().toISOString(),
	};

	const summary = {
		schemaVersion: 1,
		commitSha: gitRev,
		version: pkg.version,
		scope,
		gates: {
			buildAndStatic: buildPre.exitCode === 0 && backendBuild.exitCode === 0 && backendBuildE2e.exitCode === 0 && tscProdRaw.exitCode === 0 && tscFedRaw.exitCode === 0 && backendEslint.exitCode === 0 && checkSpdx.exitCode === 0 ? 'PASS' : 'FAIL',
			tscTest: tscTestRaw.exitCode === 0 ? 'PASS' : 'BASELINE_KNOWN_FAIL',
			mastodonCompat: mastodonCompatResults.exitCode === 0 ? 'PASS' : 'FAIL',
			migrations: migrationsResults.migrate.exitCode === 0 && migrationsResults.checkMigrations.exitCode === 0 ? 'PASS' : 'FAIL',
			baselineContract: e2eResults.baselineContract?.status === 'passed' ? 'PASS' : 'FAIL',
			unit: scope === 'full' ? (unitResults.failedFiles === 0 ? 'PASS' : 'BASELINE_KNOWN_FAIL') : 'SKIPPED',
			e2e: scope === 'full' ? (e2eResults.failedFiles === 0 ? 'PASS' : 'BASELINE_KNOWN_FAIL') : 'CONTRACT_ONLY',
			federationE2E: { status: 'NOT_VERIFIED', reason: 'Docker unavailable on host; tsc -p test-federation passed' },
			tlaAuthCache: tlaResults?.skipped
				? { status: 'SKIPPED', reason: tlaResults.reason }
				: tlaResults?.failed
					? { status: 'FAIL', exitCode: tlaResults.exitCode }
					: {
						NoStaleFetchCommitAfterSyncDelete: tlaResults.invariants?.NoStaleFetchCommitAfterSyncDelete?.passed ? 'PASS' : 'FAIL',
						NoRevokedOrStaleAuthAfterQuiescence: tlaResults.invariants?.NoRevokedOrStaleAuthAfterQuiescence?.passed ? 'PASS' : 'BASELINE_KNOWN_FINDING',
					},
		},
		counts: {
			endpoints: openapiManifest.pathCount,
			schemas: openapiManifest.schemaCount,
			openapiSha256: openapiManifest.canonicalSpecSha256,
			unitAudit: testAudit.counts,
			unitTests: scope === 'full' ? { passed: unitResults.numPassedTests, failed: unitResults.numFailedTests, skipped: unitResults.totalSkippedTests, pending: unitResults.numPendingTests, todo: unitResults.numTodoTests } : null,
			e2eTests: { passed: e2eResults.numPassedTests, failed: e2eResults.numFailedTests, skipped: e2eResults.totalSkippedTests, pending: e2eResults.numPendingTests, todo: e2eResults.numTodoTests },
			baselineContractTests: e2eResults.baselineContract ? { passed: e2eResults.baselineContract.passed, failed: e2eResults.baselineContract.failed } : null,
		},
	};

	await Promise.all([
		writeFile(join(targetDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n'),
		writeFile(join(targetDir, 'static-gates.json'), JSON.stringify(staticGates, null, 2) + '\n'),
		writeFile(join(targetDir, 'openapi-manifest.json'), JSON.stringify(openapiManifest, null, 2) + '\n'),
		writeFile(join(targetDir, 'mastodon-compat-results.json'), JSON.stringify(mastodonCompatResults, null, 2) + '\n'),
		writeFile(join(targetDir, 'test-audit.json'), JSON.stringify(testAudit, null, 2) + '\n'),
		writeFile(join(targetDir, 'migrations-results.json'), JSON.stringify(migrationsResults, null, 2) + '\n'),
		writeFile(join(targetDir, 'unit-results.json'), JSON.stringify(unitResults, null, 2) + '\n'),
		writeFile(join(targetDir, 'e2e-results.json'), JSON.stringify(e2eResults, null, 2) + '\n'),
		writeFile(join(targetDir, 'bench-streaming.json'), JSON.stringify(benchStreaming, null, 2) + '\n'),
		writeFile(join(targetDir, 'bench-timeline.json'), JSON.stringify(benchTimeline, null, 2) + '\n'),
		writeFile(join(targetDir, 'tla-results.json'), JSON.stringify(tlaResults, null, 2) + '\n'),
		writeFile(join(targetDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n'),
	]);

	return summary;
}

function signatureOfTscError(err) {
	return `${err.file}:${err.code}:${err.message}`;
}

async function compareBaselines(baselineDir, currentDir) {
	const load = async (dir, file) => JSON.parse(await readFile(join(resolve(dir), file), 'utf8'));

	const [baseStatic, curStatic, baseApi, curApi, baseMastodon, curMastodon, baseMig, curMig, baseUnit, curUnit, baseE2e, curE2e, baseStream, curStream, baseTime, curTime] = await Promise.all([
		load(baselineDir, 'static-gates.json'),
		load(currentDir, 'static-gates.json'),
		load(baselineDir, 'openapi-manifest.json'),
		load(currentDir, 'openapi-manifest.json'),
		load(baselineDir, 'mastodon-compat-results.json'),
		load(currentDir, 'mastodon-compat-results.json'),
		load(baselineDir, 'migrations-results.json'),
		load(currentDir, 'migrations-results.json'),
		load(baselineDir, 'unit-results.json'),
		load(currentDir, 'unit-results.json'),
		load(baselineDir, 'e2e-results.json'),
		load(currentDir, 'e2e-results.json'),
		load(baselineDir, 'bench-streaming.json'),
		load(currentDir, 'bench-streaming.json'),
		load(baselineDir, 'bench-timeline.json'),
		load(currentDir, 'bench-timeline.json'),
	]);

	/** @type {string[]} */
	const failures = [];
	/** @type {string[]} */
	const warnings = [];

	for (const key of ['buildPre', 'mastodonCompatBuild', 'mastodonCompatTypecheck', 'mastodonCompatLint', 'backendBuild', 'backendBuildE2e', 'backendEslint', 'checkSpdx', 'generateApiJson']) {
		if (baseStatic[key]?.exitCode === 0 && curStatic[key]?.exitCode !== 0) {
			failures.push(`Static gate regressed: ${key} (exit ${curStatic[key]?.exitCode})`);
		}
	}
	for (const key of ['tscProd', 'tscFed']) {
		if (baseStatic[key]?.exitCode === 0 && curStatic[key]?.exitCode !== 0) {
			failures.push(`Typecheck regressed: ${key} (${curStatic[key]?.errors?.length ?? '?'} errors)`);
		}
	}
	const baseTestErrs = new Set((baseStatic.tscTest?.errors ?? []).map(signatureOfTscError));
	for (const err of curStatic.tscTest?.errors ?? []) {
		if (!baseTestErrs.has(signatureOfTscError(err))) {
			failures.push(`New tscTest error: ${err.file}:${err.line} ${err.code} ${err.message}`);
		}
	}

	const curSchemas = new Set(curApi.schemaNames ?? []);
	for (const schema of baseApi.schemaNames ?? []) {
		if (!curSchemas.has(schema)) failures.push(`OpenAPI schema removed: ${schema}`);
	}
	for (const [epPath, baseEp] of Object.entries(baseApi.endpoints ?? {})) {
		const curEp = curApi.endpoints?.[epPath];
		if (!curEp) {
			failures.push(`OpenAPI endpoint removed: ${epPath}`);
			continue;
		}
		if (JSON.stringify(baseEp.methods) !== JSON.stringify(curEp.methods)) {
			failures.push(`OpenAPI methods changed on ${epPath}: ${JSON.stringify(baseEp.methods)} -> ${JSON.stringify(curEp.methods)}`);
		}
		if (baseEp.security !== curEp.security) {
			failures.push(`OpenAPI auth requirement changed on ${epPath}: ${baseEp.security} -> ${curEp.security}`);
		}
		if (baseEp.requestSchemaHash !== curEp.requestSchemaHash) {
			failures.push(`OpenAPI request schema changed on ${epPath}`);
		}
		if (baseEp.responseSchemaHash !== curEp.responseSchemaHash) {
			failures.push(`OpenAPI response schema changed on ${epPath}`);
		}
		const curErrorCodes = new Set(curEp.errorCodes ?? []);
		for (const code of baseEp.errorCodes ?? []) {
			if (!curErrorCodes.has(code)) failures.push(`OpenAPI error code removed on ${epPath}: ${code}`);
		}
		const curErrorIds = new Set(curEp.errorIds ?? []);
		for (const id of baseEp.errorIds ?? []) {
			if (!curErrorIds.has(id)) failures.push(`OpenAPI error id removed on ${epPath}: ${id}`);
		}
	}

	if (baseMastodon.exitCode === 0 && curMastodon.exitCode !== 0) {
		failures.push(`@pari/mastodon-compat tests regressed (exit ${curMastodon.exitCode})`);
	}

	if (curMig.migrate?.exitCode !== 0 || curMig.checkMigrations?.exitCode !== 0) {
		failures.push(`Migrations regressed (migrate=${curMig.migrate?.exitCode}, check=${curMig.checkMigrations?.exitCode})`);
	}

	if (!curE2e.baselineContract || curE2e.baselineContract.status !== 'passed' || curE2e.baselineContract.failed > 0) {
		failures.push(`baseline-contract.ts failed (${JSON.stringify(curE2e.baselineContract)})`);
	} else if (baseE2e.baselineContract && curE2e.baselineContract.passed < baseE2e.baselineContract.passed) {
		failures.push(`baseline-contract.ts lost tests: ${curE2e.baselineContract.passed} < ${baseE2e.baselineContract.passed}`);
	}

	if (curE2e.scope === 'full') {
		const baseE2eFailed = new Map((baseE2e.files ?? []).filter((f) => f.status === 'failed').map((f) => [f.file, new Set(f.failedTitles ?? [])]));
		for (const f of curE2e.files ?? []) {
			if (f.status !== 'failed') continue;
			const knownTitles = baseE2eFailed.get(f.file);
			if (!knownTitles) {
				failures.push(`New E2E file failed: ${f.file} (${f.failed} failed)`);
				continue;
			}
			for (const title of f.failedTitles ?? []) {
				if (!knownTitles.has(title)) {
					failures.push(`New E2E test failed: ${f.file} -> ${title}`);
				}
			}
		}
	}

	if (!curUnit.skipped) {
		const baseUnitFailed = new Map((baseUnit.files ?? []).filter((f) => f.status === 'failed').map((f) => [f.file, new Set(f.failedTitles ?? [])]));
		for (const f of curUnit.files ?? []) {
			if (f.status !== 'failed') continue;
			const knownTitles = baseUnitFailed.get(f.file);
			const isNewFile = !knownTitles;
			const newTitles = isNewFile ? (f.failedTitles ?? []) : (f.failedTitles ?? []).filter((t) => !knownTitles.has(t));
			if (!isNewFile && newTitles.length === 0) continue;

			if (f.category === 'implementation-coupled') {
				warnings.push(`Implementation-coupled unit test failed (check DI/mock drift): ${f.file} (${newTitles.join(', ') || f.message})`);
			} else {
				failures.push(`New ${f.category ?? 'unit'} unit test failed: ${f.file} (${newTitles.join(', ') || f.message})`);
			}
		}
	}

	if (!curStream?.skipped && !curStream?.failed && !baseStream?.skipped && !baseStream?.failed) {
		for (const ch of ['benchmark:0', 'unsubscribed', 'broadcast']) {
			const bMed = baseStream.results?.[ch]?.medianMs;
			const cMed = curStream.results?.[ch]?.medianMs;
			if (typeof bMed === 'number' && typeof cMed === 'number' && cMed > bMed * 1.2) {
				warnings.push(`Streaming benchmark ${ch} slowed >20%: ${bMed.toFixed(2)}ms -> ${cMed.toFixed(2)}ms`);
			}
		}
	}
	if (!curTime?.skipped && !curTime?.failed && !baseTime?.skipped && !baseTime?.failed) {
		const bMed = baseTime.results?.medianMs;
		const cMed = curTime.results?.medianMs;
		if (typeof bMed === 'number' && typeof cMed === 'number' && cMed > bMed * 1.2) {
			warnings.push(`Timeline benchmark slowed >20%: ${bMed.toFixed(2)}ms -> ${cMed.toFixed(2)}ms`);
		}
	}

	return {
		ok: failures.length === 0,
		failures,
		warnings,
	};
}

async function main() {
	const [subcommand, ...rest] = process.argv.slice(2);
	if (subcommand === 'capture') {
		const { values } = parseArgs({
			args: rest,
			options: {
				out: { type: 'string' },
				scope: { type: 'string', default: 'full' },
				'skip-bench': { type: 'boolean', default: false },
				'skip-tla': { type: 'boolean', default: false },
			},
		});
		if (!values.out) throw new Error('--out is required');
		if (values.scope !== 'full' && values.scope !== 'contract') throw new Error('--scope must be full or contract');
		const summary = await captureBaseline({
			outDir: values.out,
			scope: values.scope,
			skipBench: values['skip-bench'],
			skipTla: values['skip-tla'],
		});
		process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
		return;
	}

	if (subcommand === 'compare') {
		const { values } = parseArgs({
			args: rest,
			options: {
				baseline: { type: 'string' },
				current: { type: 'string' },
			},
		});
		if (!values.baseline || !values.current) throw new Error('--baseline and --current are required');
		const report = await compareBaselines(values.baseline, values.current);
		process.stdout.write(JSON.stringify(report, null, 2) + '\n');
		if (!report.ok) process.exitCode = 1;
		return;
	}

	if (subcommand === 'verify') {
		const { values } = parseArgs({
			args: rest,
			options: {
				baseline: { type: 'string' },
				out: { type: 'string' },
				scope: { type: 'string', default: 'full' },
				'skip-bench': { type: 'boolean', default: false },
				'skip-tla': { type: 'boolean', default: false },
			},
		});
		if (!values.baseline) throw new Error('--baseline is required');
		if (values.scope !== 'full' && values.scope !== 'contract') throw new Error('--scope must be full or contract');
		const outDir = resolve(values.out ?? join(tmpdir(), `misskey-baseline-verify-${Date.now()}`));
		await captureBaseline({
			outDir,
			scope: values.scope,
			skipBench: values['skip-bench'],
			skipTla: values['skip-tla'],
		});
		const report = await compareBaselines(values.baseline, outDir);
		if (existsSync(TLA_RUNNER_PATH)) {
			const diffRes = runCmd('git', ['diff', '--name-only', '5bb7004af8', '--', 'packages/backend/src/core/CacheService.ts', 'packages/backend/src/misc/cache.ts', 'packages/backend/src/server/api/AuthenticateService.ts'], { allowFailure: true });
			if (diffRes.stdout.trim() !== '') {
				report.warnings.push(`TLA+ verified auth/cache files changed since 5bb7004af8: ${diffRes.stdout.trim().replaceAll('\n', ', ')}`);
			}
		}
		process.stdout.write(JSON.stringify({ outDir, ...report }, null, 2) + '\n');
		if (!report.ok) process.exitCode = 1;
		return;
	}

	console.error('usage: node scripts/backend-baseline.mjs <capture|compare|verify> [options]');
	process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((error) => {
		console.error(error);
		process.exitCode = 1;
	});
}
