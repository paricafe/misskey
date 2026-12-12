/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';

export function createMockDriveFile(overrides: Partial<Misskey.entities.DriveFile> = {}): Misskey.entities.DriveFile {
	return {
		id: 'file-1',
		createdAt: '2025-01-01T00:00:00.000Z',
		name: 'image.png',
		type: 'image/png',
		md5: 'deadbeef',
		size: 1234,
		isSensitive: false,
		blurhash: null,
		properties: { width: 100, height: 100 },
		url: 'https://example.com/image.png',
		thumbnailUrl: 'https://example.com/image-thumb.png',
		comment: null,
		folderId: null,
		folder: null,
		userId: 'user-self',
		user: null,
		...overrides,
	};
}
