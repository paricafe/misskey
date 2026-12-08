#!/usr/bin/env node
/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check

import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, openSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
	checkServicesHealth,
	findFreePortPair,
	resolveNodeBin,
	runPsql,
	sanitizeHostText,
	startIsolatedServices,
	stopIsolatedServices,
} from '../../../../scripts/lib/isolated-services.mjs';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const SENSITIVE_KEYS = new Set(['token', 'secret', 'password', 'setuppassword', 'session']);

function buildEnv(extra = {}) {
	const basePath = process.env.PATH ?? '';
	const nodeBin = resolveNodeBin();
	const pathValue = nodeBin && !basePath.startsWith(nodeBin)
		? `${nodeBin}:${basePath}`
		: basePath;
	const env = { ...process.env, ...extra, PATH: pathValue };
	delete env.NODE_ENV;
	return env;
}

function resolveNodeExecutable() {
	const binDir = resolveNodeBin();
	if (binDir) {
		const candidate = join(binDir, 'node');
		if (existsSync(candidate)) return candidate;
	}
	return process.execPath;
}

function validateRunId(runId) {
	if (!runId || !/^[a-zA-Z0-9._-]+$/.test(runId)) {
		throw new Error(`Invalid --run-id: ${JSON.stringify(runId)}`);
	}
	return runId;
}

function runtimeDirFor(runId) {
	return join(tmpdir(), `misskey-verify-${validateRunId(runId)}`);
}

function statePathFor(runId) {
	return join(runtimeDirFor(runId), 'server-state.json');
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

async function waitForPidExit(pid, timeoutMs = 8000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (!isPidAlive(pid)) return true;
		await delay(100);
	}
	return !isPidAlive(pid);
}

async function loadState(runId) {
	const statePath = statePathFor(runId);
	if (!existsSync(statePath)) {
		throw new Error(`No owned backend instance found for run-id "${runId}". Launch first.`);
	}
	return JSON.parse(await readFile(statePath, 'utf8'));
}

function sanitizeEvidenceValue(value, extraRoots = []) {
	if (typeof value === 'string') {
		return sanitizeHostText(value, extraRoots).replace(/([?&]i=)[^&\s]+/gi, '$1<redacted>');
	}
	if (Array.isArray(value)) {
		return value.map((item) => sanitizeEvidenceValue(item, extraRoots));
	}
	if (value !== null && typeof value === 'object') {
		/** @type {Record<string, unknown>} */
		const out = {};
		for (const [k, v] of Object.entries(value)) {
			const lower = k.toLowerCase();
			if (SENSITIVE_KEYS.has(lower) && typeof v === 'string' && v.length > 0) {
				out[k] = `<redacted:len=${v.length}>`;
				continue;
			}
			if (lower === 'authorization' && typeof v === 'string') {
				out[k] = v.startsWith('Bearer ') ? `<redacted:bearer:len=${v.length}>` : `<redacted:len=${v.length}>`;
				continue;
			}
			out[k] = sanitizeEvidenceValue(v, extraRoots);
		}
		return out;
	}
	return value;
}

async function writeEvidence(evidencePath, payload, extraRoots = []) {
	if (!evidencePath) return;
	const abs = resolve(ROOT_DIR, evidencePath);
	await mkdir(dirname(abs), { recursive: true });
	const clean = sanitizeEvidenceValue(payload, extraRoots);
	await writeFile(abs, JSON.stringify(clean, null, 2) + '\n', 'utf8');
}

