/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const pakkiEmojiStyles = {
	native: null,
	twemoji: 'Twemoji',
	fluent: 'Fluent Emoji',
	blobmoji: 'Blobmoji',
	noto: 'Noto Emoji',
};

export type PakkiEmojiStyle = keyof typeof pakkiEmojiStyles | 'fluentEmoji';

export const DEFAULT_PAKKI_EMOJI_STYLE: PakkiEmojiStyle = 'blobmoji';

export function isPakkiEmojiStyle(value: unknown): value is PakkiEmojiStyle {
	return typeof value === 'string' && (value === 'fluentEmoji' || Object.hasOwn(pakkiEmojiStyles, value));
}
