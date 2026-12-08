/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check

import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, readdirSync } from 'node:fs';
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { homedir, hostname, tmpdir, userInfo } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export function readExpectedNodeVersion() {
	const nodeVersionFile = join(ROOT_DIR, '.node-version');
	if (existsSync(nodeVersionFile)) {
		const raw = readFileSync(nodeVersionFile, 'utf8').trim();
		if (raw) return raw;
	}
	return '26.13.1';
}

function findDirOnPath(binaryName, extraCheck) {
	const pathEntries = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
	for (const dir of pathEntries) {
		const candidate = join(dir, binaryName);
		if (!existsSync(candidate)) continue;
		if (!extraCheck || extraCheck(dir)) return dir;
	}
	return '';
}

function brewPrefix(formula) {
	try {
		return execFileSync('brew', ['--prefix', formula], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
		}).trim();
	} catch {
		return '';
	}
}

export function resolveNodeBin(version = readExpectedNodeVersion()) {
	if (process.env.MISSKEY_NODE_BIN && existsSync(process.env.MISSKEY_NODE_BIN)) {
		return process.env.MISSKEY_NODE_BIN;
	}
	const major = version.split('.')[0];
	if (process.version.startsWith(`v${major}.`)) {
		return dirname(process.execPath);
	}
	try {
		const dir = execFileSync('mise', ['where', `node@${version}`], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
		}).trim();
		const binDir = join(dir, 'bin');
		if (existsSync(binDir)) return binDir;
	} catch {}
	const pathDir = findDirOnPath('node', (dir) => {
		try {
			const out = execFileSync(join(dir, 'node'), ['-v'], {
				encoding: 'utf8',
				stdio: ['ignore', 'pipe', 'pipe'],
			}).trim();
			return out.startsWith(`v${major}.`);
		} catch {
			return false;
		}
	});
	if (pathDir) return pathDir;
	const miseDefault = join(homedir(), '.local', 'share', 'mise', 'installs', 'node', version, 'bin');
	return existsSync(miseDefault) ? miseDefault : '';
}

export function resolvePgBinDir() {
	if (process.env.MISSKEY_PG_BIN && existsSync(process.env.MISSKEY_PG_BIN)) {
		return process.env.MISSKEY_PG_BIN;
	}
	const onPath = findDirOnPath('postgres', (dir) =>
		existsSync(join(dir, 'initdb')) && existsSync(join(dir, 'pg_ctl')),
	);
	if (onPath) return onPath;

	const linuxBase = '/usr/lib/postgresql';
	if (existsSync(linuxBase)) {
		const versions = readdirSync(linuxBase)
			.filter((name) => /^\d+$/.test(name))
			.sort((a, b) => Number(b) - Number(a));
		for (const ver of versions) {
			const binDir = join(linuxBase, ver, 'bin');
			if (existsSync(join(binDir, 'postgres')) && existsSync(join(binDir, 'initdb'))) {
				return binDir;
			}
		}
	}

	const candidates = [];
	if (process.env.HOMEBREW_PREFIX) {
		for (const name of ['postgresql@18', 'postgresql@17', 'postgresql@16', 'postgresql@19', 'postgresql']) {
			candidates.push(join(process.env.HOMEBREW_PREFIX, 'opt', name, 'bin'));
		}
		candidates.push(join(process.env.HOMEBREW_PREFIX, 'bin'));
	}
	for (const formula of ['postgresql@18', 'postgresql@17', 'postgresql@16', 'postgresql']) {
		const prefix = brewPrefix(formula);
		if (prefix) candidates.push(join(prefix, 'bin'));
	}
	for (const dir of candidates) {
		if (existsSync(join(dir, 'postgres')) && existsSync(join(dir, 'initdb'))) {
			return dir;
		}
	}
	return '';
}

export function resolveRedisBinDir() {
	if (process.env.MISSKEY_REDIS_BIN && existsSync(process.env.MISSKEY_REDIS_BIN)) {
		return process.env.MISSKEY_REDIS_BIN;
	}
	const onPath = findDirOnPath('redis-server', (dir) => existsSync(join(dir, 'redis-cli')));
	if (onPath) return onPath;

	const candidates = [];
	if (process.env.HOMEBREW_PREFIX) {
		candidates.push(join(process.env.HOMEBREW_PREFIX, 'opt', 'redis', 'bin'));
		candidates.push(join(process.env.HOMEBREW_PREFIX, 'bin'));
	}
	const prefix = brewPrefix('redis');
	if (prefix) candidates.push(join(prefix, 'bin'));
	for (const dir of candidates) {
		if (existsSync(join(dir, 'redis-server')) && existsSync(join(dir, 'redis-cli'))) {
			return dir;
		}
	}
	return '';
}

