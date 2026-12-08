#!/usr/bin/env node
/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check

import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
	REPO_ROOT,
	buildCompatibleEnv,
	discoverPgBinDir,
	resolveCompatibleNodeBinDir,
	scrubPaths,
	startIsolatedServices,
	terminatePid,
} from '../../../../scripts/lib/isolated-services.mjs';

const requireBackend = createRequire(resolve(REPO_ROOT, 'packages/backend/package.json'));
const WebSocket = requireBackend('ws');

const SECRET_KEYS = new Set([
	'token',
	'access_token',
	'client_secret',
	'password',
	'setupPassword',
	'secret',
	'authorization',
	'cookie',
]);

function redactSecrets(value) {
	if (Array.isArray(value)) return value.map(redactSecrets);
	if (value && typeof value === 'object') {
		const next = {};
		for (const [k, v] of Object.entries(value)) {
			if (SECRET_KEYS.has(k) && typeof v === 'string' && v.length > 0) {
				next[k] = `<REDACTED_${k.toUpperCase()}>`;
			} else {
				next[k] = redactSecrets(v);
			}
		}
		return next;
	}
	return value;
}

function sanitizeRunId(raw) {
	const id = (raw ?? 'default').trim();
	if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
		throw new Error(`Invalid --run-id "${id}": use 1-64 alphanumeric, hyphen, or underscore characters.`);
	}
	return id;
}

function getControlDir(runId) {
	return join(os.tmpdir(), `misskey-verify-${runId}`);
}

function getStatePath(runId) {
	return join(getControlDir(runId), 'state.json');
}

function readState(runId) {
	const statePath = getStatePath(runId);
	if (!existsSync(statePath)) {
		throw new Error(`No verification instance found for run-id "${runId}". Run "launch" first.`);
	}
	return JSON.parse(readFileSync(statePath, 'utf8'));
}

