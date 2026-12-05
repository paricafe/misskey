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
