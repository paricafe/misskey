#!/usr/bin/env node
/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { sanitizeHostText } from '../../../../scripts/lib/isolated-services.mjs';

const SKILL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT_DIR = resolve(SKILL_DIR, '../../..');
const DEFAULT_SPEC = join(SKILL_DIR, 'spec', 'CacheAuthInvalidation.tla');
const DEFAULT_CFG = join(SKILL_DIR, 'spec', 'CacheAuthInvalidation.cfg');
const REPLAY_RUNNER = join(SKILL_DIR, 'scripts', 'replay-auth-race.mjs');

function resolveTlaJar() {
	if (process.env.TLA2TOOLS_JAR && existsSync(process.env.TLA2TOOLS_JAR)) {
		return process.env.TLA2TOOLS_JAR;
	}
	try {
		const dir = execFileSync('mise', ['where', 'http:tla2tools'], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
		}).trim();
		const jar = join(dir, 'tla2tools.jar');
		if (existsSync(jar)) return jar;
	} catch {}
	const fallback = join(homedir(), '.local', 'share', 'mise', 'installs', 'http-tla2tools', '1.7.4', 'tla2tools.jar');
	if (existsSync(fallback)) return fallback;
	throw new Error('Unable to locate tla2tools.jar via TLA2TOOLS_JAR or mise where http:tla2tools');
}

function resolveJavaBin() {
	if (process.env.MISSKEY_JAVA_BIN && existsSync(process.env.MISSKEY_JAVA_BIN)) {
		return process.env.MISSKEY_JAVA_BIN;
	}
	try {
		const dir = execFileSync('mise', ['where', 'java'], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
		}).trim();
		const bin = join(dir, 'bin', 'java');
		if (existsSync(bin)) return bin;
	} catch {}
	return 'java';
}

function sanitizeTlcOutput(output, scratchDir) {
	return sanitizeHostText(output, [scratchDir])
		.replace(/Parsing file .*\/([^/\n]+)\.tla/g, 'Parsing file ./$1.tla')
		.replace(/\[pid:\s*\d+\]\s*\([^)]+\)/g, '[pid: <redacted>] (<host-os-arch>)');
}

function runTlcOnce(javaBin, tlaJar, scratchDir, specName, cfgName) {
	const args = ['-XX:+UseParallelGC', '-cp', tlaJar, 'tlc2.TLC', '-workers', '1', '-cleanup', '-config', cfgName, specName];
	const started = Date.now();
	let exitCode = 0;
	let output = '';
	try {
		output = execFileSync(javaBin, args, {
			cwd: scratchDir,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
		});
	} catch (error) {
		const err = /** @type {{ status?: number | null, stdout?: string, stderr?: string }} */ (error);
		exitCode = typeof err.status === 'number' ? err.status : 1;
		output = `${err.stdout ?? ''}\n${err.stderr ?? ''}`;
	}
	const statesMatch = output.match(/(\d+) states generated, (\d+) distinct states found/);
	const violatedMatch = output.match(/Error: Invariant (\w+) is violated\./);
	const deadlock = /Error: Deadlock reached\./.test(output);
	return {
		exitCode,
		durationMs: Date.now() - started,
		passed: exitCode === 0,
		violatedInvariant: violatedMatch ? violatedMatch[1] : null,
		deadlock,
		statesGenerated: statesMatch ? Number(statesMatch[1]) : null,
		distinctStates: statesMatch ? Number(statesMatch[2]) : null,
		output,
	};
}

function extractTraceSteps(output) {
	const steps = [];
	for (const line of output.split('\n')) {
		const match = line.match(/^State (\d+): <([^>]+)>/);
		if (match) {
			steps.push({ state: Number(match[1]), action: match[2] });
		}
	}
	return steps;
}