async function launchInstance(runId) {
	const dir = runtimeDirFor(runId);
	const statePath = statePathFor(runId);
	if (existsSync(statePath)) {
		throw new Error(`Instance state already exists for run-id "${runId}"; run cleanup --run-id ${runId} first.`);
	}

	const entryJs = join(ROOT_DIR, 'packages', 'backend', 'built', 'entry.js');
	if (!existsSync(entryJs)) {
		throw new Error('Missing built backend entry at packages/backend/built/entry.js; run pnpm --filter backend build first.');
	}

	const httpPort = await findFreePortPair('127.0.0.1', 1000);
	const baseUrl = `http://127.0.0.1:${httpPort}`;
	const iso = await startIsolatedServices({
		runId: `verify-${runId}`,
		dir,
		httpPort,
		url: baseUrl,
		enablePgroonga: false,
	});

	let serverPid = null;
	try {
		const env = buildEnv({ MISSKEY_CONFIG_YML: iso.configPath, MK_DISABLE_CLUSTERING: '1' });
		execFileSync('pnpm', ['--filter', 'backend', 'migrate'], {
			cwd: ROOT_DIR,
			env,
			stdio: ['ignore', 'pipe', 'pipe'],
		});

		const serverLog = join(dir, 'logs', 'misskey.log');
		const logFd = openSync(serverLog, 'a');
		let child;
		try {
			child = spawn(resolveNodeExecutable(), [entryJs], {
				cwd: join(ROOT_DIR, 'packages', 'backend'),
				env,
				detached: true,
				stdio: ['ignore', logFd, logFd],
			});
			child.unref();
		} finally {
			closeSync(logFd);
		}
		serverPid = child.pid ?? null;
		if (!serverPid) throw new Error('Failed to spawn Misskey server process');

		const deadline = Date.now() + 45000;
		let ready = false;
		let lastError = '';
		while (Date.now() < deadline) {
			if (!isPidAlive(serverPid)) {
				const logTail = existsSync(serverLog) ? sanitizeHostText((await readFile(serverLog, 'utf8')).slice(-2000), [dir]) : '';
				throw new Error(`Misskey server exited prematurely (pid ${serverPid}):\n${logTail}`);
			}
			try {
				const health = await fetch(`${baseUrl}/healthz`);
				if (health.status === 200) {
					const meta = await fetch(`${baseUrl}/api/meta`, {
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({ detail: false }),
					});
					if (meta.status === 200) {
						ready = true;
						break;
					}
					lastError = `/api/meta returned ${meta.status}`;
				} else {
					lastError = `/healthz returned ${health.status}`;
				}
			} catch (err) {
				lastError = err instanceof Error ? err.message : String(err);
			}
			await delay(250);
		}
		if (!ready) {
			throw new Error(`Misskey server did not become ready within 45s (${lastError})`);
		}

		const state = {
			schemaVersion: 1,
			runId,
			runtimeDir: dir,
			baseUrl,
			httpPort,
			serverPid,
			serverLog,
			launchedAt: new Date().toISOString(),
			iso,
		};
		await writeFile(statePath, JSON.stringify(state, null, 2) + '\n', 'utf8');
		return state;
	} catch (error) {
		if (serverPid && isPidAlive(serverPid)) {
			try { process.kill(serverPid, 'SIGTERM'); } catch {}
			await waitForPidExit(serverPid, 5000);
		}
		await stopIsolatedServices(iso, { keepDir: false }).catch(() => {});
		throw error;
	}
}

async function doctorInstance(runId) {
	const state = await loadState(runId);
	const pkg = JSON.parse(await readFile(join(ROOT_DIR, 'package.json'), 'utf8'));
	const serverAlive = isPidAlive(state.serverPid);
	const services = checkServicesHealth(state.iso);

	let healthzStatus = null;
	let metaStatus = null;
	let serverVersion = null;
	try {
		const healthzRes = await fetch(`${state.baseUrl}/healthz`);
		healthzStatus = healthzRes.status;
	} catch {}

	try {
		const metaRes = await fetch(`${state.baseUrl}/api/meta`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ detail: false }),
		});
		metaStatus = metaRes.status;
		if (metaRes.ok) {
			const metaJson = await metaRes.json();
			serverVersion = metaJson.version ?? null;
		}
	} catch {}

	const versionMatchesPackageJson = serverVersion === pkg.version;
	const ok = serverAlive
		&& services.pgAlive
		&& services.redisAlive
		&& services.pgSelect1
		&& services.redisPing
		&& healthzStatus === 200
		&& metaStatus === 200
		&& versionMatchesPackageJson;

	return {
		ok,
		runId,
		baseUrl: state.baseUrl,
		serverPid: state.serverPid,
		serverAlive,
		...services,
		healthzStatus,
		metaStatus,
		expectedVersion: pkg.version,
		serverVersion,
		versionMatchesPackageJson,
	};
}