function writeState(runId, state) {
	const dir = getControlDir(runId);
	mkdirSync(dir, { recursive: true });
	writeFileSync(getStatePath(runId), JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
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

function saveEvidence(relPath, payload, state) {
	if (!relPath) return;
	const absPath = resolve(REPO_ROOT, relPath);
	mkdirSync(dirname(absPath), { recursive: true });
	const extraDirs = state ? [state.svcRunDir, state.controlDir].filter(Boolean) : [];
	const cleaned = scrubPaths(redactSecrets(payload), extraDirs);
	writeFileSync(absPath, JSON.stringify(cleaned, null, 2) + '\n', 'utf8');
}

function getByPath(obj, dotPath) {
	if (!dotPath) return obj;
	let cur = obj;
	for (const seg of dotPath.split('.')) {
		if (cur == null || typeof cur !== 'object') return undefined;
		cur = cur[seg];
	}
	return cur;
}

function parseFlags(args) {
	const positionals = [];
	const flags = {};
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (!arg.startsWith('--')) {
			positionals.push(arg);
			continue;
		}
		const eq = arg.indexOf('=');
		if (eq !== -1) {
			flags[arg.slice(2, eq)] = arg.slice(eq + 1);
			continue;
		}
		const key = arg.slice(2);
		const next = args[i + 1];
		if (next === undefined || next.startsWith('--')) {
			flags[key] = true;
		} else {
			flags[key] = next;
			i += 1;
		}
	}
	return { positionals, flags };
}

async function cmdLaunch(flags) {
	const runId = sanitizeRunId(typeof flags['run-id'] === 'string' ? flags['run-id'] : 'default');
	const controlDir = getControlDir(runId);
	const statePath = getStatePath(runId);
	if (existsSync(statePath)) {
		const existing = JSON.parse(readFileSync(statePath, 'utf8'));
		if (isPidAlive(existing.pids?.server) || isPidAlive(existing.pids?.postgres) || isPidAlive(existing.pids?.redis)) {
			throw new Error(`Verification instance "${runId}" already exists with active PIDs. Run "cleanup --run-id ${runId}" first.`);
		}
	}

	const adminUser = typeof flags['admin-user'] === 'string' ? flags['admin-user'] : 'verify_admin';
	const adminPass = typeof flags['admin-pass'] === 'string' ? flags['admin-pass'] : 'verify-admin-pass-123';
	const setupPassword = `setup-${runId}-${Date.now()}`;

	const builtEntry = resolve(REPO_ROOT, 'packages', 'backend', 'built', 'entry.js');
	if (!existsSync(builtEntry)) {
		throw new Error('packages/backend/built/entry.js is missing. Run "pnpm build-pre && pnpm --filter backend... build" first.');
	}

	mkdirSync(controlDir, { recursive: true });
	const svc = await startIsolatedServices({
		prefix: `misskey-verify-svc-${runId}-`,
		urlMode: 'live',
		enableMastodonApi: true,
		setupPassword,
	});

	let serverPid = null;
	try {
		execFileSync('pnpm', ['--filter', 'backend', 'migrate'], {
			cwd: REPO_ROOT,
			env: { ...svc.env, NODE_ENV: 'production' },
			stdio: 'pipe',
		});

		const serverLog = join(controlDir, 'server.log');
		const logFd = openSync(serverLog, 'a');
		const nodeBin = join(resolveCompatibleNodeBinDir(REPO_ROOT), 'node');
		const serverProc = spawn(nodeBin, ['packages/backend/built/entry.js'], {
			cwd: REPO_ROOT,
			env: {
				...svc.env,
				NODE_ENV: 'production',
				MK_DISABLE_CLUSTERING: '1',
			},
			stdio: ['ignore', logFd, logFd],
			detached: true,
		});
		closeSync(logFd);
		serverProc.unref();
		serverPid = serverProc.pid;

		const baseUrl = `http://127.0.0.1:${svc.ports.httpPort}`;
		let ready = false;
		for (let i = 0; i < 120; i++) {
			if (!isPidAlive(serverPid)) {
				const tail = existsSync(serverLog) ? readFileSync(serverLog, 'utf8').slice(-2000) : '';
				throw new Error(`Misskey server exited prematurely during launch.\n${tail}`);
			}
			try {
				const [healthRes, metaRes] = await Promise.all([
					fetch(`${baseUrl}/healthz`),
					fetch(`${baseUrl}/api/meta`, {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({ detail: false }),
					}),
				]);
				if (healthRes.status === 200 && metaRes.status === 200) {
					ready = true;
					break;
				}
			} catch {
				// wait for listen
			}
			await delay(500);
		}
		if (!ready) {
			throw new Error('Timed out waiting for Misskey server /healthz and /api/meta readiness.');
		}

		// Initialize root admin account via public admin/accounts/create setup endpoint
		const adminRes = await fetch(`${baseUrl}/api/admin/accounts/create`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				username: adminUser,
				password: adminPass,
				setupPassword,
			}),
		});
		const adminBody = await adminRes.json();
		if (adminRes.status !== 200 || typeof adminBody.token !== 'string') {
			throw new Error(`Failed to bootstrap initial admin account (${adminRes.status}): ${JSON.stringify(adminBody)}`);
		}

		const pkgVersion = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8')).version;
		const state = {
			runId,
			controlDir,
			svcRunDir: svc.runDir,
			configPath: svc.configPath,
			pgBin: svc.pgBin,
			psqlBin: svc.psqlBin,
			pgDataDir: join(svc.runDir, 'pgdata'),
			baseUrl,
			wsUrl: `ws://127.0.0.1:${svc.ports.httpPort}`,
			ports: svc.ports,
			pgroongaAvailable: svc.pgroongaAvailable,
			expectedVersion: pkgVersion,
			pids: {
				server: serverPid,
				postgres: svc.pids.postgres,
				redis: svc.pids.redis,
			},
			tokens: {
				admin: adminBody.token,
			},
			adminUserId: adminBody.id,
		};
		writeState(runId, state);

		const proof = {
			schemaVersion: 1,
			runId,
			expectedVersion: pkgVersion,
			pgroongaAvailable: svc.pgroongaAvailable,
			meilisearchConfigured: false,
			adminUser: {
				id: adminBody.id,
				username: adminBody.username,
				isAdmin: adminBody.isAdmin,
			},
			readyEndpoints: {
				healthz: 200,
				meta: 200,
			},
		};
		saveEvidence(typeof flags.save === 'string' ? flags.save : null, proof, state);
		console.log(JSON.stringify(proof, null, 2));
	} catch (error) {
		if (serverPid) await terminatePid(serverPid);
		await svc.stop();
		rmSync(controlDir, { recursive: true, force: true });
		throw error;
	}
}

