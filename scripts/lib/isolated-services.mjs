/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check

import { execFileSync, spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

function isCommandAvailable(cmd, args = ['--version']) {
	try {
		execFileSync(cmd, args, { stdio: 'ignore' });
		return true;
	} catch {
		return false;
	}
}

function whichBinary(name) {
	try {
		const out = execFileSync('which', [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
		return out.split('\n')[0] || null;
	} catch {
		return null;
	}
}

function brewPrefix(formula) {
	if (!isCommandAvailable('brew', ['--version'])) return null;
	try {
		const out = execFileSync('brew', ['--prefix', formula], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
		return out && existsSync(out) ? out : null;
	} catch {
		return null;
	}
}

export function resolveCompatibleNodeBinDir(repoRoot = REPO_ROOT) {
	const currentMajor = Number(process.versions.node.split('.')[0]);
	const currentMinor = Number(process.versions.node.split('.')[1]);
	if ((currentMajor === 24 && currentMinor >= 22) || currentMajor >= 26) {
		return dirname(process.execPath);
	}

	const nodeVerFile = join(repoRoot, '.node-version');
	const desired = existsSync(nodeVerFile) ? readFileSync(nodeVerFile, 'utf8').trim() : '26.13.1';
	const candidates = [`node@${desired}`, 'node@26', 'node'];

	if (isCommandAvailable('mise', ['--version'])) {
		for (const spec of candidates) {
			try {
				const dir = execFileSync('mise', ['where', spec], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
				const bin = join(dir, 'bin');
				if (existsSync(join(bin, 'node'))) return bin;
			} catch {
				// continue trying
			}
		}
	}

	const miseInstalls = join(os.homedir(), '.local', 'share', 'mise', 'installs', 'node');
	if (existsSync(miseInstalls)) {
		for (const sub of [desired, '26.13.1']) {
			const bin = join(miseInstalls, sub, 'bin');
			if (existsSync(join(bin, 'node'))) return bin;
		}
	}

	return dirname(process.execPath);
}

export function buildCompatibleEnv(extraEnv = {}, repoRoot = REPO_ROOT) {
	const nodeBin = resolveCompatibleNodeBinDir(repoRoot);
	const basePath = process.env.PATH ?? '';
	const nextPath = basePath.split(':').includes(nodeBin) ? basePath : `${nodeBin}:${basePath}`;
	return {
		...process.env,
		...extraEnv,
		PATH: nextPath,
	};
}

export function discoverPgBinDir() {
	if (process.env.PG_BIN_DIR && existsSync(join(process.env.PG_BIN_DIR, 'initdb'))) {
		return process.env.PG_BIN_DIR;
	}

	const initdbPath = whichBinary('initdb');
	if (initdbPath && whichBinary('pg_ctl')) {
		return dirname(initdbPath);
	}

	for (const formula of ['postgresql@18', 'postgresql@17', 'postgresql']) {
		const prefix = brewPrefix(formula);
		if (prefix && existsSync(join(prefix, 'bin', 'initdb'))) {
			return join(prefix, 'bin');
		}
	}

	for (const major of ['18', '17', '16']) {
		for (const dir of [`/usr/lib/postgresql/${major}/bin`, `/usr/pgsql-${major}/bin`]) {
			if (existsSync(join(dir, 'initdb'))) return dir;
		}
	}

	throw new Error('Could not find PostgreSQL server binaries (initdb, pg_ctl). Set PG_BIN_DIR or install postgresql.');
}

export function discoverRedisServerBin() {
	if (process.env.REDIS_SERVER_BIN && existsSync(process.env.REDIS_SERVER_BIN)) {
		return process.env.REDIS_SERVER_BIN;
	}

	const pathBin = whichBinary('redis-server');
	if (pathBin) return pathBin;

	const prefix = brewPrefix('redis');
	if (prefix && existsSync(join(prefix, 'bin', 'redis-server'))) {
		return join(prefix, 'bin', 'redis-server');
	}

	throw new Error('Could not find redis-server binary. Set REDIS_SERVER_BIN or install redis.');
}

export function discoverRedisCliBin() {
	if (process.env.REDIS_CLI_BIN && existsSync(process.env.REDIS_CLI_BIN)) {
		return process.env.REDIS_CLI_BIN;
	}
	const pathBin = whichBinary('redis-cli');
	if (pathBin) return pathBin;

	const prefix = brewPrefix('redis');
	if (prefix && existsSync(join(prefix, 'bin', 'redis-cli'))) {
		return join(prefix, 'bin', 'redis-cli');
	}
	return null;
}

export function isPortFree(port, host = '127.0.0.1') {
	return new Promise((resolvePromise) => {
		const server = net.createServer();
		server.unref();
		server.once('error', () => resolvePromise(false));
		server.once('listening', () => {
			server.close(() => resolvePromise(true));
		});
		server.listen(port, host);
	});
}

async function getFreePort() {
	return new Promise((resolvePromise, rejectPromise) => {
		const server = net.createServer();
		server.unref();
		server.once('error', rejectPromise);
		server.listen(0, '127.0.0.1', () => {
			const addr = server.address();
			if (addr == null || typeof addr === 'string') {
				server.close(() => rejectPromise(new Error('Failed to allocate ephemeral port')));
				return;
			}
			const { port } = addr;
			server.close(() => resolvePromise(port));
		});
	});
}

async function allocateHttpPortBundle() {
	const baseStart = 18000 + randomInt(0, 20000);
	for (let offset = 0; offset < 500; offset++) {
		const candidate = baseStart + offset;
		if ([candidate, candidate + 1, candidate + 1000].includes(15080)) continue;
		const [p0, p1, p1000] = await Promise.all([
			isPortFree(candidate),
			isPortFree(candidate + 1),
			isPortFree(candidate + 1000),
		]);
		if (p0 && p1 && p1000) return candidate;
	}
	throw new Error('Failed to allocate collision-free HTTP port bundle (P, P+1, P+1000)');
}

export async function allocatePorts() {
	const pgPort = await getFreePort();
	let redisPort = await getFreePort();
	while (redisPort === pgPort) {
		redisPort = await getFreePort();
	}
	let httpPort = await allocateHttpPortBundle();
	while ([pgPort, redisPort].some(p => [httpPort, httpPort + 1, httpPort + 1000].includes(p))) {
		httpPort = await allocateHttpPortBundle();
	}
	return { pgPort, redisPort, httpPort };
}

function isPidAlive(pid) {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

export async function terminatePid(pid, signal = 'SIGTERM', waitMs = 5000) {
	if (!isPidAlive(pid)) return;
	try {
		process.kill(pid, signal);
	} catch {
		return;
	}
	const deadline = Date.now() + waitMs;
	while (Date.now() < deadline) {
		if (!isPidAlive(pid)) return;
		await delay(100);
	}
	if (isPidAlive(pid)) {
		try {
			process.kill(pid, 'SIGKILL');
		} catch {
			// already dead
		}
	}
}

function safeRealpath(target) {
	try {
		return realpathSync(target);
	} catch {
		return target;
	}
}

export function scrubText(text, extraDirs = []) {
	if (typeof text !== 'string') return text;
	let out = text;
	const normalizedExtra = extraDirs.filter(Boolean).flatMap(dir => [
		[dir, '<TMP_RUN_DIR>'],
		[safeRealpath(dir), '<TMP_RUN_DIR>'],
	]);
	const replacements = [
		...normalizedExtra,
		[REPO_ROOT, '.'],
		[safeRealpath(REPO_ROOT), '.'],
		[os.tmpdir(), '<TMPDIR>'],
		[safeRealpath(os.tmpdir()), '<TMPDIR>'],
		[os.homedir(), '<HOME>'],
		[safeRealpath(os.homedir()), '<HOME>'],
	];
	// Sort longest first so nested directories scrub cleanly
	replacements.sort((a, b) => b[0].length - a[0].length);
	for (const [needle, repl] of replacements) {
		if (needle && needle.length > 1) {
			out = out.split(needle).join(repl);
		}
	}
	const homeUser = os.userInfo().username;
	if (homeUser && homeUser.length >= 4 && !['root', 'node', 'test', 'pari', 'admin', 'postgres'].includes(homeUser)) {
		out = out.split(homeUser).join('<USER>');
	}
	const host = os.hostname();
	if (host && host.length >= 4 && !['localhost'].includes(host)) {
		out = out.split(host).join('<HOST>');
	}
	const privateTmpPattern = new RegExp('/' + 'private' + '<' + 'TMPDIR' + '>[^\\s"\'`]*', 'g');
	out = out.replace(/\/private\/var\/folders\/[^\s"'`]+/g, '<TMPDIR>');
	out = out.replace(privateTmpPattern, '<TMPDIR>');
	out = out.replace(/\/Users\/[A-Za-z0-9._-]+/g, '<USER_HOME>');
	out = out.replace(/\/home\/[A-Za-z0-9._-]+/g, '<USER_HOME>');
	out = out.replace(/\/var\/folders\/[^\s"'`]+/g, '<TMPDIR>');
	out = out.replace(/\/opt\/homebrew\/[^\s"'`]+/g, '<BREW_PREFIX>');
	return out;
}

export function scrubPaths(value, extraDirs = []) {
	if (typeof value === 'string') return scrubText(value, extraDirs);
	if (Array.isArray(value)) return value.map(item => scrubPaths(item, extraDirs));
	if (value && typeof value === 'object') {
		const next = {};
		for (const [k, v] of Object.entries(value)) {
			next[k] = scrubPaths(v, extraDirs);
		}
		return next;
	}
	return value;
}

/**
 * Start an isolated PostgreSQL + Redis cluster in os.tmpdir() with a standalone config YAML.
 * Zero Docker, zero Meilisearch, zero edits to .config/*.
 */
export async function startIsolatedServices(options = {}) {
	const {
		prefix = 'misskey-pari-isolated-',
		urlMode = 'e2e',
		enableMastodonApi = true,
		setupPassword = 'isolated_setup_password',
	} = options;

	const pgBin = discoverPgBinDir();
	const initdbBin = join(pgBin, 'initdb');
	const pgCtlBin = join(pgBin, 'pg_ctl');
	const psqlBin = join(pgBin, 'psql');
	const pgIsReadyBin = join(pgBin, 'pg_isready');
	const redisServerBin = discoverRedisServerBin();

	const ports = await allocatePorts();
	const runDir = mkdtempSync(join(os.tmpdir(), prefix));
	const pgDataDir = join(runDir, 'pgdata');
	const pgSockDir = join(runDir, 'pgsock');
	const pgLogFile = join(runDir, 'postgres.log');
	const redisDir = join(runDir, 'redis');
	const redisLogFile = join(runDir, 'redis.log');
	const configPath = join(runDir, 'misskey.yml');
	const pidFile = join(runDir, 'misskey.pid');

	mkdirSync(pgSockDir, { recursive: true });
	mkdirSync(redisDir, { recursive: true });

	const cleanEnv = buildCompatibleEnv();

	// 1. Initialize and start isolated PostgreSQL cluster
	execFileSync(initdbBin, [
		'-D', pgDataDir,
		'-U', 'postgres',
		'--auth=trust',
		'--encoding=UTF8',
		'--locale=C',
		'--no-sync',
	], { stdio: 'pipe', env: cleanEnv });

	const pgOpts = `-h 127.0.0.1 -p ${ports.pgPort} -k ${pgSockDir} -c fsync=off -c synchronous_commit=off -c full_page_writes=off`;
	execFileSync(pgCtlBin, [
		'-D', pgDataDir,
		'-l', pgLogFile,
		'-o', pgOpts,
		'-w',
		'start',
	], { stdio: 'pipe', env: cleanEnv });

	const pgPidRaw = readFileSync(join(pgDataDir, 'postmaster.pid'), 'utf8').split('\n')[0]?.trim();
	const pgPid = Number(pgPidRaw);

	for (let i = 0; i < 40; i++) {
		try {
			execFileSync(pgIsReadyBin, ['-h', '127.0.0.1', '-p', String(ports.pgPort), '-U', 'postgres'], { stdio: 'ignore' });
			break;
		} catch {
			await delay(100);
		}
	}

	execFileSync(psqlBin, [
		'-h', '127.0.0.1',
		'-p', String(ports.pgPort),
		'-U', 'postgres',
		'-d', 'postgres',
		'-v', 'ON_ERROR_STOP=1',
		'-c', 'CREATE DATABASE "test-misskey";',
	], { stdio: 'pipe', env: cleanEnv });

	let pgroongaAvailable = false;
	try {
		const extCheck = execFileSync(psqlBin, [
			'-h', '127.0.0.1',
			'-p', String(ports.pgPort),
			'-U', 'postgres',
			'-d', 'test-misskey',
			'-tAc', "SELECT 1 FROM pg_available_extensions WHERE name = 'pgroonga'",
		], { encoding: 'utf8', env: cleanEnv }).trim();
		if (extCheck === '1') {
			execFileSync(psqlBin, [
				'-h', '127.0.0.1',
				'-p', String(ports.pgPort),
				'-U', 'postgres',
				'-d', 'test-misskey',
				'-v', 'ON_ERROR_STOP=1',
				'-c', 'CREATE EXTENSION IF NOT EXISTS pgroonga;',
			], { stdio: 'pipe', env: cleanEnv });
			pgroongaAvailable = true;
		}
	} catch {
		pgroongaAvailable = false;
	}

	// 2. Start isolated Redis server
	const redisProc = spawn(redisServerBin, [
		'--bind', '127.0.0.1',
		'--port', String(ports.redisPort),
		'--save', '',
		'--appendonly', 'no',
		'--dir', redisDir,
		'--logfile', redisLogFile,
	], {
		stdio: 'ignore',
		detached: true,
	});
	redisProc.unref();
	const redisPid = redisProc.pid;

	// Wait for Redis TCP readiness
	for (let i = 0; i < 50; i++) {
		const reachable = await new Promise((resolveReady) => {
			const socket = net.createConnection({ host: '127.0.0.1', port: ports.redisPort });
			socket.once('connect', () => {
				socket.write('*1\r\n$4\r\nPING\r\n');
			});
			socket.once('data', (chunk) => {
				socket.destroy();
				resolveReady(chunk.toString('utf8').includes('PONG'));
			});
			socket.once('error', () => {
				socket.destroy();
				resolveReady(false);
			});
		});
		if (reachable) break;
		await delay(100);
	}

	// 3. Write standalone YAML config (excluding Meilisearch)
	const publicUrl = urlMode === 'live' ? `http://127.0.0.1:${ports.httpPort}` : 'http://misskey.local';
	const yamlLines = [
		`url: '${publicUrl}'`,
		`setupPassword: '${setupPassword}'`,
		`port: ${ports.httpPort}`,
		`enableMastodonApi: ${enableMastodonApi ? 'true' : 'false'}`,
		`pidFile: '${pidFile}'`,
		'db:',
		'  host: 127.0.0.1',
		`  port: ${ports.pgPort}`,
		'  db: test-misskey',
		'  user: postgres',
		"  pass: ''",
		'redis:',
		'  host: 127.0.0.1',
		`  port: ${ports.redisPort}`,
		'id: aidx',
		'proxyRemoteFiles: true',
		'',
	].join('\n');
	writeFileSync(configPath, yamlLines, 'utf8');

	const databaseUrl = `postgresql://postgres@127.0.0.1:${ports.pgPort}/test-misskey`;
	let stopped = false;

	async function stop() {
		if (stopped) return;
		stopped = true;
		await terminatePid(redisPid);
		try {
			if (existsSync(join(pgDataDir, 'postmaster.pid'))) {
				execFileSync(pgCtlBin, ['-D', pgDataDir, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore', env: cleanEnv });
			}
		} catch {
			await terminatePid(pgPid);
		}
		rmSync(runDir, { recursive: true, force: true });
	}

	const onSignal = () => {
		void stop().finally(() => process.exit(1));
	};
	process.once('SIGINT', onSignal);
	process.once('SIGTERM', onSignal);

	return {
		runDir,
		configPath,
		ports,
		publicUrl,
		databaseUrl,
		pgroongaAvailable,
		pgBin,
		psqlBin,
		pids: {
			postgres: pgPid,
			redis: redisPid,
		},
		env: buildCompatibleEnv({
			MISSKEY_CONFIG_YML: configPath,
		}),
		stop: async () => {
			process.off('SIGINT', onSignal);
			process.off('SIGTERM', onSignal);
			await stop();
		},
	};
}
