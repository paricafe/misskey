/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useSyncExternalStore } from 'react';
import { pakkiStorage } from '@/runtime/storage.js';

export type PakkiTipsState = Record<string, boolean>;

const DEFAULT_TIPS: PakkiTipsState = {
	postForm: true,
	postFormUploader: true,
	drive: true,
};

let tipsState: PakkiTipsState = {
	...DEFAULT_TIPS,
	...(pakkiStorage.getItemAsJson<PakkiTipsState>('miux:pakki:tips') ?? {}),
};

const listeners = new Set<() => void>();

function notify(): void {
	pakkiStorage.setItemAsJson('miux:pakki:tips', tipsState);
	for (const fn of [...listeners]) fn();
}

export function getTipsState(): PakkiTipsState {
	return tipsState;
}

export function closeTip(key: string): void {
	tipsState = { ...tipsState, [key]: false };
	notify();
}

export function hideAllTips(): void {
	const next: PakkiTipsState = {};
	for (const k of Object.keys(tipsState)) next[k] = false;
	tipsState = next;
	notify();
}

export function resetAllTips(): void {
	tipsState = { ...DEFAULT_TIPS };
	notify();
}

export function subscribeTips(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useTipsState(): PakkiTipsState {
	return useSyncExternalStore(subscribeTips, getTipsState, getTipsState);
}