async function cmdDoctor(flags) {
	const runId = sanitizeRunId(typeof flags['run-id'] === 'string' ? flags['run-id'] : 'default');
	const state = readState(runId);

	const pidAlive = {
		server: isPidAlive(state.pids?.server),
		postgres: isPidAlive(state.pids?.postgres),
		redis: isPidAlive(state.pids?.redis),
	};

	const [healthRes, metaRes, mastoRes] = await Promise.all([
		fetch(`${state.baseUrl}/healthz`),
		fetch(`${state.baseUrl}/api/meta`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ detail: false }),
		}),
		fetch(`${state.baseUrl}/api/v1/instance`),
	]);
	const metaJson = metaRes.status === 200 ? await metaRes.json() : null;
	const mastoJson = mastoRes.status === 200 ? await mastoRes.json() : null;

	const pgSelect = execFileSync(state.psqlBin, [
		'-h', '127.0.0.1',
		'-p', String(state.ports.pgPort),
		'-U', 'postgres',
		'-d', 'test-misskey',
		'-tAc', 'SELECT 1',
	], { encoding: 'utf8', env: buildCompatibleEnv() }).trim();

	const redisPong = await new Promise((resolvePong) => {
		const sock = net.createConnection({ host: '127.0.0.1', port: state.ports.redisPort });
		sock.once('connect', () => sock.write('*1\r\n$4\r\nPING\r\n'));
		sock.once('data', buf => {
			sock.destroy();
			resolvePong(buf.toString('utf8').includes('PONG'));
		});
		sock.once('error', () => {
			sock.destroy();
			resolvePong(false);
		});
	});

	const healthy =
		pidAlive.server &&
		pidAlive.postgres &&
		pidAlive.redis &&
		healthRes.status === 200 &&
		metaRes.status === 200 &&
		metaJson?.version === state.expectedVersion &&
		mastoRes.status === 200 &&
		pgSelect === '1' &&
		redisPong;

	const report = {
		schemaVersion: 1,
		runId,
		healthy,
		pidAlive,
		healthzStatus: healthRes.status,
		metaVersion: metaJson?.version ?? null,
		expectedVersion: state.expectedVersion,
		mastodonInstanceStatus: mastoRes.status,
		mastodonReportedVersion: mastoJson?.version ?? null,
		postgresOk: pgSelect === '1',
		redisOk: redisPong,
		pgroongaAvailable: state.pgroongaAvailable,
		meilisearchConfigured: false,
	};

	saveEvidence(typeof flags.save === 'string' ? flags.save : null, report, state);
	console.log(JSON.stringify(report, null, 2));
	if (!healthy) process.exit(1);
}

async function cmdApi(positionals, flags) {
	const runId = sanitizeRunId(typeof flags['run-id'] === 'string' ? flags['run-id'] : 'default');
	const state = readState(runId);
	const rawTarget = positionals[0];
	if (!rawTarget) throw new Error('Usage: control-backend.mjs api <endpoint-or-path> [options]');

	const path = rawTarget.startsWith('/') ? rawTarget : `/api/${rawTarget}`;
	const method = (typeof flags.method === 'string' ? flags.method : 'POST').toUpperCase();
	const headers = {};

	if (typeof flags.header === 'string') {
		const idx = flags.header.indexOf(':');
		if (idx > 0) headers[flags.header.slice(0, idx).trim()] = flags.header.slice(idx + 1).trim();
	}
	if (typeof flags.headers === 'string') {
		Object.assign(headers, JSON.parse(flags.headers));
	}

	let token = typeof flags.token === 'string' ? flags.token : undefined;
	if (!token && typeof flags['token-alias'] === 'string') {
		token = state.tokens?.[flags['token-alias']];
		if (!token) throw new Error(`Unknown --token-alias "${flags['token-alias']}"`);
	}

	let body;
	if (typeof flags.form === 'string') {
		headers['Content-Type'] = 'application/x-www-form-urlencoded';
		body = flags.form;
		if (token) headers.Authorization = `Bearer ${token}`;
	} else if (method !== 'GET' && method !== 'HEAD') {
		const rawJson = typeof flags.json === 'string'
			? flags.json.replace(/\{\{token:([A-Za-z0-9_-]+)\}\}/g, (_m, alias) => {
				const resolved = state.tokens?.[alias];
				if (!resolved) throw new Error(`Unknown token alias in JSON payload: "${alias}"`);
				return resolved;
			})
			: '{}';
		const parsedJson = JSON.parse(rawJson);
		if (token) {
			if (flags.bearer || path.startsWith('/api/v1/') || path.startsWith('/api/v2/') || path.startsWith('/oauth/')) {
				headers.Authorization = `Bearer ${token}`;
			} else if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson) && parsedJson.i === undefined) {
				parsedJson.i = token;
			}
		}
		headers['Content-Type'] = 'application/json';
		body = JSON.stringify(parsedJson);
	} else if (token) {
		headers.Authorization = `Bearer ${token}`;
	}

	const res = await fetch(`${state.baseUrl}${path}`, {
		method,
		headers,
		body,
		redirect: 'manual',
	});

	const contentType = res.headers.get('content-type') ?? '';
	const text = await res.text();
	let parsedBody = text;
	if (contentType.includes('application/json')) {
		try {
			parsedBody = JSON.parse(text);
		} catch {
			parsedBody = text;
		}
	}

	if (typeof flags['save-token'] === 'string' && parsedBody && typeof parsedBody === 'object') {
		const [alias, jsonPath = 'token'] = flags['save-token'].split(':');
		const extracted = getByPath(parsedBody, jsonPath);
		if (typeof extracted !== 'string' || !extracted) {
			throw new Error(`--save-token failed: path "${jsonPath}" did not resolve to a string in response.`);
		}
		state.tokens ??= {};
		state.tokens[alias] = extracted;
		writeState(runId, state);
	}

	const result = {
		method,
		path,
		status: res.status,
		location: res.headers.get('location')
			? res.headers.get('location').replace(state.baseUrl, 'http://<LIVE_BACKEND>').replace(/([?&](?:code|token)=)[^&]+/gi, '$1<REDACTED>')
			: null,
		body: parsedBody,
	};

	saveEvidence(typeof flags.save === 'string' ? flags.save : null, result, state);
	const stdoutResult = scrubPaths(redactSecrets(result), [state.svcRunDir, state.controlDir]);
	console.log(JSON.stringify(stdoutResult, null, 2));

	if (typeof flags['expect-status'] === 'string') {
		const expected = flags['expect-status'].split(',').map(Number);
		if (!expected.includes(res.status)) {
			throw new Error(`${method} ${path} expected status ${expected.join('|')}, got ${res.status}`);
		}
	}
}