async function cleanupInstance(runId) {
	const dir = runtimeDirFor(runId);
	const statePath = statePathFor(runId);
	if (!existsSync(statePath)) {
		if (existsSync(dir)) {
			await rm(dir, { recursive: true, force: true });
		}
		return { cleaned: true, note: 'no active state file; removed residual runtime dir if present' };
	}

	const state = JSON.parse(await readFile(statePath, 'utf8'));
	if (state.serverPid && isPidAlive(state.serverPid)) {
		try {
			process.kill(state.serverPid, 'SIGTERM');
			const exited = await waitForPidExit(state.serverPid, 8000);
			if (!exited && isPidAlive(state.serverPid)) {
				process.kill(state.serverPid, 'SIGKILL');
				await waitForPidExit(state.serverPid, 2000);
			}
		} catch {}
	}
	await stopIsolatedServices(state.iso, { keepDir: false });
	if (existsSync(dir)) {
		await rm(dir, { recursive: true, force: true });
	}
	return {
		cleaned: true,
		runId,
		serverPidAlive: isPidAlive(state.serverPid),
		pgPidAlive: isPidAlive(state.iso?.pgPid),
		redisPidAlive: isPidAlive(state.iso?.redisPid),
		runtimeDirExists: existsSync(dir),
	};
}

async function callApi(runId, endpoint, { bodyStr, token, bearer, evidence }) {
	const state = await loadState(runId);
	const bodyObj = bodyStr ? JSON.parse(bodyStr) : {};
	/** @type {Record<string, string>} */
	const headers = { 'content-type': 'application/json' };
	if (bearer && token) {
		headers.authorization = `Bearer ${token}`;
	} else if (token) {
		bodyObj.i = token;
	}
	const url = `${state.baseUrl}/api/${endpoint}`;
	const res = await fetch(url, {
		method: 'POST',
		headers,
		body: JSON.stringify(bodyObj),
	});
	const text = await res.text();
	let parsed;
	try { parsed = JSON.parse(text); } catch { parsed = text || null; }
	const record = {
		runId,
		request: { method: 'POST', url, endpoint, bearer: Boolean(bearer), hasToken: Boolean(token) },
		response: {
			status: res.status,
			headers: Object.fromEntries(res.headers.entries()),
			body: parsed,
		},
	};
	await writeEvidence(evidence, record, [state.runtimeDir]);
	return record;
}

async function callHttp(runId, method, path, { bodyStr, headerList, evidence }) {
	const state = await loadState(runId);
	/** @type {Record<string, string>} */
	const headers = {};
	for (const h of headerList ?? []) {
		const idx = h.indexOf(':');
		if (idx <= 0) throw new Error(`Invalid --header format (expected Key:Value): ${h}`);
		headers[h.slice(0, idx).trim()] = h.slice(idx + 1).trim();
	}
	if (bodyStr !== undefined && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
		headers['content-type'] = 'application/json';
	}
	const normalizedPath = path.startsWith('/') ? path : `/${path}`;
	const url = `${state.baseUrl}${normalizedPath}`;
	const res = await fetch(url, {
		method: method.toUpperCase(),
		headers,
		...(bodyStr !== undefined ? { body: bodyStr } : {}),
		redirect: 'manual',
	});
	const text = await res.text();
	let parsed;
	try { parsed = JSON.parse(text); } catch { parsed = text || null; }
	const record = {
		runId,
		request: { method: method.toUpperCase(), url, headers },
		response: {
			status: res.status,
			headers: Object.fromEntries(res.headers.entries()),
			body: parsed,
		},
	};
	await writeEvidence(evidence, record, [state.runtimeDir]);
	return record;
}

