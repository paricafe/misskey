/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { normalizeCustomEmojiName } from '@@/js/emoji-name.js';
import { pakkiSelectDialog, pakkiActions, pakkiSuccess } from '@/overlays/PakkiOverlayHost.js';
import { i18n } from '@/runtime/i18n.js';
import { commitPref, getPref } from '@/runtime/preferences.js';
import { getCustomEmoji } from '@/runtime/session.js';

export function makeEmojiMuteKey(props: { name: string; host?: string | null }): string {
	return props.name.startsWith(':')
		? props.name
		: `:${props.name}${props.host ? `@${props.host}` : ''}:`;
}

export function extractCustomEmojiName(name: string): string {
	return normalizeCustomEmojiName(name).split('@')[0] ?? name;
}

export function extractCustomEmojiHost(name: string): string | null {
	const index = name.indexOf('@');
	if (index === -1) return null;
	const rawHost = name.substring(index + 1, name.length - 1);
	return rawHost === '' || rawHost === '.' ? null : rawHost;
}

export function resolveEmojiMuteKey(rawKey: string): string {
	if (rawKey.startsWith(':') && rawKey.endsWith(':') && rawKey.length >= 2) {
		return makeEmojiMuteKey({
			name: extractCustomEmojiName(rawKey),
			host: extractCustomEmojiHost(rawKey),
		});
	}
	const atIdx = rawKey.indexOf('@');
	if (atIdx > 0 && !/\s/.test(rawKey)) {
		const name = rawKey.slice(0, atIdx);
		const rawHost = rawKey.slice(atIdx + 1);
		const emojiHost = rawHost === '' || rawHost === '.' ? null : rawHost;
		return makeEmojiMuteKey({ name, host: emojiHost });
	}
	if (getCustomEmoji(rawKey) || /^[a-z0-9_+-]+$/i.test(rawKey)) {
		return makeEmojiMuteKey({ name: rawKey, host: null });
	}
	return rawKey;
}

export function muteEmoji(emoji: string): void {
	const key = resolveEmojiMuteKey(emoji);
	const prev = getPref('mutingEmojis');
	if (!prev.includes(key)) {
		commitPref('mutingEmojis', [...prev, key]);
	}
}

export function unmuteEmoji(emoji: string): void {
	const key = resolveEmojiMuteKey(emoji);
	const prev = getPref('mutingEmojis');
	commitPref('mutingEmojis', prev.filter((item) => item !== key));
}

export async function addToEmojiPalette(emoji: string): Promise<void> {
	const palettes = getPref('emojiPalettes');
	const forMain = getPref('emojiPaletteForMain');
	const forReaction = getPref('emojiPaletteForReaction');
	const res = await pakkiSelectDialog<string>({
		title: i18n.ts.chooseEmojiPalette,
		default: forMain ?? forReaction ?? palettes[0]?.id,
		items: palettes.map((palette) => ({
			label: palette.name || `(${i18n.ts.noName})`,
			caption: forMain === palette.id
				? i18n.ts._emojiPalette.paletteForMain
				: forReaction === palette.id
					? i18n.ts._emojiPalette.paletteForReaction
					: undefined,
			value: palette.id,
		})),
	});
	if (res.canceled || res.result == null) return;

	const target = palettes.find((p) => p.id === res.result);
	if (!target) return;

	let emojis = [...target.emojis];
	if (!emojis.includes(emoji)) {
		emojis.push(emoji);
	} else {
		const posRes = await pakkiActions<'prepend' | 'append' | 'doNothing'>({
			type: 'warning',
			text: i18n.ts.emojiPaletteAlreadyAddedConfirm,
			actions: [
				{ value: 'prepend', text: i18n.ts.prepend },
				{ value: 'append', text: i18n.ts.append },
				{ value: 'doNothing', text: i18n.ts.doNothing },
			],
		});
		if (posRes.canceled || posRes.result === 'doNothing' || !posRes.result) return;
		emojis = emojis.filter((item) => item !== emoji);
		if (posRes.result === 'append') emojis.push(emoji);
		else emojis.unshift(emoji);
	}

	commitPref('emojiPalettes', palettes.map((p) => (p.id === target.id ? { ...p, emojis } : p)));
	await pakkiSuccess();
}