async function cmdWs(flags) {
	const runId = sanitizeRunId(typeof flags['run-id'] === 'string' ? flags['run-id'] : 'default');
	const state = readState(runId);

	let token = typeof flags.token === 'string' ? flags.token : undefined;
	if (!token && typeof flags['token-alias'] === 'string') {
		token = state.tokens?.[flags['token-alias']];
		if (!token) throw new Error(`Unknown --token-alias "${flags['token-alias']}"`);
	}

	const wsPath = typeof flags.path === 'string' ? flags.path : '/streaming';
	const url = new URL(wsPath, state.wsUrl);
	if (token && !flags.bearer) url.searchParams.set('i', token);

	const headers = {};
	if (token && flags.bearer) headers.Authorization = `Bearer ${token}`;

	const ws = new WebSocket(url.toString(), { headers });
	const events = [];
	let closed = false;
	let closeCode = null;

	ws.on('error', () => {});
	ws.on('close', code => {
		closed = true;
		closeCode = code;
	});
	ws.on('message', buf => {
		try {
			events.push(JSON.parse(buf.toString('utf8')));
		} catch {
			events.push(buf.toString('utf8'));
		}
	});

	await new Promise((resolveOpen, rejectOpen) => {
		ws.once('open', () => resolveOpen());
		ws.once('unexpected-response', (_req, res) => rejectOpen(new Error(`WS unexpected response ${res.statusCode}`)));
		ws.once('error', rejectOpen);
	});

	const channel = typeof flags.channel === 'string' ? flags.channel : null;
	if (channel) {
		ws.send(JSON.stringify({
			type: 'connect',
			body: { channel, id: 'verify-ch', pong: true },
		}));
		const deadline = Date.now() + 3000;
		while (Date.now() < deadline && !events.some(e => e?.type === 'connected' && e?.body?.id === 'verify-ch')) {
			await delay(25);
		}
	}

	let triggerStatus = null;
	if (typeof flags['trigger-api'] === 'string') {
		let trigToken = typeof flags['trigger-token'] === 'string' ? flags['trigger-token'] : undefined;
		if (!trigToken && typeof flags['trigger-token-alias'] === 'string') {
			trigToken = state.tokens?.[flags['trigger-token-alias']];
		}
		const trigBody = typeof flags['trigger-json'] === 'string' ? JSON.parse(flags['trigger-json']) : {};
		if (trigToken && trigBody.i === undefined) trigBody.i = trigToken;
		const trigRes = await fetch(`${state.baseUrl}/api/${flags['trigger-api']}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(trigBody),
		});
		triggerStatus = trigRes.status;
	}

	const expectClose = Boolean(flags['expect-close']);
	const waitDeadline = Date.now() + 3000;
	while (Date.now() < waitDeadline) {
		if (expectClose && closed) break;
		if (!expectClose && triggerStatus != null && events.some(e => e?.type === 'channel')) break;
		await delay(40);
	}

	if (!closed) {
		ws.terminate();
	}

	const result = {
		wsPath,
		channel,
		triggerApi: typeof flags['trigger-api'] === 'string' ? flags['trigger-api'] : null,
		triggerStatus,
		closed,
		closeCode,
		eventCount: events.length,
		events,
	};
	saveEvidence(typeof flags.save === 'string' ? flags.save : null, result, state);
	console.log(JSON.stringify(scrubPaths(redactSecrets(result), [state.svcRunDir, state.controlDir]), null, 2));

	if (expectClose && !closed) {
		throw new Error('Expected WebSocket to close, but it remained open.');
	}
}

async function cmdDbCheck(flags) {
	const runId = sanitizeRunId(typeof flags['run-id'] === 'string' ? flags['run-id'] : 'default');
	const state = readState(runId);
	const sql = typeof flags.sql === 'string' ? flags.sql.trim() : '';
	if (!sql || !/^(?:SELECT|WITH)\b/i.test(sql) || sql.includes(';')) {
		throw new Error('db-check only permits a single read-only SELECT/WITH query without semicolons.');
	}

	const wrappedSql = `SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json) FROM (${sql}) t`;
	const raw = execFileSync(state.psqlBin, [
		'-h', '127.0.0.1',
		'-p', String(state.ports.pgPort),
		'-U', 'postgres',
		'-d', 'test-misskey',
		'-tAc', wrappedSql,
	], { encoding: 'utf8', env: buildCompatibleEnv() }).trim();

	const rows = raw ? JSON.parse(raw) : [];
	const result = {
		runId,
		rowCount: rows.length,
		rows,
	};
	saveEvidence(typeof flags.save === 'string' ? flags.save : null, result, state);
	console.log(JSON.stringify(scrubPaths(redactSecrets(result), [state.svcRunDir, state.controlDir]), null, 2));
}

async function cmdCleanup(flags) {
	const runId = sanitizeRunId(typeof flags['run-id'] === 'string' ? flags['run-id'] : 'default');
	const controlDir = getControlDir(runId);
	const statePath = getStatePath(runId);
	if (!existsSync(statePath)) {
		rmSync(controlDir, { recursive: true, force: true });
		console.log(JSON.stringify({ runId, cleaned: true, note: 'No active state.json; control dir removed.' }));
		return;
	}

	const state = JSON.parse(readFileSync(statePath, 'utf8'));
	await terminatePid(state.pids?.server);
	await terminatePid(state.pids?.redis);

	const pgBin = state.pgBin || discoverPgBinDir();
	const pgCtl = join(pgBin, 'pg_ctl');
	try {
		if (state.pgDataDir && existsSync(join(state.pgDataDir, 'postmaster.pid'))) {
			execFileSync(pgCtl, ['-D', state.pgDataDir, '-m', 'fast', '-w', 'stop'], {
				stdio: 'ignore',
				env: buildCompatibleEnv(),
			});
		}
	} catch {
		await terminatePid(state.pids?.postgres);
	}

	if (state.svcRunDir) rmSync(state.svcRunDir, { recursive: true, force: true });
	rmSync(controlDir, { recursive: true, force: true });
	console.log(JSON.stringify({ runId, cleaned: true, terminatedPids: state.pids }));
}

async function main() {
	const [subcommand, ...rest] = process.argv.slice(2);
	const { positionals, flags } = parseFlags(rest);
	switch (subcommand) {
		case 'launch':
			await cmdLaunch(flags);
			break;
		case 'doctor':
			await cmdDoctor(flags);
			break;
		case 'api':
			await cmdApi(positionals, flags);
			break;
		case 'ws':
			await cmdWs(flags);
			break;
		case 'db-check':
			await cmdDbCheck(flags);
			break;
		case 'cleanup':
			await cmdCleanup(flags);
			break;
		default:
			console.error('Usage: control-backend.mjs <launch|doctor|api|ws|db-check|cleanup> [options]');
			process.exit(2);
	}
}

main().catch(error => {
	console.error(error?.message ?? error);
	process.exit(1);
});
