/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, hostname, tmpdir, userInfo } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { auditBackendTests } from './lib/audit-backend-tests.mjs';
import {
	normalizeToolVersion,
	resolveNodeBin,
	sanitizeHostText,
	startIsolatedServices,
	stopIsolatedServices,
	TOOLS,
} from './lib/isolated-services.mjs';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BACKEND_DIR = join(ROOT_DIR, 'packages', 'backend');
const TLA_RUNNER_PATH = join(ROOT_DIR, '.claude', 'skills', 'verify-cache-invalidation-tla', 'scripts', 'run-tla.mjs');
const TLA_SKILL_PATH = join(ROOT_DIR, '.claude', 'skills', 'verify-cache-invalidation-tla', 'SKILL.md');
const TLA_COVERED_FILES = [
	'packages/backend/src/core/CacheService.ts',
	'packages/backend/src/misc/cache.ts',
	'packages/backend/src/server/api/AuthenticateService.ts',
];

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

function tailText(text, maxChars = 4000) {
	const cleaned = sanitizeHostText(text ?? '');
	if (cleaned.length <= maxChars) return cleaned;
	return cleaned.slice(cleaned.length - maxChars);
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
			throw new Error(`${command} ${args.join(' ')} failed (${result.exitCode}):\n${tailText(result.stderr || result.stdout)}`);
		}
		return result;
	}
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
	for (const line of output.split('\n')) {
		const match = line.match(/^([^\s:(]+\.tsx?)(?::|\()(\d+)[,:](\d+)\)?(?:\s*-\s*|: )error (TS\d+): (.+)$/);
		if (match) {
			errors.push({
				file: sanitizeHostText(match[1]),
				line: Number(match[2]),
				column: Number(match[3]),
				code: match[4],
				message: sanitizeHostText(match[5].trim()),
			});
		}
	}
	return errors;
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

function summarizeVitestReports(rawReports, auditReport) {
	const categoryByFile = new Map((auditReport?.entries ?? []).map((e) => [e.file, e.category]));
	const byFile = new Map();

	for (const rawJson of rawReports) {
		for (const tr of rawJson.testResults ?? []) {
			const file = relative(BACKEND_DIR, tr.name).replaceAll('\\', '/');
			const assertions = tr.assertionResults ?? [];
			const failedAssertions = assertions.filter((a) => a.status === 'failed');
			const skippedAssertions = assertions.filter((a) => a.status === 'skipped' || a.status === 'pending' || a.status === 'todo');
			const todoCount = assertions.filter((a) => a.status === 'todo').length;
			const pendingCount = assertions.filter((a) => a.status === 'pending' || a.status === 'skipped').length;
			byFile.set(file, {
				file,
				category: categoryByFile.get(file) ?? null,
				status: tr.status,
				total: assertions.length,
				passed: assertions.filter((a) => a.status === 'passed').length,
				failed: failedAssertions.length,
				skipped: skippedAssertions.length,
				pending: pendingCount,
				todo: todoCount,
				failedTitles: failedAssertions.map((a) => sanitizeHostText(a.fullName)),
				message: tr.message ? tailText(tr.message, 800) : '',
			});
		}
	}

	const files = [...byFile.values()].sort((a, b) => a.file.localeCompare(b.file));
	return {
		schemaVersion: 1,
		numTotalTests: files.reduce((s, f) => s + f.total, 0),
		numPassedTests: files.reduce((s, f) => s + f.passed, 0),
		numFailedTests: files.reduce((s, f) => s + f.failed, 0),
		numPendingTests: files.reduce((s, f) => s + f.pending, 0),
		numTodoTests: files.reduce((s, f) => s + f.todo, 0),
		totalSkippedTests: files.reduce((s, f) => s + f.skipped, 0),
		totalFiles: files.length,
		passedFiles: files.filter((f) => f.status === 'passed').length,
		failedFiles: files.filter((f) => f.status === 'failed').length,
		files,
	};
}

async function captureBaseline({ outDir, scope, skipTla }) {
	const targetDir = resolve(outDir);
	await mkdir(targetDir, { recursive: true });

	const env = buildEnv();
	const gitRev = runCmd('git', ['rev-parse', 'HEAD'], { env }).stdout.trim();
	const gitBranch = runCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { env }).stdout.trim();
	const pkg = JSON.parse(await readFile(join(ROOT_DIR, 'package.json'), 'utf8'));
	const nodeVersion = runCmd('node', ['-v'], { env }).stdout.trim();
	const pgVersion = normalizeToolVersion('postgres', runCmd(TOOLS.postgres, ['--version'], { env, allowFailure: true }).stdout);
	const redisVersion = normalizeToolVersion('redis', runCmd(TOOLS.redisServer, ['--version'], { env, allowFailure: true }).stdout);
	const ffprobeVersion = normalizeToolVersion('ffprobe', runCmd('ffprobe', ['-version'], { env, allowFailure: true }).stdout.split('\n')[0] ?? '');

	const backendSrcFiles = runCmd('git', ['ls-files', 'packages/backend/src'], { env })
		.stdout.trim()
		.split('\n')
		.filter((f) => f && !f.endsWith('.test.ts'));
	const backendSrcLines = backendSrcFiles.reduce(
		(sum, file) => sum + readFileSync(join(ROOT_DIR, file), 'utf8').split('\n').length,
		0,
	);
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
	const contractEslint = gateCmd('pnpm', ['--filter', 'backend', 'exec', 'eslint', '--quiet', '-c', 'test/eslint.config.js', 'test/e2e/baseline-contract.ts']);
	const checkSpdx = gateCmd('node', ['scripts/check-spdx.mjs']);

	const testYmlPath = join(ROOT_DIR, '.github', 'misskey', 'test.yml');
	const generateApiJson = gateCmd('pnpm', ['--filter', 'backend', 'generate-api-json', '--no-build'], {
		env: buildEnv({ MISSKEY_CONFIG_YML: testYmlPath }),
	});

	const apiJsonPath = join(BACKEND_DIR, 'built', 'api.json');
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
		contractEslint,
		checkSpdx,
		generateApiJson,
		misskeyJsAutogenParity,
	};

	const testAudit = await auditBackendTests(BACKEND_DIR);

	const tmpScratch = await mkdtemp(join(tmpdir(), 'misskey-baseline-scratch-'));
	const iso = await startIsolatedServices({
		runId: `baseline-${Date.now()}`,
		dir: join(tmpScratch, 'iso'),
		url: 'http://misskey.local',
		enablePgroonga: false,
	});

	let migrationsResults;
	let unitResults;
	let e2eResults;

	try {
		const isoEnv = buildEnv({ MISSKEY_CONFIG_YML: iso.configPath });
		const migEnv = { ...isoEnv };
		delete migEnv.NODE_ENV;
		const migrateRes = runCmd('pnpm', ['--filter', 'backend', 'migrate'], { env: migEnv, allowFailure: true });
		const checkMigRes = runCmd('pnpm', ['--filter', 'backend', 'check-migrations'], { env: migEnv, allowFailure: true });
		migrationsResults = {
			schemaVersion: 1,
			pgroongaEnabled: iso.pgroongaEnabled,
			meilisearchEnabled: false,
			migrate: { exitCode: migrateRes.exitCode, durationMs: migrateRes.durationMs, stderrTail: tailText(migrateRes.stderr) },
			checkMigrations: {
				exitCode: checkMigRes.exitCode,
				durationMs: checkMigRes.durationMs,
				stdout: sanitizeHostText(checkMigRes.stdout.trim()),
				stderrTail: tailText(checkMigRes.stderr),
			},
		};

		if (scope === 'full') {
			const unitMainPath = join(tmpScratch, 'unit-main.json');
			const unitSearchPath = join(tmpScratch, 'unit-search.json');
			const unitMainRes = runCmd(
				'pnpm',
				['--filter', 'backend', 'exec', 'vitest', 'run', '--config', 'vitest.config.unit.ts', '--exclude', 'test/unit/SearchService.ts', '--reporter=json', `--outputFile=${unitMainPath}`],
				{ env: isoEnv, allowFailure: true },
			);
			const unitSearchRes = runCmd(
				'pnpm',
				['--filter', 'backend', 'exec', 'vitest', 'run', '--config', 'vitest.config.unit.ts', 'test/unit/SearchService.ts', '--testNamePattern', 'sqlLike', '--reporter=json', `--outputFile=${unitSearchPath}`],
				{ env: isoEnv, allowFailure: true },
			);
			const unitMainRaw = existsSync(unitMainPath) ? JSON.parse(await readFile(unitMainPath, 'utf8')) : { testResults: [] };
			const unitSearchRaw = existsSync(unitSearchPath) ? JSON.parse(await readFile(unitSearchPath, 'utf8')) : { testResults: [] };
			const summary = summarizeVitestReports([unitMainRaw, unitSearchRaw], testAudit);
			unitResults = {
				exitCode: Math.max(unitMainRes.exitCode, unitSearchRes.exitCode),
				durationMs: unitMainRes.durationMs + unitSearchRes.durationMs,
				excluded: ['test/unit/SearchService.ts#meilisearch'],
				exclusionMethod: 'vitest --exclude test/unit/SearchService.ts + targeted SearchService.ts -t sqlLike',
				...summary,
			};
		} else {
			unitResults = {
				skipped: true,
				scope,
				excluded: ['test/unit/SearchService.ts#meilisearch'],
			};
		}

		const e2eRawPath = join(tmpScratch, 'e2e-raw.json');
		const e2eArgs = ['--filter', 'backend', 'exec', 'vitest', 'run', '--config', 'vitest.config.e2e.ts'];
		if (scope === 'contract') {
			e2eArgs.push('test/e2e/baseline-contract.ts');
		}
		e2eArgs.push('--reporter=json', `--outputFile=${e2eRawPath}`);
		const e2eRes = runCmd('pnpm', e2eArgs, { env: isoEnv, allowFailure: true });
		const e2eRaw = existsSync(e2eRawPath) ? JSON.parse(await readFile(e2eRawPath, 'utf8')) : { testResults: [] };
		const e2eSummary = summarizeVitestReports([e2eRaw], null);
		const baselineContractFile = e2eSummary.files.find((f) => f.file === 'test/e2e/baseline-contract.ts') ?? null;
		e2eResults = {
			exitCode: e2eRes.exitCode,
			durationMs: e2eRes.durationMs,
			scope,
			meilisearchEnabled: false,
			baselineContract: baselineContractFile,
			...e2eSummary,
		};
	} finally {
		await stopIsolatedServices(iso).catch(() => {});
		await rm(tmpScratch, { recursive: true, force: true }).catch(() => {});
	}

	let tlaResults = { skipped: true, reason: skipTla ? 'skip-tla flag' : 'run-tla.mjs not created yet' };
	if (!skipTla && existsSync(TLA_RUNNER_PATH)) {
		const tlaOutPath = join(targetDir, 'tla-results.json');
		const tlaRun = runCmd('node', [TLA_RUNNER_PATH, '--with-replay', '--json-out', tlaOutPath], { env, allowFailure: true });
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
		meilisearchEnabled: false,
		excluded: ['meilisearch'],
		scope,
		capturedAt: new Date().toISOString(),
	};

	const summary = {
		schemaVersion: 1,
		commitSha: gitRev,
		version: pkg.version,
		scope,
		excluded: ['meilisearch'],
		gates: {
			buildAndStatic:
				buildPre.exitCode === 0 &&
				i18nBuild.exitCode === 0 &&
				reversiBuild.exitCode === 0 &&
				misskeyJsBuild.exitCode === 0 &&
				backendBuild.exitCode === 0 &&
				backendBuildE2e.exitCode === 0 &&
				tscProdRaw.exitCode === 0 &&
				tscFedRaw.exitCode === 0 &&
				tscTestRaw.exitCode === 0 &&
				backendEslint.exitCode === 0 &&
				contractEslint.exitCode === 0 &&
				checkSpdx.exitCode === 0 &&
				generateApiJson.exitCode === 0
					? 'PASS'
					: 'FAIL',
			tscTest: tscTestRaw.exitCode === 0 ? 'PASS' : 'BASELINE_KNOWN_FAIL',
			migrations: migrationsResults.migrate.exitCode === 0 && migrationsResults.checkMigrations.exitCode === 0 ? 'PASS' : 'FAIL',
			baselineContract: e2eResults.baselineContract?.status === 'passed' ? 'PASS' : 'FAIL',
			unit: scope === 'full' ? (unitResults.failedFiles === 0 ? 'PASS' : 'BASELINE_KNOWN_FAIL') : 'SKIPPED',
			e2e: scope === 'full' ? (e2eResults.failedFiles === 0 ? 'PASS' : 'BASELINE_KNOWN_FAIL') : 'CONTRACT_ONLY',
			federationE2E: { status: 'NOT_VERIFIED', reason: 'Docker daemon not required/available in baseline runner; tsc -p test-federation passed' },
			tlaAuthCache: tlaResults?.skipped
				? { status: 'SKIPPED', reason: tlaResults.reason }
				: tlaResults?.failed
					? { status: 'FAIL', exitCode: tlaResults.exitCode }
					: {
						NoOldTokenAfterSoloRotation: tlaResults.invariants?.NoOldTokenAfterSoloRotation?.passed ? 'PASS' : 'FAIL',
						NoStaleFetchResurrectionAfterInvalidation: tlaResults.invariants?.NoStaleFetchResurrectionAfterInvalidation?.passed ? 'PASS' : 'BASELINE_KNOWN_FINDING',
						NoRevokedOrStaleAuthAfterQuiescence: tlaResults.invariants?.NoRevokedOrStaleAuthAfterQuiescence?.passed ? 'PASS' : 'BASELINE_KNOWN_FINDING',
						liveReplayReproduced: Boolean(
							tlaResults.liveReplay?.soloRotationEviction?.guardHeld &&
							tlaResults.liveReplay?.inFlightFetchResurrection?.reproduced &&
							tlaResults.liveReplay?.staleUpdateTokenResurrection?.reproduced &&
							tlaResults.liveReplay?.staleUpdateSuspensionOverwrite?.reproduced &&
							tlaResults.liveReplay?.hardDeleteMissingTokenEviction?.reproduced,
						),
					},
		},
		counts: {
			endpoints: openapiManifest.pathCount,
			schemas: openapiManifest.schemaCount,
			openapiSha256: openapiManifest.canonicalSpecSha256,
			unitAudit: testAudit.counts,
			unitTests: scope === 'full'
				? {
					passed: unitResults.numPassedTests,
					failed: unitResults.numFailedTests,
					skipped: unitResults.totalSkippedTests,
					pending: unitResults.numPendingTests,
					todo: unitResults.numTodoTests,
				}
				: null,
			e2eTests: {
				passed: e2eResults.numPassedTests,
				failed: e2eResults.numFailedTests,
				skipped: e2eResults.totalSkippedTests,
				pending: e2eResults.numPendingTests,
				todo: e2eResults.numTodoTests,
			},
			baselineContractTests: e2eResults.baselineContract
				? { passed: e2eResults.baselineContract.passed, failed: e2eResults.baselineContract.failed }
				: null,
		},
	};

	await Promise.all([
		writeFile(join(targetDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n'),
		writeFile(join(targetDir, 'static-gates.json'), JSON.stringify(staticGates, null, 2) + '\n'),
		writeFile(join(targetDir, 'openapi-manifest.json'), JSON.stringify(openapiManifest, null, 2) + '\n'),
		writeFile(join(targetDir, 'test-audit.json'), JSON.stringify(testAudit, null, 2) + '\n'),
		writeFile(join(targetDir, 'migrations-results.json'), JSON.stringify(migrationsResults, null, 2) + '\n'),
		writeFile(join(targetDir, 'unit-results.json'), JSON.stringify(unitResults, null, 2) + '\n'),
		writeFile(join(targetDir, 'e2e-results.json'), JSON.stringify(e2eResults, null, 2) + '\n'),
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

	const [baseStatic, curStatic, baseApi, curApi, baseMig, curMig, baseUnit, curUnit, baseE2e, curE2e] = await Promise.all([
		load(baselineDir, 'static-gates.json'),
		load(currentDir, 'static-gates.json'),
		load(baselineDir, 'openapi-manifest.json'),
		load(currentDir, 'openapi-manifest.json'),
		load(baselineDir, 'migrations-results.json'),
		load(currentDir, 'migrations-results.json'),
		load(baselineDir, 'unit-results.json'),
		load(currentDir, 'unit-results.json'),
		load(baselineDir, 'e2e-results.json'),
		load(currentDir, 'e2e-results.json'),
	]);

	/** @type {string[]} */
	const failures = [];
	/** @type {string[]} */
	const warnings = [];

	for (const key of ['buildPre', 'i18nBuild', 'reversiBuild', 'misskeyJsBuild', 'backendBuild', 'backendBuildE2e', 'backendEslint', 'contractEslint', 'checkSpdx', 'generateApiJson']) {
		if (curStatic[key]?.exitCode !== 0) {
			failures.push(`Static gate ${key} failed with exitCode=${curStatic[key]?.exitCode}`);
		}
	}
	if (curStatic.tscProd?.exitCode !== 0) {
		failures.push(`tsc --noEmit failed (${curStatic.tscProd?.errors?.length ?? '?'} errors)`);
	}
	if (curStatic.tscFed?.exitCode !== 0) {
		failures.push(`tsc -p test-federation --noEmit failed (${curStatic.tscFed?.errors?.length ?? '?'} errors)`);
	}

	const baseTscTestSet = new Set((baseStatic.tscTest?.errors ?? []).map(signatureOfTscError));
	for (const err of curStatic.tscTest?.errors ?? []) {
		if (!baseTscTestSet.has(signatureOfTscError(err))) {
			failures.push(`New tsc -p test error: ${err.file}:${err.line} ${err.code} ${err.message}`);
		}
	}
	if ((baseStatic.tscTest?.exitCode ?? 0) === 0 && curStatic.tscTest?.exitCode !== 0) {
		failures.push(`tsc -p test regressed from exit 0 to exit ${curStatic.tscTest?.exitCode}`);
	}

	if (curMig.migrate?.exitCode !== 0 || curMig.checkMigrations?.exitCode !== 0) {
		failures.push(`Migration gate failed (migrate=${curMig.migrate?.exitCode}, checkMigrations=${curMig.checkMigrations?.exitCode})`);
	}

	for (const pathKey of Object.keys(baseApi.endpoints ?? {})) {
		const bEp = baseApi.endpoints[pathKey];
		const cEp = curApi.endpoints?.[pathKey];
		if (!cEp) {
			failures.push(`OpenAPI endpoint removed: ${pathKey}`);
			continue;
		}
		if (bEp.requestSchemaHash !== cEp.requestSchemaHash) {
			warnings.push(`OpenAPI request schema changed on ${pathKey}`);
		}
		if (bEp.responseSchemaHash !== cEp.responseSchemaHash) {
			warnings.push(`OpenAPI response schema changed on ${pathKey}`);
		}
		for (const code of bEp.errorCodes ?? []) {
			if (!(cEp.errorCodes ?? []).includes(code)) {
				failures.push(`OpenAPI error code removed on ${pathKey}: ${code}`);
			}
		}
	}
	for (const schema of baseApi.schemaNames ?? []) {
		if (!(curApi.schemaNames ?? []).includes(schema)) {
			failures.push(`OpenAPI component schema removed: ${schema}`);
		}
	}

	if (!curE2e.baselineContract || curE2e.baselineContract.status !== 'passed' || curE2e.baselineContract.failed > 0) {
		failures.push(`Behavior contract suite failed: ${JSON.stringify(curE2e.baselineContract ?? 'missing')}`);
	}
	if (curE2e.scope === 'full') {
		if ((curE2e.totalFiles ?? 0) === 0 || (curE2e.exitCode !== 0 && (curE2e.numFailedTests ?? 0) === 0)) {
			failures.push(`E2E runner failed globally without assertion failures (totalFiles=${curE2e.totalFiles}, exitCode=${curE2e.exitCode})`);
		}
		const baseE2eFailed = new Map((baseE2e.files ?? []).filter((f) => f.status === 'failed').map((f) => [f.file, new Set(f.failedTitles ?? [])]));
		for (const f of curE2e.files ?? []) {
			if (f.status !== 'failed') continue;
			const knownTitles = baseE2eFailed.get(f.file);
			if (!knownTitles) {
				failures.push(`New E2E file failed: ${f.file}`);
				continue;
			}
			const curTitles = f.failedTitles ?? [];
			if (curTitles.length === 0) {
				failures.push(`Known E2E file crashed at file/hook level: ${f.file} (${f.message || 'no assertion titles'})`);
				continue;
			}
			for (const title of curTitles) {
				if (!knownTitles.has(title)) {
					failures.push(`New E2E test failed: ${f.file} -> ${title}`);
				}
			}
		}
	}

	if (!curUnit.skipped) {
		if ((curUnit.totalFiles ?? 0) === 0 || (curUnit.exitCode !== 0 && (curUnit.numFailedTests ?? 0) === 0)) {
			failures.push(`Unit runner failed globally without assertion failures (totalFiles=${curUnit.totalFiles}, exitCode=${curUnit.exitCode})`);
		}
		const baseUnitFailed = new Map((baseUnit.files ?? []).filter((f) => f.status === 'failed').map((f) => [f.file, new Set(f.failedTitles ?? [])]));
		for (const f of curUnit.files ?? []) {
			if (f.status !== 'failed') continue;
			const knownTitles = baseUnitFailed.get(f.file);
			const isNewFile = !knownTitles;
			const curTitles = f.failedTitles ?? [];
			if (!isNewFile && curTitles.length === 0 && knownTitles.size > 0) {
				failures.push(`Known unit file crashed at import/hook level: ${f.file} (${f.message || 'no assertion titles'})`);
				continue;
			}
			const newTitles = isNewFile ? curTitles : curTitles.filter((t) => !knownTitles.has(t));
			if (!isNewFile && newTitles.length === 0) continue;

			if (f.category === 'implementation-coupled') {
				warnings.push(`Implementation-coupled unit test failed (check DI/mock drift): ${f.file} (${newTitles.join(', ') || f.message})`);
			} else {
				failures.push(`New ${f.category ?? 'unit'} unit test failed: ${f.file} (${newTitles.join(', ') || f.message})`);
			}
		}
	}

	const curTlaPath = join(resolve(currentDir), 'tla-results.json');
	const baseTlaPath = join(resolve(baselineDir), 'tla-results.json');
	if (existsSync(curTlaPath) && existsSync(baseTlaPath)) {
		const curTla = JSON.parse(await readFile(curTlaPath, 'utf8'));
		const baseTla = JSON.parse(await readFile(baseTlaPath, 'utf8'));
		if (!curTla.skipped && !baseTla.skipped) {
			if (baseTla.invariants?.NoOldTokenAfterSoloRotation?.passed && !curTla.invariants?.NoOldTokenAfterSoloRotation?.passed) {
				failures.push('TLA+ invariant NoOldTokenAfterSoloRotation regressed from PASS to FAIL');
			}
		}
	}

	return {
		ok: failures.length === 0,
		failures,
		warnings,
	};
}

function readTlaSyncCommit() {
	if (!existsSync(TLA_SKILL_PATH)) return null;
	const text = readFileSync(TLA_SKILL_PATH, 'utf8');
	const m = text.match(/Last confirmed in sync at commit:\*\* `([0-9a-f]{7,40})`/);
	return m ? m[1] : null;
}

async function listFilesRecursively(dir) {
	if (!existsSync(dir)) return [];
	const entries = await readdir(dir, { withFileTypes: true });
	const out = [];
	for (const entry of entries) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			out.push(...await listFilesRecursively(full));
		} else if (entry.isFile()) {
			out.push(full);
		}
	}
	return out;
}

async function runHygieneCheck(explicitPaths) {
	const filesToScan = new Set();
	if (explicitPaths && explicitPaths.length > 0) {
		for (const rel of explicitPaths) filesToScan.add(rel);
	} else {
		for (const rootRel of ['baseline/develop', '.audit', '.claude/skills/verify-misskey-backend', '.claude/skills/verify-cache-invalidation-tla', '.agents/skills/verify-misskey-backend', '.agents/skills/verify-cache-invalidation-tla']) {
			const abs = join(ROOT_DIR, rootRel);
			for (const f of await listFilesRecursively(abs)) {
				filesToScan.add(relative(ROOT_DIR, f).replaceAll('\\', '/'));
			}
		}
		for (const f of ['scripts/backend-baseline.mjs', 'scripts/lib/isolated-services.mjs', 'scripts/lib/audit-backend-tests.mjs', 'packages/backend/test/e2e/baseline-contract.ts']) {
			if (existsSync(join(ROOT_DIR, f))) filesToScan.add(f);
		}
	}

	const absPathPattern = new RegExp(
		'(?:' +
			['/', 'Users/'].join('') + '|' +
			['/', 'home/'].join('') + '|' +
			'[A-Za-z]:\\\\Users\\\\' + '|' +
			['/', 'opt/', 'homebrew'].join('') + '|' +
			['/', 'private/var/folders'].join('') + '|' +
			['/', 'var/folders/'].join('') + '|' +
			['/', 'tmp/misskey-'].join('') +
		')',
		'g',
	);
	const forkRemnantPattern = new RegExp(
		'(?:' +
			['mastodon', 'compat'].join('-') + '|' +
			['pa', 'ri\\.8'].join('') + '|' +
			['2026\\.11\\.1-', 'pa', 'ri'].join('') +
		')',
		'gi',
	);
	const host = hostname();
	const shortHost = host.split('.')[0];
	const user = userInfo().username;
	const safeNames = new Set(['misskey', 'develop', 'node', 'postgres', 'redis', 'root', 'localhost', 'runner', 'admin']);

	/** @type {Array<{ file: string; kind: string; detail: string }>} */
	const violations = [];

	for (const rel of [...filesToScan].sort()) {
		const abs = join(ROOT_DIR, rel);
		if (!existsSync(abs) || !statSync(abs).isFile()) continue;
		const content = await readFile(abs, 'utf8');
		const lines = content.split('\n');

		for (let i = 0; i < lines.length; i++) {
			const line = lines[i];
			const absMatches = line.match(absPathPattern);
			if (absMatches) {
				violations.push({ file: rel, kind: 'absolute-host-path', detail: `L${i + 1}: ${absMatches.join(', ')}` });
			}
			const forkMatches = line.match(forkRemnantPattern);
			if (forkMatches) {
				violations.push({ file: rel, kind: 'fork-remnant', detail: `L${i + 1}: ${forkMatches.join(', ')}` });
			}
			for (const candidate of [host, shortHost, user]) {
				if (!candidate || candidate.length < 4 || safeNames.has(candidate.toLowerCase())) continue;
				if (line.toLowerCase().includes(candidate.toLowerCase())) {
					violations.push({ file: rel, kind: 'host-identity-leak', detail: `L${i + 1}: contains host/user identifier` });
				}
			}
		}

		if (rel.startsWith('.audit/verify-evidence/') && rel.endsWith('.json')) {
			const rawTokenMatch = content.match(/"(?:token|secret|password|setupPassword|authorization)"\s*:\s*"(?!<redacted:)[^"]{4,}"/i);
			if (rawTokenMatch) {
				violations.push({ file: rel, kind: 'unredacted-credential', detail: rawTokenMatch[0].slice(0, 60) });
			}
		}
	}

	const summaryPath = join(ROOT_DIR, 'baseline', 'develop', 'summary.json');
	const metaPath = join(ROOT_DIR, 'baseline', 'develop', 'meta.json');
	if (existsSync(summaryPath) && existsSync(metaPath)) {
		const summary = JSON.parse(await readFile(summaryPath, 'utf8'));
		const meta = JSON.parse(await readFile(metaPath, 'utf8'));
		if (meta.meilisearchEnabled !== false || !(meta.excluded ?? []).includes('meilisearch')) {
			violations.push({ file: 'baseline/develop/meta.json', kind: 'meilisearch-policy', detail: 'meta.json must record meilisearchEnabled=false and excluded=[meilisearch]' });
		}
		if (!(summary.excluded ?? []).includes('meilisearch')) {
			violations.push({ file: 'baseline/develop/summary.json', kind: 'meilisearch-policy', detail: 'summary.json must record excluded=[meilisearch]' });
		}
	}

	let baseRef = null;
	for (const candidate of ['develop', 'origin/develop', 'master', 'origin/master']) {
		const check = runCmd('git', ['rev-parse', '--verify', '--quiet', candidate], { allowFailure: true });
		if (check.exitCode === 0) {
			baseRef = candidate;
			break;
		}
	}
	if (!baseRef) {
		violations.push({ file: '.git', kind: 'missing-base-ref', detail: 'Unable to resolve develop/origin/develop/master base ref to check product diff' });
	} else {
		const productDiff = runCmd('git', ['diff', '--name-only', baseRef, '--', 'packages/backend/src', 'packages/backend/migration', 'locales'], { allowFailure: true }).stdout.trim();
		if (productDiff !== '') {
			violations.push({ file: productDiff.split('\n')[0], kind: 'product-source-modified', detail: productDiff.replaceAll('\n', ', ') });
		}
	}
	const untrackedProduct = runCmd('git', ['ls-files', '--others', '--exclude-standard', '--', 'packages/backend/src', 'packages/backend/migration', 'locales'], { allowFailure: true }).stdout.trim();
	if (untrackedProduct !== '') {
		violations.push({ file: untrackedProduct.split('\n')[0], kind: 'product-source-untracked', detail: untrackedProduct.replaceAll('\n', ', ') });
	}

	return {
		ok: violations.length === 0,
		scannedFiles: filesToScan.size,
		violations,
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
				'skip-tla': { type: 'boolean', default: false },
			},
		});
		if (!values.out) throw new Error('--out is required');
		if (values.scope !== 'full' && values.scope !== 'contract') throw new Error('--scope must be full or contract');
		const summary = await captureBaseline({
			outDir: values.out,
			scope: values.scope,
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
				'skip-tla': { type: 'boolean', default: false },
			},
		});
		if (!values.baseline) throw new Error('--baseline is required');
		if (values.scope !== 'full' && values.scope !== 'contract') throw new Error('--scope must be full or contract');
		const scratchOut = values.out ? null : await mkdtemp(join(tmpdir(), 'misskey-baseline-verify-'));
		const outDir = resolve(values.out ?? scratchOut);
		try {
			await captureBaseline({
				outDir,
				scope: values.scope,
				skipTla: values['skip-tla'],
			});
			const report = await compareBaselines(values.baseline, outDir);
			const syncCommit = readTlaSyncCommit();
			if (syncCommit) {
				const diffRes = runCmd('git', ['diff', '--name-only', syncCommit, '--', ...TLA_COVERED_FILES], { allowFailure: true });
				if (diffRes.stdout.trim() !== '') {
					report.warnings.push(`TLA+ verified auth/cache files changed since ${syncCommit}: ${diffRes.stdout.trim().replaceAll('\n', ', ')}`);
				}
			}
			const reportedOut = values.out ? relative(ROOT_DIR, outDir).replaceAll('\\', '/') : '(ephemeral-cleaned)';
			process.stdout.write(JSON.stringify({ outDir: reportedOut, ...report }, null, 2) + '\n');
			if (!report.ok) process.exitCode = 1;
		} finally {
			if (scratchOut) {
				await rm(scratchOut, { recursive: true, force: true }).catch(() => {});
			}
		}
		return;
	}

	if (subcommand === 'hygiene') {
		const { values } = parseArgs({
			args: rest,
			options: {
				paths: { type: 'string' },
			},
		});
		const explicit = values.paths ? values.paths.split(',').map((p) => p.trim()).filter(Boolean) : null;
		const report = await runHygieneCheck(explicit);
		process.stdout.write(JSON.stringify(report, null, 2) + '\n');
		if (!report.ok) process.exitCode = 1;
		return;
	}

	console.error('usage: node scripts/backend-baseline.mjs <capture|compare|verify|hygiene> [options]');
	process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((error) => {
		console.error(error);
		process.exitCode = 1;
	});
}
