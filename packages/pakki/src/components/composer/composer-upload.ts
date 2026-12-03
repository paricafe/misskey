/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiApiClientLike } from '../../core/api.js';
import type { entities } from 'misskey-js';

export type PakkiUploadProgress = {
	loaded: number;
	total: number;
	percent: number;
};

export function uploadDriveFile(opts: {
	client: PakkiApiClientLike;
	file: File;
	folderId?: string | null;
	isSensitive?: boolean;
	comment?: string | null;
	onProgress?: (progress: PakkiUploadProgress) => void;
	signal?: AbortSignal;
}): Promise<entities.DriveFile> {
	return new Promise((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		const endpoint = `${opts.client.origin}/api/drive/files/create`;
		xhr.open('POST', endpoint, true);

		if (opts.client.credential) {
			xhr.setRequestHeader('Authorization', `Bearer ${opts.client.credential}`);
		}

		const cleanupAbort = () => {
			if (opts.signal) {
				opts.signal.removeEventListener('abort', onAbort);
			}
		};

		const onAbort = () => {
			xhr.abort();
			cleanupAbort();
			reject(new Error('Upload canceled'));
		};

		if (opts.signal?.aborted) {
			onAbort();
			return;
		}
		if (opts.signal) {
			opts.signal.addEventListener('abort', onAbort);
		}

		xhr.upload.onprogress = (ev) => {
			if (!ev.lengthComputable || !opts.onProgress) return;
			const percent = ev.total > 0 ? Math.min(100, Math.round((ev.loaded / ev.total) * 100)) : 0;
			opts.onProgress({ loaded: ev.loaded, total: ev.total, percent });
		};

		xhr.onload = () => {
			cleanupAbort();
			if (xhr.status >= 200 && xhr.status < 300) {
				try {
					const parsed = JSON.parse(xhr.responseText) as entities.DriveFile;
					resolve(parsed);
				} catch {
					reject(new Error('Invalid upload response'));
				}
				return;
			}
			reject(new Error(`Upload failed (${xhr.status})`));
		};

		xhr.onerror = () => {
			cleanupAbort();
			reject(new Error('Network upload error'));
		};

		const formData = new FormData();
		formData.append('file', opts.file);
		formData.append('name', opts.file.name);
		if (opts.folderId) formData.append('folderId', opts.folderId);
		if (opts.isSensitive != null) formData.append('isSensitive', String(opts.isSensitive));
		if (opts.comment) formData.append('comment', opts.comment);
		xhr.send(formData);
	});
}

export async function updateDriveFileMeta(
	client: PakkiApiClientLike,
	fileId: string,
	patch: { isSensitive?: boolean; comment?: string | null },
): Promise<entities.DriveFile> {
	return client.request('drive/files/update', {
		fileId,
		...patch,
	});
}