function resolveTool(name, preferredDirs) {
	for (const dir of preferredDirs) {
		if (!dir) continue;
		const candidate = join(dir, name);
		if (existsSync(candidate)) return candidate;
	}
	return name;
}

const PG_BIN_DIR = resolvePgBinDir();
const REDIS_BIN_DIR = resolveRedisBinDir();

export const TOOLS = {
	initdb: resolveTool('initdb', [PG_BIN_DIR]),
	pgCtl: resolveTool('pg_ctl', [PG_BIN_DIR]),
	postgres: resolveTool('postgres', [PG_BIN_DIR]),
	createdb: resolveTool('createdb', [PG_BIN_DIR]),
	pgIsReady: resolveTool('pg_isready', [PG_BIN_DIR]),
	psql: resolveTool('psql', [PG_BIN_DIR]),
	redisServer: resolveTool('redis-server', [REDIS_BIN_DIR]),
	redisCli: resolveTool('redis-cli', [REDIS_BIN_DIR]),
};

/**
 * Normalize version output so committed metadata contains portable versions
 * without host vendor/packager/build suffixes.
 * @param {'postgres' | 'redis' | 'ffprobe' | 'java'} kind
 * @param {string} raw
 * @returns {string}
 */
export function normalizeToolVersion(kind, raw) {
	const text = (raw ?? '').trim();
	if (!text) return 'unavailable';
	if (kind === 'postgres') {
		const m = text.match(/PostgreSQL\)\s*([0-9]+(?:\.[0-9]+)*)/i) ?? text.match(/([0-9]+(?:\.[0-9]+)+)/);
		return m ? `PostgreSQL ${m[1]}` : 'PostgreSQL';
	}
	if (kind === 'redis') {
		const m = text.match(/v=([0-9]+(?:\.[0-9]+)*)/);
		return m ? `Redis ${m[1]}` : 'Redis';
	}
	if (kind === 'ffprobe') {
		const m = text.match(/ffprobe version\s+([^\s]+)/i);
		return m ? `ffprobe ${m[1]}` : 'ffprobe';
	}
	if (kind === 'java') {
		const m = text.match(/version\s+"([^"]+)"/);
		return m ? `Java ${m[1]}` : 'Java';
	}
	return text;
}

/**
 * Scrub host-specific paths, temp roots, home dir, and machine hostname from text.
 * @param {string} text
 * @param {string[]} [extraRoots]
 * @returns {string}
 */
