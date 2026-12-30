/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface PariE2eEnv {
	envFilePath: string;
	baseUrl: string;
	username?: string;
	password?: string;
	apiToken?: string;
	browserChannel?: string;
}

export interface NativeSession {
	userId: string;
	username: string;
	token: string;
	lastVersion?: string;
	v?: string;
}

const DEFAULT_BASE_URL = 'https://dev.pari.cafe';
const DEFAULT_ENV_FILE = path.join(os.homedir(), '.config', 'pari-cafe', 'dev-e2e.env');
const ALLOWED_LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const ALLOWED_TEST_HOSTS = new Set(['dev.pari.cafe', 'test.pari.cafe', 'staging.pari.cafe']);
const CAPTCHA_META_KEYS = [
	'enableTurnstile',
	'enableHcaptcha',
	'enableRecaptcha',
	'enableMcaptcha',
	'enableTestcaptcha',
] as const;
const CAPTCHA_FEATURE_KEYS = ['turnstile', 'hcaptcha', 'recaptcha'] as const;

export const AUTH_STATE_PATH = path.resolve(import.meta.dirname, '.auth', 'user.json');

function expandHomePath(rawPath: string): string {
	if (rawPath === '~') return os.homedir();
	if (rawPath.startsWith('~/')) return path.join(os.homedir(), rawPath.slice(2));
	return path.resolve(rawPath);
}

function parseDotEnv(content: string): Record<string, string> {
	const result: Record<string, string> = {};
	for (const rawLine of content.split(/\r?\n/)) {
		const trimmed = rawLine.trim();
		if (!trimmed || trimmed.startsWith('#')) continue;
		const line = trimmed.startsWith('export ') ? trimmed.slice('export '.length).trim() : trimmed;
		const eqIndex = line.indexOf('=');
		if (eqIndex <= 0) continue;
		const key = line.slice(0, eqIndex).trim();
		if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
		let value = line.slice(eqIndex + 1).trim();
		if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith('\'') && value.endsWith('\'')))) {
			value = value.slice(1, -1);
		}
		result[key] = value;
	}
	return result;
}

function resolveVar(key: string, fileVars: Record<string, string>): string | undefined {
	if (process.env[key] !== undefined) return process.env[key];
	return fileVars[key];
}

export function isAllowedTargetHostname(rawHostname: string): boolean {
	const hostname = rawHostname.toLowerCase();
	if (hostname === 'pari.cafe' || hostname === 'www.pari.cafe') return false;
	return ALLOWED_LOCAL_HOSTS.has(hostname)
		|| ALLOWED_TEST_HOSTS.has(hostname)
		|| hostname.endsWith('.dev.pari.cafe');
}

export function assertSafeTargetBaseUrl(rawUrl: string): string {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl);
	} catch {
		throw new Error('Invalid PARI_E2E_BASE_URL; expected an http or https URL.');
	}
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		throw new Error(`Unsupported PARI_E2E_BASE_URL protocol "${parsed.protocol}". Only http and https are permitted.`);
	}
	const hostname = parsed.hostname.toLowerCase();
	if (!isAllowedTargetHostname(hostname)) {
		throw new Error(`Refused to run E2E against non-test host "${hostname}". Only test instances such as dev.pari.cafe are permitted.`);
	}
	return parsed.origin;
}

export function loadPariE2eEnv(): PariE2eEnv {
	const rawEnvFile = process.env.PARI_E2E_ENV_FILE?.trim();
	const envFilePath = expandHomePath(rawEnvFile && rawEnvFile.length > 0 ? rawEnvFile : DEFAULT_ENV_FILE);
	const fileVars = fs.existsSync(envFilePath) ? parseDotEnv(fs.readFileSync(envFilePath, 'utf8')) : {};
	const rawBaseUrl = resolveVar('PARI_E2E_BASE_URL', fileVars)?.trim();
	const baseUrl = assertSafeTargetBaseUrl(rawBaseUrl && rawBaseUrl.length > 0 ? rawBaseUrl : DEFAULT_BASE_URL);
	const rawChannel = resolveVar('PARI_E2E_BROWSER_CHANNEL', fileVars);
	const browserChannel = rawChannel === undefined
		? 'chrome'
		: (rawChannel.trim() === '' ? undefined : rawChannel.trim());
	const username = resolveVar('PARI_E2E_USERNAME', fileVars)?.trim() || undefined;
	const password = resolveVar('PARI_E2E_PASSWORD', fileVars) || undefined;
	const apiToken = resolveVar('PARI_E2E_API_TOKEN', fileVars)?.trim() || undefined;

	return {
		envFilePath,
		baseUrl,
		username,
		password,
		apiToken,
		browserChannel,
	};
}