async function runModelCheck({ specPath, cfgPath, withReplay, jsonOut }) {
	const tlaJar = resolveTlaJar();
	const javaBin = resolveJavaBin();
	const scratchDir = await mkdtemp(join(tmpdir(), 'misskey-tla-run-'));

	try {
		const specBase = 'CacheAuthInvalidation.tla';
		await copyFile(specPath, join(scratchDir, specBase));
		await copyFile(cfgPath, join(scratchDir, 'CacheAuthInvalidation.cfg'));

		const rawCfg = await readFile(cfgPath, 'utf8');
		const invariants = [...rawCfg.matchAll(/^\s*INVARIANT\s+(\w+)/gm)]
			.map((m) => m[1])
			.filter((n) => n !== 'TypeOK');
		const baseCfgLines = rawCfg
			.split('\n')
			.filter((line) => !/^\s*INVARIANT\s+/.test(line))
			.join('\n');

		const combined = runTlcOnce(javaBin, tlaJar, scratchDir, specBase, 'CacheAuthInvalidation.cfg');
		/** @type {Record<string, unknown>} */
		const perInvariant = {};
		for (const inv of invariants) {
			const singleCfgName = `check-${inv}.cfg`;
			await writeFile(join(scratchDir, singleCfgName), `${baseCfgLines}\nINVARIANT TypeOK\nINVARIANT ${inv}\n`, 'utf8');
			const res = runTlcOnce(javaBin, tlaJar, scratchDir, specBase, singleCfgName);
			perInvariant[inv] = {
				passed: res.passed,
				exitCode: res.exitCode,
				violatedInvariant: res.violatedInvariant,
				deadlock: res.deadlock,
				statesGenerated: res.statesGenerated,
				distinctStates: res.distinctStates,
				counterexampleSteps: res.passed ? [] : extractTraceSteps(res.output),
				outputTail: sanitizeTlcOutput(res.output, scratchDir).slice(-2000),
			};
		}

		// Scratch-spec able-to-fail check on NoOldTokenAfterSoloRotation (omits cache1' = "NONE")
		const rawSpec = await readFile(specPath, 'utf8');
		const brokenSpec = rawSpec.replace(
			"/\\ cache1' = \"NONE\"\n\t/\\ cache2' = IF rotSuspended THEN \"SUSPENDED\" ELSE \"ACTIVE\"",
			"/\\ UNCHANGED cache1\n\t/\\ cache2' = IF rotSuspended THEN \"SUSPENDED\" ELSE \"ACTIVE\"",
		);
		await writeFile(join(scratchDir, 'BrokenSpec.tla'), brokenSpec.replace('MODULE CacheAuthInvalidation', 'MODULE BrokenSpec'), 'utf8');
		await writeFile(join(scratchDir, 'BrokenSpec.cfg'), `${baseCfgLines}\nINVARIANT TypeOK\nINVARIANT NoOldTokenAfterSoloRotation\n`, 'utf8');
		const brokenRes = runTlcOnce(javaBin, tlaJar, scratchDir, 'BrokenSpec.tla', 'BrokenSpec.cfg');

		let liveReplay = null;
		if (withReplay && existsSync(REPLAY_RUNNER)) {
			const replayStdout = execFileSync(process.execPath, [REPLAY_RUNNER], {
				cwd: ROOT_DIR,
				encoding: 'utf8',
				stdio: ['ignore', 'pipe', 'pipe'],
			});
			liveReplay = JSON.parse(replayStdout);
		}

		const report = {
			schemaVersion: 1,
			tlaJar: basename(tlaJar),
			specPath: relative(ROOT_DIR, specPath).replaceAll('\\', '/'),
			cfgPath: relative(ROOT_DIR, cfgPath).replaceAll('\\', '/'),
			combined: {
				passed: combined.passed,
				exitCode: combined.exitCode,
				violatedInvariant: combined.violatedInvariant,
				deadlock: combined.deadlock,
				statesGenerated: combined.statesGenerated,
				distinctStates: combined.distinctStates,
				counterexampleSteps: combined.passed ? [] : extractTraceSteps(combined.output),
			},
			invariants: perInvariant,
			ableToFailModelCheck: {
				targetInvariant: 'NoOldTokenAfterSoloRotation',
				brokenSpecRejected: !brokenRes.passed && brokenRes.violatedInvariant === 'NoOldTokenAfterSoloRotation',
				violatedInvariant: brokenRes.violatedInvariant,
				counterexampleSteps: extractTraceSteps(brokenRes.output),
			},
			...(liveReplay ? { liveReplay } : {}),
		};

		if (jsonOut) {
			await writeFile(resolve(jsonOut), JSON.stringify(report, null, 2) + '\n', 'utf8');
		}
		return report;
	} finally {
		await rm(scratchDir, { recursive: true, force: true }).catch(() => {});
	}
}

async function main() {
	const { values } = parseArgs({
		options: {
			spec: { type: 'string', default: DEFAULT_SPEC },
			cfg: { type: 'string', default: DEFAULT_CFG },
			'with-replay': { type: 'boolean', default: false },
			'json-out': { type: 'string' },
		},
	});
	const report = await runModelCheck({
		specPath: resolve(values.spec),
		cfgPath: resolve(values.cfg),
		withReplay: values['with-replay'],
		jsonOut: values['json-out'],
	});
	process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((error) => {
		console.error(error);
		process.exitCode = 1;
	});
}
