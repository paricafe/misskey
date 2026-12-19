/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { fetchWithTimeout } from './network.js';
import { recordPwaHandoffTelemetry } from './telemetry/index.js';
import { isRunningAsInstalledPwa } from './pwa-install.js';

export type PwaHandoffUi = 'default' | 'pakki';
export type PwaHandoffColorScheme = 'light' | 'dark';
export type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const TICKET_RE = /^[A-Za-z0-9_-]{32,64}$/;
const HANDOFF_PARAM = 'pwa_handoff';
const REQUEST_TIMEOUT_MS = 10_000;

export function buildInstallPwaUrl(options: {
	ticket?: string | null;
	theme?: PwaHandoffColorScheme | null;
	lang?: string | null;
}): string {
	const params = new URLSearchParams();
	if (options.ticket && TICKET_RE.test(options.ticket)) {
		params.set(HANDOFF_PARAM, options.ticket);
	}
	if (options.theme === 'dark' || options.theme === 'light') {
		params.set('theme', options.theme);
	}
	if (options.lang) {
		params.set('lang', options.lang);
	}
	const qs = params.toString();
	return qs.length > 0 ? `/install-pwa?${qs}` : '/install-pwa';
}

export function detectDocumentColorScheme(): PwaHandoffColorScheme | null {
	if (typeof window === 'undefined') return null;
	const scheme = window.document.documentElement.dataset.colorScheme;
	if (scheme === 'dark' || scheme === 'light') return scheme;
	if (typeof window.matchMedia === 'function') {
		return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
	}
	return null;
}

export async function requestPwaHandoffAndNavigate(options: {
	token?: string | null;
	ui: PwaHandoffUi;
	colorScheme?: PwaHandoffColorScheme | null;
	lang?: string | null;
	fetchImpl?: FetchFn;
	navigate?: (url: string) => void;
}): Promise<boolean> {
	if (typeof window === 'undefined') return false;
	const fetchImpl = options.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => window.fetch(input, init));
	const navigate = options.navigate ?? ((url: string) => { window.location.assign(url); });
	const colorScheme = options.colorScheme ?? detectDocumentColorScheme();

	let ticket: string | null = null;
	if (options.token) {
		try {
			const res = await fetchWithTimeout(
				'/api/i/pwa-handoff/create',
				{
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						i: options.token,
						ui: options.ui,
						...(colorScheme ? { colorScheme } : {}),
					}),
					credentials: 'omit',
					cache: 'no-store',
				},
				REQUEST_TIMEOUT_MS,
				fetchImpl,
			);
			if (res.ok) {
				const data = await res.json() as { ticket?: unknown };
				if (typeof data.ticket === 'string' && TICKET_RE.test(data.ticket)) {
					ticket = data.ticket;
				}
			}
		} catch {
			return false;
		}
	}

	if (!ticket) return false;
	navigate(buildInstallPwaUrl({ ticket, theme: colorScheme, lang: options.lang }));
	return true;
}

export async function resolvePwaHandoffOnBoot(options: {
	currentVersion?: string;
	fetchImpl?: FetchFn;
	replaceLocation?: (url: string) => void;
} = {}): Promise<boolean> {
	if (typeof window === 'undefined') return false;
	const url = new URL(window.location.href);
	const ticket = url.searchParams.get(HANDOFF_PARAM);
	if (!ticket) return false;

	url.searchParams.delete(HANDOFF_PARAM);
	const cleanPath = `${url.pathname}${url.search}${url.hash}` || '/';
	try {
		window.history.replaceState(null, '', cleanPath);
	} catch {
	}

	if (!TICKET_RE.test(ticket)) return false;
	if (!isRunningAsInstalledPwa()) return false;

	try {
		if (window.localStorage.getItem('account') != null) {
			return false;
		}
	} catch {
		return false;
	}

	const fetchImpl = options.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => window.fetch(input, init));
	const replaceLocation = options.replaceLocation ?? ((target: string) => { window.location.replace(target); });
	const handoffStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

	try {
		const consumeRes = await fetchWithTimeout(
			'/api/i/pwa-handoff/consume',
			{
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ ticket }),
				credentials: 'omit',
				cache: 'no-store',
			},
			REQUEST_TIMEOUT_MS,
			fetchImpl,
		);
		if (!consumeRes.ok) {
			recordPwaHandoffTelemetry(false, Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - handoffStartedAt));
			return false;
		}
		const consumed = await consumeRes.json() as {
			token?: unknown;
			ui?: unknown;
			colorScheme?: unknown;
		};
		if (typeof consumed.token !== 'string' || consumed.token.length === 0) {
			recordPwaHandoffTelemetry(false, Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - handoffStartedAt));
			return false;
		}

		const meRes = await fetchWithTimeout(
			'/api/i',
			{
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ i: consumed.token }),
				credentials: 'omit',
				cache: 'no-store',
			},
			REQUEST_TIMEOUT_MS,
			fetchImpl,
		);
		if (!meRes.ok) {
			recordPwaHandoffTelemetry(false, Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - handoffStartedAt));
			return false;
		}
		const me = await meRes.json() as Record<string, unknown>;
		if (typeof me.id !== 'string' || me.id.length === 0) {
			recordPwaHandoffTelemetry(false, Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - handoffStartedAt));
			return false;
		}

		window.localStorage.setItem('account', JSON.stringify({ ...me, token: consumed.token }));
		if (consumed.ui === 'pakki' || consumed.ui === 'default') {
			window.localStorage.setItem('ui', consumed.ui);
		}
		if (consumed.colorScheme === 'dark' || consumed.colorScheme === 'light') {
			window.localStorage.setItem('colorScheme', consumed.colorScheme);
		}
		if (options.currentVersion) {
			window.localStorage.setItem('lastVersion', options.currentVersion);
		}

		recordPwaHandoffTelemetry(
			true,
			Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - handoffStartedAt),
			{ persistForReload: true },
		);
		replaceLocation(cleanPath);
		return true;
	} catch {
		recordPwaHandoffTelemetry(false, Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - handoffStartedAt));
		return false;
	}
}
