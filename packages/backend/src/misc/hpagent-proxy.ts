/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type HpagentProxyTarget = { protocol: string; hostname: string; port: string; username: string; password: string };

/** Passes IPv6 proxy hostnames without `[]` brackets because `URL.hostname` keeps them and `getaddrinfo` fails. */
export function proxyForHpagent(proxy: string): string | HpagentProxyTarget {
	let url: URL;
	try { url = new URL(proxy); } catch { return proxy; }
	if (!url.hostname.startsWith('[') || !url.hostname.endsWith(']')) return proxy;
	return { protocol: url.protocol, hostname: url.hostname.slice(1, -1), port: url.port, username: url.username, password: url.password };
}
