/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const MAX_NOTE_TEXT_LENGTH = 3000;
export const MAX_NOTE_FILES = 16;
export const USER_ONLINE_THRESHOLD = 1000 * 60 * 10;
export const USER_ACTIVE_THRESHOLD = 1000 * 60 * 60 * 24 * 3;
export const PER_NOTE_REACTION_USER_PAIR_CACHE_MAX = 16;
export const MAX_USER_EMOJIS = 128;
export const MAX_CHANNEL_PINNED_NOTES = 50;
export const MAX_PAGE_BLOCKS = 1024; // 入れ子を含む
export const MAX_PAGE_BLOCK_DEPTH = 6; // 最上位のセクションの見出しはh2のため、h6のセクションの中身まで
export const DB_MAX_NOTE_TEXT_LENGTH = 8192;
export const DB_MAX_IMAGE_COMMENT_LENGTH = 512;

export const FILE_TYPE_IMAGE = [
	'image/png', 'image/gif', 'image/jpeg', 'image/webp', 'image/avif',
	'image/apng', 'image/bmp', 'image/tiff', 'image/x-icon',
];

export const FILE_TYPE_BROWSERSAFE = [
	...FILE_TYPE_IMAGE,
	'audio/opus', 'video/ogg', 'audio/ogg', 'application/ogg',
	'video/quicktime', 'video/mp4', 'audio/mp4', 'video/x-m4v', 'audio/x-m4a', 'video/3gpp', 'video/3gpp2',
	'video/mpeg', 'audio/mpeg', 'video/webm', 'audio/webm', 'audio/aac',
	'audio/flac', 'audio/wav', 'audio/x-flac', 'audio/vnd.wave',
];
