/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { stripQueryAndHash } from '../shell/layout-rules.js';
import type { ReactNode } from 'react';

export type PakkiReactRouteRenderContext = {
	fullPath: string;
	pathname: string;
	query: URLSearchParams;
	hash: string;
};

export type PakkiReactRouteEntry = {
	id: string;
	match: (normalizedPath: string, fullPath: string) => Record<string, string> | null;
	render: (params: Record<string, string>, context: PakkiReactRouteRenderContext) => ReactNode;
	preload?: () => Promise<unknown>;
	wide?: boolean;
	chromeless?: boolean;
	/** Consume shared element geometry before the next paint. */
	sharedMotion?: boolean;
};

export type PakkiReactRouteMatch = {
	entry: PakkiReactRouteEntry;
	params: Record<string, string>;
	context: PakkiReactRouteRenderContext;
};

export function parsePakkiRouteContext(fullPath: string): PakkiReactRouteRenderContext {
	const hashIndex = fullPath.indexOf('#');
	const beforeHash = hashIndex >= 0 ? fullPath.slice(0, hashIndex) : fullPath;
	const rawHash = hashIndex >= 0 ? fullPath.slice(hashIndex + 1) : '';
	const queryIndex = beforeHash.indexOf('?');
	const rawPathname = queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash;
	const rawQuery = queryIndex >= 0 ? beforeHash.slice(queryIndex + 1) : '';
	let hash = rawHash;
	try {
		hash = decodeURIComponent(rawHash);
	} catch {
		hash = rawHash;
	}
	return {
		fullPath,
		pathname: stripQueryAndHash(rawPathname),
		query: new URLSearchParams(rawQuery),
		hash,
	};
}

const entries: PakkiReactRouteEntry[] = [];
const routeListeners = new Set<() => void>();
let registryVersion = 0;

function notifyRouteRegistryListeners(): void {
	registryVersion++;
	for (const listener of [...routeListeners]) {
		listener();
	}
}

export function registerPakkiReactRoute(entry: PakkiReactRouteEntry): () => void {
	const existingIndex = entries.findIndex((item) => item.id === entry.id);
	if (existingIndex >= 0) {
		entries.splice(existingIndex, 1, entry);
	} else {
		entries.push(entry);
	}
	notifyRouteRegistryListeners();
	let removed = false;
	return () => {
		if (removed) return;
		removed = true;
		const idx = entries.indexOf(entry);
		if (idx >= 0) {
			entries.splice(idx, 1);
			notifyRouteRegistryListeners();
		}
	};
}

export function matchPakkiReactRoute(fullPath: string): PakkiReactRouteMatch | null {
	if (entries.length === 0) return null;
	const context = parsePakkiRouteContext(fullPath);
	const normalized = context.pathname;
	for (const entry of entries) {
		const params = entry.match(normalized, fullPath);
		if (params != null) {
			return { entry, params, context };
		}
	}
	return null;
}

export function isPakkiReactRoute(fullPath: string): boolean {
	return matchPakkiReactRoute(fullPath) != null;
}

export function listPakkiReactRoutes(): readonly PakkiReactRouteEntry[] {
	return [...entries];
}

export function getPakkiReactRoutesVersion(): number {
	return registryVersion;
}

export function subscribePakkiReactRoutes(listener: () => void): () => void {
	routeListeners.add(listener);
	return () => {
		routeListeners.delete(listener);
	};
}

export function clearPakkiReactRoutes(): void {
	if (entries.length === 0) return;
	entries.length = 0;
	notifyRouteRegistryListeners();
}
