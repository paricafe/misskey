/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { scrubPaths } from '../../../../scripts/lib/isolated-services.mjs';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..', '..', '..');
const SPEC_DIR = resolve(import.meta.dirname, '..', 'spec');

function discoverJavaBin() {
	if (process.env.JAVA_BIN && existsSync(process.env.JAVA_BIN)) {
		return process.env.JAVA_BIN;
	}
	try {
		const miseJava = execFileSync('mise', ['where', 'java'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
		const candidate = join(miseJava, 'bin', 'java');
		if (existsSync(candidate)) return candidate;
	} catch {
		// fall back to PATH
	}
	const fromPath = execFileSync('which', ['java'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
	if (!fromPath) throw new Error('Java binary not found. Install Java or set JAVA_BIN.');
	return fromPath;
}

function discoverTla2ToolsJar() {
	if (process.env.TLA2TOOLS_JAR && existsSync(process.env.TLA2TOOLS_JAR)) {
		return process.env.TLA2TOOLS_JAR;
	}
	try {
		const miseTla = execFileSync('mise', ['where', 'http:tla2tools'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
		const jar = join(miseTla, 'tla2tools.jar');
		if (existsSync(jar)) return jar;
	} catch {
		// ignore
	}
	const localCache = join(REPO_ROOT, '.cache', 'tla2tools', 'tla2tools.jar');
	if (existsSync(localCache)) return localCache;
	throw new Error('tla2tools.jar not found. Set TLA2TOOLS_JAR or install http:tla2tools via mise.');
}

function parseCfg(cfgText) {
	const initMatch = cfgText.match(/^\s*INIT\s+(\S+)/m);
	const nextMatch = cfgText.match(/^\s*NEXT\s+(\S+)/m);
	const invariants = [...cfgText.matchAll(/^\s*INVARIANT\s+(\S+)/gm)].map(m => m[1]);
	return {
		init: initMatch?.[1] ?? 'Init',
		next: nextMatch?.[1] ?? 'Next',
		invariants,
	};
}

function runTlcSingle(javaBin, jarPath, specFile, cfgFile, extraOutDir) {
	const metaDir = mkdtempSync(join(os.tmpdir(), 'tlc-meta-'));
	const specName = specFile.replace(/\.tla$/, '');
	let stdout = '';
	let stderr = '';
	let exitCode = 0;

	try {
		stdout = execFileSync(javaBin, [
			'-XX:+UseParallelGC',
			'-cp', jarPath,
			'tlc2.TLC',
			'-workers', '1',
			'-cleanup',
			'-metadir', metaDir,
			'-config', cfgFile,
			specName,
		], {
			cwd: SPEC_DIR,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
		});
	} catch (error) {
		exitCode = error.status ?? 1;
		stdout = error.stdout ?? '';
		stderr = error.stderr ?? '';
	} finally {
		rmSync(metaDir, { recursive: true, force: true });
	}

	const combined = scrubPaths([stdout, stderr].filter(Boolean).join('\n'), [metaDir]);
	if (extraOutDir) {
		mkdirSync(extraOutDir, { recursive: true });
		writeFileSync(join(extraOutDir, 'tlc.out'), combined, 'utf8');
	}

	const statesMatch = combined.match(/(\d+)\s+states generated,\s+(\d+)\s+distinct states found/);
	const violatedMatch = combined.match(/Error:\s+Invariant\s+(\S+)\s+is violated\./);
	const deadlockMatch = combined.match(/Error:\s+Deadlock reached\./);

	const trace = [];
	const stateRegex = /State\s+(\d+):\s+<([^>]+)>\n([\s\S]*?)(?=\nState\s+\d+:|\n\d+\s+states generated|$)/g;
	for (const match of combined.matchAll(stateRegex)) {
		trace.push({
			step: Number(match[1]),
			action: match[2].trim(),
			state: match[3].trim(),
		});
	}

	return {
		exitCode,
		statesGenerated: statesMatch ? Number(statesMatch[1]) : null,
		distinctStates: statesMatch ? Number(statesMatch[2]) : null,
		violatedInvariant: violatedMatch?.[1] ?? (deadlockMatch ? 'NoDeadlock' : null),
		trace,
		rawOutput: combined,
	};
}

function checkSpec(javaBin, jarPath, specFile, cfgFile) {
	const fullCfgPath = join(SPEC_DIR, cfgFile);
	const parsedCfg = parseCfg(readFileSync(fullCfgPath, 'utf8'));
	const tempCfgDir = mkdtempSync(join(os.tmpdir(), 'tlc-cfgs-'));

	try {
		const fullRun = runTlcSingle(javaBin, jarPath, specFile, fullCfgPath, null);
		const invariantResults = [];

		for (const inv of parsedCfg.invariants) {
			const singleCfgPath = join(tempCfgDir, `${specFile}.${inv}.cfg`);
			writeFileSync(singleCfgPath, `INIT ${parsedCfg.init}\nNEXT ${parsedCfg.next}\nINVARIANT ${inv}\n`, 'utf8');
			const run = runTlcSingle(javaBin, jarPath, specFile, singleCfgPath, null);
			invariantResults.push({
				invariant: inv,
				status: run.violatedInvariant ? 'VIOLATED' : (run.exitCode === 0 ? 'HOLDS' : 'ERROR'),
				distinctStates: run.distinctStates,
				traceLength: run.trace.length > 0 ? run.trace.length - 1 : 0,
				trace: run.trace,
			});
		}

		// Also check deadlock alone with TypeOK only
		const deadlockCfgPath = join(tempCfgDir, `${specFile}.deadlock.cfg`);
		writeFileSync(deadlockCfgPath, `INIT ${parsedCfg.init}\nNEXT ${parsedCfg.next}\nINVARIANT TypeOK\n`, 'utf8');
		const deadlockRun = runTlcSingle(javaBin, jarPath, specFile, deadlockCfgPath, null);

		return {
			spec: `spec/${specFile}`,
			config: `spec/${cfgFile}`,
			distinctStates: deadlockRun.distinctStates ?? fullRun.distinctStates,
			statesGenerated: deadlockRun.statesGenerated ?? fullRun.statesGenerated,
			noDeadlock: deadlockRun.violatedInvariant === null && deadlockRun.exitCode === 0 ? 'HOLDS' : 'VIOLATED',
			invariants: invariantResults,
		};
	} finally {
		rmSync(tempCfgDir, { recursive: true, force: true });
	}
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

	const javaBin = discoverJavaBin();
	const jarPath = discoverTla2ToolsJar();
	const ver = spawnSync(javaBin, ['-version'], { encoding: 'utf8' });
	const javaVersionLine = ((ver.stderr || ver.stdout || '').trim().split('\n')[0] || 'java');

	const specs = [
		checkSpec(javaBin, jarPath, 'CacheAuthInvalidation.tla', 'CacheAuthInvalidation.cfg'),
		checkSpec(javaBin, jarPath, 'BlockFollowExclusion.tla', 'BlockFollowExclusion.cfg'),
	];

	const report = scrubPaths({
		schemaVersion: 1,
		tool: 'tlc2.TLC',
		javaVersion: javaVersionLine,
		specs,
	});

	if (jsonOut) {
		const absOut = resolve(REPO_ROOT, jsonOut);
		mkdirSync(dirname(absOut), { recursive: true });
		writeFileSync(absOut, JSON.stringify(report, null, 2) + '\n', 'utf8');
	}

	for (const spec of specs) {
		console.log(`TLA+ ${spec.spec}: ${spec.distinctStates} distinct states, NoDeadlock=${spec.noDeadlock}`);
		for (const inv of spec.invariants) {
			console.log(`  - ${inv.invariant}: ${inv.status}${inv.status === 'VIOLATED' ? ` (${inv.traceLength} steps)` : ''}`);
		}
	}
}

main();