async function runWsProbe(runId, { token, channel, triggerApi, triggerToken, triggerBodyStr, timeoutMs, evidence }) {
	const state = await loadState(runId);
	const req = createRequire(join(ROOT_DIR, 'packages', 'backend', 'package.json'));
	const WebSocket = req('ws');
	const wsUrl = new URL(`ws://127.0.0.1:${state.httpPort}/streaming`);
	wsUrl.searchParams.set('i', token);

	const frames = [];
	const errors = [];
	const ws = new WebSocket(wsUrl.toString());
	const channelId = `probe-${Date.now()}`;

	try {
		await new Promise((resolveOpen, rejectOpen) => {
			let settled = false;
			const timer = setTimeout(() => {
				if (settled) return;
				settled = true;
				rejectOpen(new Error('WebSocket open/connect timeout'));
			}, timeoutMs);
			ws.on('error', (err) => {
				const msg = err instanceof Error ? err.message : String(err);
				errors.push(msg);
				if (!settled) {
					settled = true;
					clearTimeout(timer);
					rejectOpen(err);
				}
			});
			ws.once('unexpected-response', (_req, res) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				rejectOpen(new Error(`WebSocket unexpected HTTP ${res.statusCode}`));
			});
			ws.on('message', (raw) => {
				const msg = JSON.parse(raw.toString());
				frames.push(msg);
				if (!settled && msg.type === 'connected' && msg.body?.id === channelId) {
					settled = true;
					clearTimeout(timer);
					resolveOpen(undefined);
				}
			});
			ws.once('open', () => {
				ws.send(JSON.stringify({ type: 'connect', body: { channel, id: channelId, pong: true } }));
			});
		});

		const triggerRes = await callApi(runId, triggerApi, {
			bodyStr: triggerBodyStr,
			token: triggerToken ?? token,
			bearer: false,
			evidence: undefined,
		});

		await new Promise((resolveWait) => {
			const started = Date.now();
			const check = () => {
				if (frames.some((f) => f.type === 'channel' && f.body?.id === channelId)) {
					resolveWait(undefined);
					return;
				}
				if (Date.now() - started >= timeoutMs) {
					resolveWait(undefined);
					return;
				}
				setTimeout(check, 50);
			};
			check();
		});

		const record = {
			runId,
			channel,
			triggerResponse: triggerRes.response,
			frames,
			errors,
			receivedChannelEvents: frames.filter((f) => f.type === 'channel' && f.body?.id === channelId).length,
		};
		await writeEvidence(evidence, record, [state.runtimeDir]);
		return record;
	} finally {
		try { ws.close(); } catch {}
	}
}

async function runDbQuery(runId, { sql, evidence }) {
	const state = await loadState(runId);
	const output = runPsql(state.iso, sql);
	const record = {
		runId,
		sql,
		rows: output === '' ? [] : output.split('\n'),
	};
	await writeEvidence(evidence, record, [state.runtimeDir]);
	return record;
}