export function sanitizeHostText(text, extraRoots = []) {
	if (typeof text !== 'string' || text === '') return text;
	const sysTmp = tmpdir().replace(/\/+$/, '');
	const home = homedir().replace(/\/+$/, '');
	const host = hostname();
	const shortHost = host.split('.')[0];
	const safeNames = new Set(['misskey', 'develop', 'node', 'postgres', 'redis', 'root', 'localhost', 'runner', 'admin']);
	const user = userInfo().username;
	let out = text
		.replaceAll(ROOT_DIR, '.')
		.replaceAll(`/private${sysTmp}`, '.')
		.replaceAll(sysTmp, '.')
		.replaceAll(home, '~');
	for (const root of extraRoots) {
		if (!root) continue;
		const clean = root.replace(/\/+$/, '');
		out = out.replaceAll(`/private${clean}`, '.').replaceAll(clean, '.');
	}
	for (const candidate of [host, shortHost]) {
		if (!candidate || candidate.length < 4 || safeNames.has(candidate.toLowerCase())) continue;
		out = out.replaceAll(new RegExp(candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '<host>');
	}
	if (user && user.length >= 4 && !safeNames.has(user.toLowerCase())) {
		out = out.replaceAll(new RegExp(`([/\\\\])${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[/\\\\\\s"':]|$)`, 'g'), '$1<user>');
	}
	return out;
}

/**
 * @param {string} host
 * @param {number} port
 * @returns {Promise<number>}
 */
function bindPort(host, port) {
	return new Promise((resolvePort, reject) => {
		const server = net.createServer();
		server.unref();
		server.once('error', reject);
		server.listen(port, host, () => {
			const addr = server.address();
			const bound = typeof addr === 'object' && addr !== null ? addr.port : 0;
			server.close((err) => (err ? reject(err) : resolvePort(bound)));
		});
	});
}

/**
 * @param {string} [host]
 * @returns {Promise<number>}
 */
export async function findFreePort(host = '127.0.0.1') {
	return bindPort(host, 0);
}

/**
 * Allocate a port `p` where both `p` and `p + offset` are free (for test-server controller at `port + 1000`).
 * @param {string} [host]
 * @param {number} [offset]
 * @returns {Promise<number>}
 */
export async function findFreePortPair(host = '127.0.0.1', offset = 1000) {
	for (let attempt = 0; attempt < 64; attempt++) {
		const primary = await bindPort(host, 0);
		const secondary = primary + offset;
		if (secondary > 65535) continue;
		try {
			await bindPort(host, secondary);
			return primary;
		} catch {
			// retry another ephemeral port
		}
	}
	throw new Error(`Unable to allocate free port pair with offset ${offset}`);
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

async function waitForPidExit(pid, timeoutMs = 5000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (!isPidAlive(pid)) return true;
		await delay(50);
	}
	return !isPidAlive(pid);
}

/**
 * Start isolated ephemeral PostgreSQL + Redis services (without Meilisearch).
 * @param {object} [options]
 * @param {string} [options.runId]
 * @param {string} [options.dir]
 * @param {number} [options.pgPort]
 * @param {number} [options.redisPort]
 * @param {number} [options.httpPort]
 * @param {string} [options.url]
 * @param {string} [options.dbName]
 * @param {boolean} [options.enablePgroonga]
 */
export async function startIsolatedServices(options = {}) {
	const runId = options.runId ?? `${Date.now()}-${process.pid}`;
	const dir = resolve(options.dir ?? join(tmpdir(), `misskey-isolated-${runId}`));
	const dbName = options.dbName ?? 'test-misskey';
	const pgPort = options.pgPort ?? (await findFreePort('127.0.0.1'));
	const redisPort = options.redisPort ?? (await findFreePort('127.0.0.1'));
	const httpPort = options.httpPort ?? (await findFreePortPair('127.0.0.1', 1000));
	const url = options.url ?? 'http://misskey.local';
	const enablePgroonga = options.enablePgroonga ?? false;

	const pgdata = join(dir, 'pgdata');
	const redisDir = join(dir, 'redis');
	const logsDir = join(dir, 'logs');
	const pgLog = join(logsDir, 'postgres.log');
	const redisLog = join(logsDir, 'redis.log');
	const redisPidFile = join(redisDir, 'redis.pid');
	const configPath = join(dir, 'config.yml');
	const statePath = join(dir, 'state.json');

	await mkdir(redisDir, { recursive: true });
	await mkdir(logsDir, { recursive: true });

	const state = {
		runId,
		dir,
		dbName,
		pgPort,
		redisPort,
		httpPort,
		url,
		configPath,
		statePath,
		pgdata,
		pgLog,
		pgPid: /** @type {number | null} */ (null),
		redisDir,
		redisLog,
		redisPidFile,
		redisPid: /** @type {number | null} */ (null),
		pgroongaEnabled: false,
		meilisearchEnabled: false,
		startedAt: new Date().toISOString(),
	};

	try {
		execFileSync(
			TOOLS.initdb,
			['-D', pgdata, '-U', 'postgres', '--auth=trust', '--encoding=UTF8', '--locale=C'],
			{ stdio: ['ignore', 'pipe', 'pipe'] },
		);

		await appendFile(
			join(pgdata, 'postgresql.conf'),
			[
				'',
				'# Isolated ephemeral test settings (TCP loopback only, avoids socket path length limits)',
				"listen_addresses = '127.0.0.1'",
				`port = ${pgPort}`,
				"unix_socket_directories = ''",
				'fsync = off',
				'synchronous_commit = off',
				'full_page_writes = off',
				'max_connections = 100',
				'',
			].join('\n'),
			'utf8',
		);

		execFileSync(
			TOOLS.pgCtl,
			['-D', pgdata, '-l', pgLog, '-w', '-t', '30', 'start'],
			{ stdio: ['ignore', 'pipe', 'pipe'] },
		);

		const postmasterPidRaw = await readFile(join(pgdata, 'postmaster.pid'), 'utf8');
		state.pgPid = Number.parseInt(postmasterPidRaw.split('\n')[0] ?? '', 10) || null;

		const pgReadyDeadline = Date.now() + 15000;
		let pgReady = false;
		while (Date.now() < pgReadyDeadline) {
			try {
				execFileSync(TOOLS.pgIsReady, ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres'], {
					stdio: ['ignore', 'pipe', 'pipe'],
				});
				const probe = execFileSync(
					TOOLS.psql,
					['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', '-d', 'postgres', '-tAc', 'SELECT 1'],
					{ encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
				).trim();
				if (probe === '1') {
					pgReady = true;
					break;
				}
			} catch {
				// wait for postgres readiness
			}
			await delay(100);
		}
		if (!pgReady) throw new Error(`Isolated PostgreSQL failed readiness check on port ${pgPort}`);

		execFileSync(TOOLS.createdb, ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', dbName], {
			stdio: ['ignore', 'pipe', 'pipe'],
		});

		if (enablePgroonga) {
			execFileSync(
				TOOLS.psql,
				['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', '-d', dbName, '-v', 'ON_ERROR_STOP=1', '-c', 'CREATE EXTENSION IF NOT EXISTS pgroonga;'],
				{ stdio: ['ignore', 'pipe', 'pipe'] },
			);
			state.pgroongaEnabled = true;
		}

		const redisLogFd = openSync(redisLog, 'a');
		let redisChild;
		try {
			redisChild = spawn(
				TOOLS.redisServer,
				[
					'--port', String(redisPort),
					'--bind', '127.0.0.1',
					'--dir', redisDir,
					'--save', '',
					'--appendonly', 'no',
					'--pidfile', redisPidFile,
				],
				{
					detached: true,
					stdio: ['ignore', redisLogFd, redisLogFd],
				},
			);
			redisChild.unref();
		} finally {
			closeSync(redisLogFd);
		}

		state.redisPid = redisChild.pid ?? null;
		if (!state.redisPid) throw new Error('Failed to obtain Redis PID');

		const redisDeadline = Date.now() + 10000;
		let redisReady = false;
		while (Date.now() < redisDeadline) {
			try {
				const pong = execFileSync(TOOLS.redisCli, ['-h', '127.0.0.1', '-p', String(redisPort), 'ping'], {
					encoding: 'utf8',
					stdio: ['ignore', 'pipe', 'pipe'],
				}).trim();
				if (pong === 'PONG') {
					redisReady = true;
					break;
				}
			} catch {
				// wait for redis readiness
			}
			await delay(100);
		}
		if (!redisReady) throw new Error(`Isolated Redis failed readiness check on port ${redisPort}`);

		const configYml = [
			`url: '${url}'`,
			'',
			'setupPassword: misskey-verify-setup-password',
			'',
			`port: ${httpPort}`,
			'',
			'db:',
			'  host: 127.0.0.1',
			`  port: ${pgPort}`,
			`  db: ${dbName}`,
			'  user: postgres',
			"  pass: ''",
			'redis:',
			'  host: 127.0.0.1',
			`  port: ${redisPort}`,
			'id: aidx',
			'',
			'proxyRemoteFiles: true',
			'',
		].join('\n');

		await writeFile(configPath, configYml, 'utf8');
		await writeFile(statePath, JSON.stringify(state, null, 2) + '\n', 'utf8');
		return state;
	} catch (error) {
		await stopIsolatedServices(state, { keepDir: true }).catch(() => {});
		throw error;
	}
}

