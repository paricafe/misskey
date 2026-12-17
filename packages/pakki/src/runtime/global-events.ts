/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import type { PakkiGlobalEventMap } from '@/runtime/types.js';

export type PakkiNavMove = {
	kind: 'primary' | 'add' | 'remove' | 'drawer' | 'more';
	itemId: string;
	targetId: string | null;
	position: 'before' | 'after';
	fromPrimary?: boolean;
};

export type HostGlobalEventMap = PakkiGlobalEventMap & {
	mainStreamConnected: void;
	timelineLayoutEdited: void;
	preferenceSyncEdited: void;
	navLayoutEdited: PakkiNavMove;
	registryUpdated: { scope?: string[]; key: string; value: unknown };
	clientNotification: Misskey.entities.Notification;
	announcementCreated: { announcement: Misskey.entities.Announcement };
	driveFileCreated: Misskey.entities.DriveFile;
	driveFilesUpdated: Misskey.entities.DriveFile[];
	driveFilesDeleted: Misskey.entities.DriveFile[];
	driveFoldersUpdated: Misskey.entities.DriveFolder[];
	driveFoldersDeleted: Misskey.entities.DriveFolder[];
};

const listeners = new Map<keyof HostGlobalEventMap, Set<(payload: any) => void>>();

export function subscribeGlobalEvent<K extends keyof HostGlobalEventMap>(
	event: K,
	listener: (payload: HostGlobalEventMap[K]) => void,
): () => void {
	let set = listeners.get(event);
	if (!set) {
		set = new Set();
		listeners.set(event, set);
	}
	set.add(listener as (payload: any) => void);
	return () => {
		set?.delete(listener as (payload: any) => void);
	};
}

export function emitGlobalEvent<K extends keyof HostGlobalEventMap>(
	event: K,
	payload?: HostGlobalEventMap[K],
): void {
	const set = listeners.get(event);
	if (!set) return;
	for (const fn of [...set]) {
		fn(payload);
	}
}