async function main() {
	const [subcommand, ...rest] = process.argv.slice(2);
	if (subcommand === 'launch') {
		const { values } = parseArgs({
			args: rest,
			options: {
				'run-id': { type: 'string' },
				evidence: { type: 'string' },
			},
		});
		const state = await launchInstance(values['run-id']);
		if (values.evidence) {
			const sanitized = {
				...state,
				runtimeDir: '.',
				serverLog: './logs/misskey.log',
				iso: {
					...state.iso,
					dir: '.',
					configPath: './config.yml',
					statePath: './state.json',
					pgdata: './pgdata',
					pgLog: './logs/postgres.log',
					redisDir: './redis',
					redisLog: './logs/redis.log',
					redisPidFile: './redis/redis.pid',
				},
			};
			await writeEvidence(values.evidence, sanitized, [state.runtimeDir]);
		}
		process.stdout.write(JSON.stringify({
			runId: state.runId,
			baseUrl: state.baseUrl,
			httpPort: state.httpPort,
			serverPid: state.serverPid,
			pgPort: state.iso.pgPort,
			redisPort: state.iso.redisPort,
			meilisearchEnabled: false,
		}, null, 2) + '\n');
		return;
	}

	if (subcommand === 'doctor') {
		const { values } = parseArgs({
			args: rest,
			options: {
				'run-id': { type: 'string' },
				evidence: { type: 'string' },
			},
		});
		const report = await doctorInstance(values['run-id']);
		if (values.evidence) {
			const state = await loadState(values['run-id']);
			await writeEvidence(values.evidence, report, [state.runtimeDir]);
		}
		process.stdout.write(JSON.stringify(report, null, 2) + '\n');
		if (!report.ok) process.exitCode = 1;
		return;
	}

	if (subcommand === 'cleanup') {
		const { values } = parseArgs({ args: rest, options: { 'run-id': { type: 'string' } } });
		const report = await cleanupInstance(values['run-id']);
		process.stdout.write(JSON.stringify(report, null, 2) + '\n');
		return;
	}

	if (subcommand === 'api') {
		const { values, positionals } = parseArgs({
			args: rest,
			allowPositionals: true,
			options: {
				'run-id': { type: 'string' },
				body: { type: 'string' },
				token: { type: 'string' },
				bearer: { type: 'boolean', default: false },
				evidence: { type: 'string' },
			},
		});
		const endpoint = positionals[0];
		if (!endpoint) throw new Error('endpoint argument is required');
		const record = await callApi(values['run-id'], endpoint, {
			bodyStr: values.body,
			token: values.token,
			bearer: values.bearer,
			evidence: values.evidence,
		});
		process.stdout.write(JSON.stringify(record, null, 2) + '\n');
		return;
	}

	if (subcommand === 'http') {
		const { values, positionals } = parseArgs({
			args: rest,
			allowPositionals: true,
			options: {
				'run-id': { type: 'string' },
				body: { type: 'string' },
				header: { type: 'string', multiple: true },
				evidence: { type: 'string' },
			},
		});
		const [method, path] = positionals;
		if (!method || !path) throw new Error('<method> and <path> arguments are required');
		const record = await callHttp(values['run-id'], method, path, {
			bodyStr: values.body,
			headerList: values.header,
			evidence: values.evidence,
		});
		process.stdout.write(JSON.stringify(record, null, 2) + '\n');
		return;
	}

	if (subcommand === 'ws-probe') {
		const { values } = parseArgs({
			args: rest,
			options: {
				'run-id': { type: 'string' },
				token: { type: 'string' },
				channel: { type: 'string' },
				'trigger-api': { type: 'string' },
				'trigger-token': { type: 'string' },
				'trigger-body': { type: 'string', default: '{}' },
				'timeout-ms': { type: 'string', default: '5000' },
				evidence: { type: 'string' },
			},
		});
		if (!values.token || !values.channel || !values['trigger-api']) {
			throw new Error('--token, --channel, and --trigger-api are required');
		}
		const record = await runWsProbe(values['run-id'], {
			token: values.token,
			channel: values.channel,
			triggerApi: values['trigger-api'],
			triggerToken: values['trigger-token'],
			triggerBodyStr: values['trigger-body'],
			timeoutMs: Number(values['timeout-ms']),
			evidence: values.evidence,
		});
		process.stdout.write(JSON.stringify(record, null, 2) + '\n');
		return;
	}

	if (subcommand === 'db-query') {
		const { values } = parseArgs({
			args: rest,
			options: {
				'run-id': { type: 'string' },
				sql: { type: 'string' },
				evidence: { type: 'string' },
			},
		});
		if (!values.sql) throw new Error('--sql is required');
		const record = await runDbQuery(values['run-id'], {
			sql: values.sql,
			evidence: values.evidence,
		});
		process.stdout.write(JSON.stringify(record, null, 2) + '\n');
		return;
	}

	console.error('usage: control-backend.mjs <launch|doctor|api|http|ws-probe|db-query|cleanup> [options]');
	process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((error) => {
		console.error(error);
		process.exitCode = 1;
	});
}
