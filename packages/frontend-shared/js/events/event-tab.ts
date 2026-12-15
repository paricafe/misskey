/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const TIMELINE_EVENT_TAB_KEY = 'event' as const;

export type EventTabIcon = 'sparkle' | 'cake' | 'gift' | 'confetti';

export type ActiveEventTabConfig = {
	id: string;
	enabled: boolean;
	icon: EventTabIcon;
	label?: string;
	title: string;
	localOnly: boolean;
};

export const EVENT_TAB_SVG_PATHS: Record<EventTabIcon, string> = {
	sparkle: 'M12 3.75c.71 4.98 3.27 7.54 8.25 8.25-4.98.71-7.54 3.27-8.25 8.25-.71-4.98-3.27-7.54-8.25-8.25 4.98-.71 7.54-3.27 8.25-8.25Z',
	cake: 'M12 3c.9 1.1 1.5 2 1.5 2.8a1.5 1.5 0 1 1-3 0c0-.8.6-1.7 1.5-2.8ZM5 11.5C5 10.12 6.12 9 7.5 9h9c1.38 0 2.5 1.12 2.5 2.5v2.1c-.82.46-1.56.46-2.34 0-.78-.46-1.55-.46-2.33 0-.78.46-1.55.46-2.33 0-.78-.46-1.55-.46-2.33 0-.78.46-1.55.46-2.33 0-.78-.46-1.52-.46-2.34 0V11.5Zm0 4.4c.82.46 1.56.46 2.34 0 .78-.46 1.55-.46 2.33 0 .78.46 1.55.46 2.33 0 .78-.46 1.55-.46 2.33 0 .78.46 1.55.46 2.33 0 .78-.46 1.52-.46 2.34 0V19a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-3.1Z',
	gift: 'M9.5 4A2.5 2.5 0 0 0 7 6.5c0 .54.17 1.05.47 1.5H4a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h1v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6h1a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1h-3.47c.3-.45.47-.96.47-1.5A2.5 2.5 0 0 0 14.5 4c-1.08 0-1.95.62-2.5 1.5C11.45 4.62 10.58 4 9.5 4Zm0 2c.65 0 1.25.56 1.5 1.5V8H9.5a1 1 0 1 1 0-2Zm5 0a1 1 0 1 1 0 2H13v-.5c.25-.94.85-1.5 1.5-1.5ZM11 10v9H7v-6h4v-3Zm2 0h4v9h-4v-9Z',
	confetti: 'M4.2 19.8a1 1 0 0 0 1.15.2l11.9-5.4a1 1 0 0 0 .3-1.62l-6.53-6.53a1 1 0 0 0-1.62.3L4 18.65a1 1 0 0 0 .2 1.15Zm9.8-15.8a1 1 0 1 0 2 0 1 1 0 0 0-2 0Zm4.5 2.5a1 1 0 1 0 2 0 1 1 0 0 0-2 0Zm-1.5 4.5a1 1 0 1 0 2 0 1 1 0 0 0-2 0Z',
};

export type BuiltinEventPreset = {
	id: string;
	defaultTitle: string;
	defaultIcon: EventTabIcon;
	defaultLocalOnly: boolean;
};

export const BUILTIN_EVENT_PRESETS: readonly BuiltinEventPreset[] = [
	{
		id: 'recap-2026',
		defaultTitle: 'Pari Cafe 2026',
		defaultIcon: 'sparkle',
		defaultLocalOnly: true,
	},
];

export function resolveEventTabSvgPath(icon: EventTabIcon | string | null | undefined): string {
	if (icon && icon in EVENT_TAB_SVG_PATHS) {
		return EVENT_TAB_SVG_PATHS[icon as EventTabIcon];
	}
	return EVENT_TAB_SVG_PATHS.sparkle;
}

export function isEventTabVisibleForUser(
	eventTab: ActiveEventTabConfig | null | undefined,
	opts: { signedIn: boolean; isLocalUser: boolean },
): eventTab is ActiveEventTabConfig {
	if (!eventTab || !eventTab.enabled || !eventTab.id) return false;
	if (eventTab.localOnly && (!opts.signedIn || !opts.isLocalUser)) return false;
	return true;
}

export function createDefaultEventTabConfig(presetId = 'recap-2026'): ActiveEventTabConfig {
	const preset = BUILTIN_EVENT_PRESETS.find((p) => p.id === presetId) ?? BUILTIN_EVENT_PRESETS[0]!;
	return {
		id: preset.id,
		enabled: false,
		icon: preset.defaultIcon,
		label: '',
		title: preset.defaultTitle,
		localOnly: preset.defaultLocalOnly,
	};
}