export function requireAuthCredentials(env: PariE2eEnv): { username: string; password: string } {
	if (!env.username || !env.password) {
		throw new Error(`Missing PARI_E2E_USERNAME or PARI_E2E_PASSWORD. Populate test credentials in ${env.envFilePath} (chmod 600) before running authenticated E2E projects.`);
	}
	return {
		username: env.username,
		password: env.password,
	};
}

export function redactSecrets(input: string, extraSecrets: readonly (string | null | undefined)[] = []): string {
	let output = input;
	const env = (() => {
		try {
			return loadPariE2eEnv();
		} catch {
			return null;
		}
	})();
	const secrets = [env?.password, env?.apiToken, ...extraSecrets]
		.filter((item): item is string => typeof item === 'string' && item.length >= 4);
	for (const secret of new Set(secrets)) {
		output = output.split(secret).join('[REDACTED]');
	}
	return output;
}

export function assertNoCaptchaEnabled(meta: Record<string, unknown>, baseUrl: string): void {
	const enabled: string[] = [];
	for (const key of CAPTCHA_META_KEYS) {
		if (meta[key] === true) enabled.push(key);
	}
	const features = meta.features;
	if (features && typeof features === 'object' && !Array.isArray(features)) {
		const featureRecord = features as Record<string, unknown>;
		for (const key of CAPTCHA_FEATURE_KEYS) {
			if (featureRecord[key] === true) enabled.push(`features.${key}`);
		}
	}
	if (enabled.length > 0) {
		throw new Error(`Captcha is enabled on ${baseUrl} (${enabled.join(', ')}). Stopping per security policy; human intervention is required and automated bypass is forbidden.`);
	}
}

export function readNativeSessionFromStorageState(
	authStatePath = AUTH_STATE_PATH,
	baseUrl?: string,
): NativeSession {
	const targetOrigin = new URL(baseUrl ?? loadPariE2eEnv().baseUrl).origin;
	if (!fs.existsSync(authStatePath)) {
		throw new Error(`Missing Playwright auth storage state at ${authStatePath}. Run the auth-setup project first.`);
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(fs.readFileSync(authStatePath, 'utf8'));
	} catch {
		throw new Error('Failed to parse Playwright auth storage state JSON.');
	}
	const origins = (parsed as { origins?: unknown })?.origins;
	if (!Array.isArray(origins)) {
		throw new Error('Playwright auth storage state does not contain an origins array.');
	}
	const matchedOrigin = origins.find((entry): entry is { origin?: unknown; localStorage?: unknown } =>
		Boolean(entry) && typeof entry === 'object' && (entry as { origin?: unknown }).origin === targetOrigin);
	const items = matchedOrigin?.localStorage;
	if (!Array.isArray(items)) {
		throw new Error(`No localStorage entries found for ${targetOrigin} in Playwright auth storage state.`);
	}
	const accountEntry = items.find((item): item is { name?: unknown; value?: unknown } =>
		Boolean(item) && typeof item === 'object' && (item as { name?: unknown }).name === 'account');
	if (!accountEntry || typeof accountEntry.value !== 'string') {
		throw new Error(`Missing localStorage account entry for ${targetOrigin} in Playwright auth storage state.`);
	}
	let account: unknown;
	try {
		account = JSON.parse(accountEntry.value);
	} catch {
		throw new Error('Failed to parse persisted account JSON in Playwright auth storage state.');
	}
	const record = account as { id?: unknown; username?: unknown; token?: unknown };
	if (
		typeof record?.id !== 'string'
		|| record.id.length === 0
		|| typeof record.username !== 'string'
		|| record.username.length === 0
		|| typeof record.token !== 'string'
		|| record.token.length !== 16
	) {
		throw new Error('Persisted session is missing a valid 16-character native Misskey session token.');
	}
	const readStringEntry = (key: string): string | undefined => {
		const entry = items.find((item): item is { name?: unknown; value?: unknown } =>
			Boolean(item) && typeof item === 'object' && (item as { name?: unknown }).name === key);
		return typeof entry?.value === 'string' ? entry.value : undefined;
	};
	return {
		userId: record.id,
		username: record.username,
		token: record.token,
		lastVersion: readStringEntry('lastVersion'),
		v: readStringEntry('v'),
	};
}
