/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { EventEmitter } from 'eventemitter3';
import * as Misskey from 'misskey-js';
import { onBeforeUnmount } from 'vue';

export type NoteStreamUpdatedPayload = {
	id: Misskey.entities.Note['id'];
	hasFiles: boolean;
	cw?: string | null;
	text?: string | null;
	updatedAt?: string;
	visibility?: Misskey.entities.Note['visibility'];
	tags?: string[];
	emojis?: Record<string, string>;
	fileIds?: string[];
	files?: Misskey.entities.DriveFile[];
	poll?: Misskey.entities.Note['poll'];
	pollVotesReset?: boolean;
};

type Events = {
	clientNotification: (notification: Misskey.entities.Notification) => void;
	notePosted: (note: Misskey.entities.Note) => void;
	noteUpdated: (note: Misskey.entities.Note) => void;
	noteStreamUpdated: (payload: NoteStreamUpdatedPayload) => void;
	noteDeleted: (noteId: Misskey.entities.Note['id']) => void;
	noteRemovedFromAntenna: (antennaId: Misskey.entities.Antenna['id'], noteId: Misskey.entities.Note['id']) => void;
	driveFileCreated: (file: Misskey.entities.DriveFile) => void;
	driveFilesUpdated: (files: Misskey.entities.DriveFile[]) => void;
	driveFilesDeleted: (files: Misskey.entities.DriveFile[]) => void;
	driveFoldersUpdated: (folders: Misskey.entities.DriveFolder[]) => void;
	driveFoldersDeleted: (folders: Misskey.entities.DriveFolder[]) => void;
};

export const globalEvents = new EventEmitter<Events>();

export function useGlobalEvent<T extends keyof Events>(
	event: T,
	callback: EventEmitter.EventListener<Events, T>,
): void {
	globalEvents.on(event, callback);
	onBeforeUnmount(() => {
		globalEvents.off(event, callback);
	});
}
