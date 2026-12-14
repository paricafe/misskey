/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createContext, createElement, useContext, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { PakkiBridge, PakkiBridgeActions, PakkiSnapshot } from './types.js';

const PakkiHostContext = createContext<PakkiBridge | null>(null);

export function PakkiHostProvider({
	bridge,
	children,
}: {
	bridge: PakkiBridge;
	children?: ReactNode;
}) {
	return createElement(PakkiHostContext.Provider, { value: bridge }, children);
}

const noopSubscribe = () => () => {};
const nullSnapshot = (): PakkiSnapshot | null => null;

export function useOptionalPakkiBridge(): PakkiBridge | null {
	return useContext(PakkiHostContext);
}

export function useOptionalPakkiSnapshot(): PakkiSnapshot | null {
	const bridge = useContext(PakkiHostContext);
	return useSyncExternalStore(
		bridge ? bridge.subscribe : noopSubscribe,
		bridge ? bridge.getSnapshot : nullSnapshot,
		bridge ? bridge.getSnapshot : nullSnapshot,
	);
}

// Repeated feed elements should not all render when only navigation or unread counts change.
export function usePakkiSnapshotField<K extends keyof PakkiSnapshot>(key: K): PakkiSnapshot[K] | undefined {
	const bridge = useContext(PakkiHostContext);
	const read = () => bridge?.getSnapshot()[key];
	return useSyncExternalStore(bridge?.subscribe ?? noopSubscribe, read, read);
}

export function usePakkiBridge(): PakkiBridge {
	const bridge = useContext(PakkiHostContext);
	if (!bridge) {
		throw new Error('usePakkiBridge must be used inside PakkiHostProvider');
	}
	return bridge;
}

export function usePakkiSnapshot(): PakkiSnapshot {
	const bridge = usePakkiBridge();
	return useSyncExternalStore(bridge.subscribe, bridge.getSnapshot, bridge.getSnapshot);
}

export function usePakkiActions(): PakkiBridgeActions {
	return usePakkiBridge().actions;
}
