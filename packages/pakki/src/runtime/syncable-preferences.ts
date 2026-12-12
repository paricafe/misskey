/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiPrefMap } from './pref-defaults.js';

const flag = (value: unknown) => typeof value === 'boolean';
const compression = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 3;
const preset = (value: unknown) => value != null && typeof value === 'object'
	&& 'id' in value && typeof value.id === 'string' && 'name' in value && typeof value.name === 'string';

// Only preferences with a per-item sync control may enter the account registry.
const validators = {
	disableShowingAnimatedImages: flag,
	animatedMfm: flag,
	useBlurEffect: flag,
	useBlurEffectForModal: flag,
	reactionsDisplaySize: v => v === 'small' || v === 'medium' || v === 'large',
	limitWidthOfReaction: flag,
	emojiStyle: v => v === 'native' || v === 'twemoji' || v === 'fluent' || v === 'fluentEmoji',
	defaultNoteVisibility: v => v === 'public' || v === 'home' || v === 'followers' || v === 'specified',
	rememberNoteVisibility: flag,
	defaultNoteLocalOnly: flag,
	keepCw: flag,
	nsfw: v => v === 'respect' || v === 'force' || v === 'ignore',
	showClipButtonInNoteFooter: flag,
	showReactionsCount: flag,
	numberOfPageCache: v => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 20,
	dataSaver: v => v != null && typeof v === 'object' && !Array.isArray(v)
		&& ['media', 'avatar', 'urlPreviewThumbnail', 'disableUrlPreview'].every(k => Object.hasOwn(v, k))
		&& Object.values(v).every(flag),
	showSoftWordMutedWord: flag,
	mutingEmojis: v => Array.isArray(v) && v.every(item => typeof item === 'string'),
	keepOriginalFilename: flag,
	watermarkPresets: v => Array.isArray(v) && v.every(item => preset(item) && Array.isArray(item.layers)),
	imageFramePresets: v => Array.isArray(v) && v.every(item => preset(item) && item.params != null && typeof item.params === 'object'),
	defaultWatermarkPresetId: v => v === null || typeof v === 'string',
	defaultImageCompressionLevel: compression,
	defaultVideoCompressionLevel: compression,
} satisfies Partial<Record<keyof PakkiPrefMap, (value: unknown) => boolean>>;

export const syncablePreferences = Object.keys(validators);

export function validSyncedPreference(key: string, value: unknown): boolean {
	return Object.hasOwn(validators, key) && validators[key as keyof typeof validators](value);
}
