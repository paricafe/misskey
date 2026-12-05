/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { ReactNode } from 'react';
import { stripQueryAndHash } from '../shell/layout-rules.js';

export type PakkiReactRouteEntry = {
	id: string;
	match: (normalizedPath: string) => Record<string, string> | null;
	render: (params: Record<string, string>) => ReactNode;
	wide?: boolean;
};

export type PakkiReactRouteMatch = {
	entry: PakkiReactRouteEntry;
	params: Record<string, string>;
};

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
	const normalized = stripQueryAndHash(fullPath);
	for (const entry of entries) {
		const params = entry.match(normalized);
		if (params != null) {
			return { entry, params };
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