/**
 * @param {string | Awaited<ReturnType<typeof startIsolatedServices>>} stateOrPath
 * @param {{ keepDir?: boolean }} [options]
 */
export async function stopIsolatedServices(stateOrPath, options = {}) {
	const state = typeof stateOrPath === 'string'
		? JSON.parse(await readFile(stateOrPath, 'utf8'))
		: stateOrPath;

	const errors = [];

	if (state.redisPid && isPidAlive(state.redisPid)) {
		try {
			try {
				execFileSync(TOOLS.redisCli, ['-h', '127.0.0.1', '-p', String(state.redisPort), 'shutdown', 'nosave'], {
					stdio: ['ignore', 'pipe', 'pipe'],
				});
			} catch {
				process.kill(state.redisPid, 'SIGTERM');
			}
			const exited = await waitForPidExit(state.redisPid, 5000);
			if (!exited && isPidAlive(state.redisPid)) {
				process.kill(state.redisPid, 'SIGKILL');
				await waitForPidExit(state.redisPid, 2000);
			}
		} catch (error) {
			errors.push(`redis stop error: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	if (state.pgdata && existsSync(state.pgdata)) {
		try {
			if (state.pgPid && isPidAlive(state.pgPid)) {
				execFileSync(TOOLS.pgCtl, ['-D', state.pgdata, '-m', 'fast', '-w', '-t', '15', 'stop'], {
					stdio: ['ignore', 'pipe', 'pipe'],
				});
			}
		} catch (error) {
			if (state.pgPid && isPidAlive(state.pgPid)) {
				try {
					process.kill(state.pgPid, 'SIGTERM');
					const exited = await waitForPidExit(state.pgPid, 5000);
					if (!exited && isPidAlive(state.pgPid)) {
						process.kill(state.pgPid, 'SIGKILL');
						await waitForPidExit(state.pgPid, 2000);
					}
				} catch (killErr) {
					errors.push(`postgres stop error: ${killErr instanceof Error ? killErr.message : String(killErr)}`);
				}
			} else {
				errors.push(`pg_ctl stop warning: ${error instanceof Error ? error.message : String(error)}`);
			}
		}
	}

	if (!options.keepDir && state.dir && existsSync(state.dir)) {
		await rm(state.dir, { recursive: true, force: true });
	}

	if (errors.length > 0) {
		throw new Error(errors.join('; '));
	}
}

/**
 * @param {Awaited<ReturnType<typeof startIsolatedServices>>} state
 */
export function checkServicesHealth(state) {
	const pgAlive = state.pgPid ? isPidAlive(state.pgPid) : false;
	const redisAlive = state.redisPid ? isPidAlive(state.redisPid) : false;

	let pgSelect1 = false;
	if (pgAlive) {
		try {
			const res = execFileSync(
				TOOLS.psql,
				['-h', '127.0.0.1', '-p', String(state.pgPort), '-U', 'postgres', '-d', state.dbName, '-tAc', 'SELECT 1'],
				{ encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
			).trim();
			pgSelect1 = res === '1';
		} catch {}
	}

	let redisPing = false;
	if (redisAlive) {
		try {
			const pong = execFileSync(TOOLS.redisCli, ['-h', '127.0.0.1', '-p', String(state.redisPort), 'ping'], {
				encoding: 'utf8',
				stdio: ['ignore', 'pipe', 'pipe'],
			}).trim();
			redisPing = pong === 'PONG';
		} catch {}
	}

	return {
		pgAlive,
		redisAlive,
		pgSelect1,
		redisPing,
		healthy: pgAlive && redisAlive && pgSelect1 && redisPing,
	};
}

/**
 * @param {Awaited<ReturnType<typeof startIsolatedServices>>} state
 * @param {string} sql
 * @returns {string}
 */
export function runPsql(state, sql) {
	return execFileSync(
		TOOLS.psql,
		['-h', '127.0.0.1', '-p', String(state.pgPort), '-U', 'postgres', '-d', state.dbName, '-v', 'ON_ERROR_STOP=1', '-tAc', sql],
		{ encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
	).trim();
}

async function main() {
	const [subcommand, ...rest] = process.argv.slice(2);
	if (subcommand === 'start') {
		const { values } = parseArgs({
			args: rest,
			options: {
				'run-id': { type: 'string' },
				dir: { type: 'string' },
				'http-port': { type: 'string' },
				url: { type: 'string' },
				'enable-pgroonga': { type: 'boolean', default: false },
			},
		});
		const state = await startIsolatedServices({
			runId: values['run-id'],
			dir: values.dir,
			httpPort: values['http-port'] ? Number(values['http-port']) : undefined,
			url: values.url,
			enablePgroonga: values['enable-pgroonga'],
		});
		process.stdout.write(JSON.stringify(state, null, 2) + '\n');
		return;
	}

	if (subcommand === 'stop') {
		const { values } = parseArgs({
			args: rest,
			options: {
				state: { type: 'string' },
				'keep-dir': { type: 'boolean', default: false },
			},
		});
		if (!values.state) throw new Error('--state <path> is required');
		await stopIsolatedServices(values.state, { keepDir: values['keep-dir'] });
		process.stdout.write(JSON.stringify({ stopped: true }) + '\n');
		return;
	}

	if (subcommand === 'health') {
		const { values } = parseArgs({
			args: rest,
			options: {
				state: { type: 'string' },
			},
		});
		if (!values.state) throw new Error('--state <path> is required');
		const state = JSON.parse(await readFile(values.state, 'utf8'));
		const health = checkServicesHealth(state);
		process.stdout.write(JSON.stringify(health, null, 2) + '\n');
		if (!health.healthy) process.exitCode = 1;
		return;
	}

	console.error('usage: node scripts/lib/isolated-services.mjs <start|stop|health> [options]');
	process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((error) => {
		console.error(error);
		process.exitCode = 1;
	});
}
