/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiNoteVisibility } from '@/runtime/types.js';
import { idbGet, idbSet, isSigningOut } from '@/runtime/idb.js';

const PIZZAX_BASE_CHANNEL_NAME = 'native:pizzax::base';

export type LegacyAccountDevicePatch = {
	visibility?: PakkiNoteVisibility;
	localOnly?: boolean;
};

let writeChain: Promise<void> = Promise.resolve();
let pendingCount = 0;
let baseChannel: BroadcastChannel | null = null;
let baseListenerBound = false;

function getBaseChannel(): BroadcastChannel | null {
	if (typeof window === 'undefined' || typeof window.BroadcastChannel !== 'function') return null;
	if (!baseChannel) {
		try {
			baseChannel = new window.BroadcastChannel(PIZZAX_BASE_CHANNEL_NAME);
		} catch {
			return null;
		}
	}
	return baseChannel;
}

export function hasPendingLegacyDeviceSync(): boolean {
	return pendingCount > 0;
}

export async function flushLegacyDeviceSync(): Promise<void> {
	if (pendingCount === 0) return;
	await writeChain;
}

export function resetLegacyDeviceSyncForTests(): void {
	writeChain = Promise.resolve();
	pendingCount = 0;
	baseListenerBound = false;
	if (baseChannel) {
		try {
			baseChannel.close();
		} catch {
		}
		baseChannel = null;
	}
}

export function queueLegacyAccountDevicePatch(
	accountId: string,
	patch: LegacyAccountDevicePatch,
): Promise<void> {
	if (!accountId || isSigningOut()) return Promise.resolve();
	const entries = (Object.entries(patch) as Array<[keyof LegacyAccountDevicePatch, unknown]>)
		.filter(([, value]) => value !== undefined);
	if (entries.length === 0) return Promise.resolve();

	const ch = getBaseChannel();
	if (ch) {
		for (const [key, value] of entries) {
			try {
				ch.postMessage({
					where: 'deviceAccount',
					key,
					value,
					userId: accountId,
				});
			} catch {
			}
		}
	}

	const idbKey = `pizzax::base::${accountId}`;
	pendingCount += 1;
	const job = writeChain.then(async () => {
		if (isSigningOut()) return;
		const prev = (await idbGet(idbKey)) as Record<string, unknown> | undefined;
		if (isSigningOut()) return;
		const next: Record<string, unknown> = prev && typeof prev === 'object' && !Array.isArray(prev)
			? { ...prev }
			: {};
		for (const [key, value] of entries) {
			next[key] = value;
		}
		await idbSet(idbKey, next);
	}).finally(() => {
		pendingCount = Math.max(0, pendingCount - 1);
	});
	writeChain = job.catch(() => {});
	return job;
}

export async function readLegacyAccountDeviceFields(
	accountId: string,
): Promise<{ visibility?: unknown; localOnly?: unknown } | undefined> {
	if (!accountId) return undefined;
	if (pendingCount > 0) {
		await writeChain;
	}
	const raw = (await idbGet(`pizzax::base::${accountId}`)) as unknown;
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
	return raw as { visibility?: unknown; localOnly?: unknown };
}

export function bindLegacyDeviceBroadcastChannel(
	onRemotePatch: (userId: string, key: 'visibility' | 'localOnly', value: unknown) => void,
): void {
	if (baseListenerBound) return;
	const ch = getBaseChannel();
	if (!ch) return;
	baseListenerBound = true;
	try {
		ch.addEventListener('message', (ev: MessageEvent<unknown>) => {
			if (!ev.data || typeof ev.data !== 'object') return;
			const msg = ev.data as { where?: unknown; key?: unknown; value?: unknown; userId?: unknown };
			if (msg.where !== 'deviceAccount' || typeof msg.userId !== 'string') return;
			if (msg.key === 'visibility' || msg.key === 'localOnly') {
				onRemotePatch(msg.userId, msg.key, msg.value);
			}
		});
	} catch {
	}
}
