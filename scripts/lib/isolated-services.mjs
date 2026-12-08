/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check

import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, openSync } from 'node:fs';
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

function brewPrefix(formula) {
	try {
		return execFileSync('brew', ['--prefix', formula], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
	} catch {
		return '';
	}
}

export function resolveNodeBin(version = '26.13.1') {
	if (process.env.MISSKEY_NODE_BIN && existsSync(process.env.MISSKEY_NODE_BIN)) {
		return process.env.MISSKEY_NODE_BIN;
	}
	const major = version.split('.')[0];
	if (process.version.startsWith(`v${major}.`)) {
		return dirname(process.execPath);
	}
	try {
		const dir = execFileSync('mise', ['where', `node@${version}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
		const binDir = join(dir, 'bin');
		if (existsSync(binDir)) return binDir;
	} catch {}
	const miseDefault = join(homedir(), '.local', 'share', 'mise', 'installs', 'node', version, 'bin');
	return existsSync(miseDefault) ? miseDefault : '';
}

function resolveTool(name, preferredDirs) {
	for (const dir of preferredDirs) {
		if (!dir) continue;
		const candidate = join(dir, name);
		if (existsSync(candidate)) return candidate;
	}
	return name;
}

const PG_PREFIX = process.env.MISSKEY_PG_BIN
	? ''
	: (process.env.HOMEBREW_PREFIX ? join(process.env.HOMEBREW_PREFIX, 'opt', 'postgresql@18', 'bin') : '');
const REDIS_PREFIX = process.env.MISSKEY_REDIS_BIN
	? ''
	: (process.env.HOMEBREW_PREFIX ? join(process.env.HOMEBREW_PREFIX, 'bin') : '');

const PG_BIN_DIR = process.env.MISSKEY_PG_BIN
	? [process.env.MISSKEY_PG_BIN]
	: [PG_PREFIX, (() => { const p = brewPrefix('postgresql@18'); return p ? join(p, 'bin') : ''; })()];
const REDIS_BIN_DIR = process.env.MISSKEY_REDIS_BIN
	? [process.env.MISSKEY_REDIS_BIN]
	: [REDIS_PREFIX, (() => { const p = brewPrefix('redis'); return p ? join(p, 'bin') : ''; })()];

export const TOOLS = {
	initdb: resolveTool('initdb', PG_BIN_DIR),
	pgCtl: resolveTool('pg_ctl', PG_BIN_DIR),
	postgres: resolveTool('postgres', PG_BIN_DIR),
	createdb: resolveTool('createdb', PG_BIN_DIR),
	pgIsReady: resolveTool('pg_isready', PG_BIN_DIR),
	psql: resolveTool('psql', PG_BIN_DIR),
	redisServer: resolveTool('redis-server', REDIS_BIN_DIR),
	redisCli: resolveTool('redis-cli', REDIS_BIN_DIR),
};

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
	const enablePgroonga = options.enablePgroonga ?? true;

	const pgdata = join(dir, 'pgdata');
	const pgsock = join(dir, 'pgsock');
	const redisDir = join(dir, 'redis');
	const logsDir = join(dir, 'logs');
	const pgLog = join(logsDir, 'postgres.log');
	const redisLog = join(logsDir, 'redis.log');
	const redisPidFile = join(redisDir, 'redis.pid');
	const configPath = join(dir, 'config.yml');
	const statePath = join(dir, 'state.json');

	await mkdir(pgsock, { recursive: true });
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
		pgsock,
		pgLog,
		pgPid: /** @type {number | null} */ (null),
		redisDir,
		redisLog,
		redisPidFile,
		redisPid: /** @type {number | null} */ (null),
		pgroongaEnabled: false,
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
				'# Isolated ephemeral test settings',
				"listen_addresses = '127.0.0.1'",
				`port = ${pgPort}`,
				`unix_socket_directories = '${pgsock.replaceAll("'", "''")}'`,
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
			'setupPassword: example_password_please_change_this_or_you_will_get_hacked',
			'',
			`port: ${httpPort}`,
			'enableMastodonApi: true',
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
 * @param {string | ReturnType<typeof startIsolatedServices> extends Promise<infer T> ? T : never} stateOrPath
 * @param {{ keepDir?: boolean }} [options]
 */
export async function stopIsolatedServices(stateOrPath, options = {}) {
	const state = typeof stateOrPath === 'string'
		? JSON.parse(await readFile(stateOrPath, 'utf8'))
		: stateOrPath;

	const errors = [];

	if (state.redisPid && isPidAlive(state.redisPid)) {
		try {
			process.kill(state.redisPid, 'SIGTERM');
			const exited = await waitForPidExit(state.redisPid, 5000);
			if (!exited && isPidAlive(state.redisPid)) {
				process.kill(state.redisPid, 'SIGKILL');
				await waitForPidExit(state.redisPid, 2000);
			}
		} catch (error) {
			errors.push(`redis stop: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	if (state.pgdata && existsSync(join(state.pgdata, 'postmaster.pid'))) {
		try {
			execFileSync(TOOLS.pgCtl, ['-D', state.pgdata, '-m', 'fast', '-w', '-t', '20', 'stop'], {
				stdio: ['ignore', 'pipe', 'pipe'],
			});
		} catch (error) {
			if (state.pgPid && isPidAlive(state.pgPid)) {
				try {
					process.kill(state.pgPid, 'SIGTERM');
					await waitForPidExit(state.pgPid, 5000);
				} catch {
					// ignore fallback failure
				}
			} else {
				errors.push(`pg stop: ${error instanceof Error ? error.message : String(error)}`);
			}
		}
	} else if (state.pgPid && isPidAlive(state.pgPid)) {
		try {
			process.kill(state.pgPid, 'SIGTERM');
			await waitForPidExit(state.pgPid, 5000);
		} catch (error) {
			errors.push(`pg pid stop: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	if (!options.keepDir && state.dir && existsSync(state.dir)) {
		await rm(state.dir, { recursive: true, force: true });
	}

	if (errors.length > 0) {
		throw new Error(`stopIsolatedServices encountered errors: ${errors.join('; ')}`);
	}
}

export function runPsql(state, sql, database = state.dbName) {
	return execFileSync(
		TOOLS.psql,
		['-h', '127.0.0.1', '-p', String(state.pgPort), '-U', 'postgres', '-d', database, '-v', 'ON_ERROR_STOP=1', '-tAc', sql],
		{ encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
	).trim();
}

export function checkServicesHealth(state) {
	let pgReady = false;
	let pgSelect1 = false;
	let redisPing = false;

	try {
		execFileSync(TOOLS.pgIsReady, ['-h', '127.0.0.1', '-p', String(state.pgPort), '-U', 'postgres'], {
			stdio: ['ignore', 'pipe', 'pipe'],
		});
		pgReady = true;
		pgSelect1 = runPsql(state, 'SELECT 1', 'postgres') === '1';
	} catch {
		pgReady = false;
		pgSelect1 = false;
	}

	try {
		redisPing = execFileSync(TOOLS.redisCli, ['-h', '127.0.0.1', '-p', String(state.redisPort), 'ping'], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
		}).trim() === 'PONG';
	} catch {
		redisPing = false;
	}

	return {
		pgAlive: state.pgPid ? isPidAlive(state.pgPid) : false,
		redisAlive: state.redisPid ? isPidAlive(state.redisPid) : false,
		pgReady,
		pgSelect1,
		redisPing,
	};
}

async function main() {
	const [command, ...rest] = process.argv.slice(2);
	if (command === 'start') {
		const { values } = parseArgs({
			args: rest,
			options: {
				'run-id': { type: 'string' },
				dir: { type: 'string' },
				url: { type: 'string' },
				'pg-port': { type: 'string' },
				'redis-port': { type: 'string' },
				'http-port': { type: 'string' },
			},
		});
		const state = await startIsolatedServices({
			runId: values['run-id'],
			dir: values.dir,
			url: values.url,
			pgPort: values['pg-port'] ? Number(values['pg-port']) : undefined,
			redisPort: values['redis-port'] ? Number(values['redis-port']) : undefined,
			httpPort: values['http-port'] ? Number(values['http-port']) : undefined,
		});
		process.stdout.write(JSON.stringify(state, null, 2) + '\n');
		return;
	}

	if (command === 'status') {
		const { values } = parseArgs({ args: rest, options: { state: { type: 'string' } } });
		if (!values.state) throw new Error('--state is required');
		const state = JSON.parse(await readFile(values.state, 'utf8'));
		process.stdout.write(JSON.stringify({ state, health: checkServicesHealth(state) }, null, 2) + '\n');
		return;
	}

	if (command === 'stop') {
		const { values } = parseArgs({
			args: rest,
			options: {
				state: { type: 'string' },
				'keep-dir': { type: 'boolean', default: false },
			},
		});
		if (!values.state) throw new Error('--state is required');
		await stopIsolatedServices(values.state, { keepDir: values['keep-dir'] });
		process.stdout.write('stopped\n');
		return;
	}

	console.error('usage: node scripts/lib/isolated-services.mjs <start|status|stop> [options]');
	process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((error) => {
		console.error(error);
		process.exitCode = 1;
	});
}
