/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useState } from 'react';
import { getEmojiName } from '@@/js/emojilist.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiCustomEmoji, PakkiEmoji } from '../mfm/PakkiMfmEmojiNodes.js';
import { cx, h } from '../shell/h.js';
import styles from './pakki-emoji-picker.module.scss';
import type { PakkiCustomEmojiFolderNode } from './emoji-catalog.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactElement, ReactNode } from 'react';

const EMPTY_EMOJI_LIST: readonly string[] = [];

export type PakkiEmojiPickerSectionProps = {
	emojis: readonly string[];
	disabledEmojis?: ReadonlySet<string>;
	initialShown?: boolean;
	hasChildSection?: boolean;
	customEmojiTree?: readonly PakkiCustomEmojiFolderNode[];
	customEmojisMap?: ReadonlyMap<string, Misskey.entities.EmojiSimple>;
	getCategoryEmojiNames?: (category: string) => readonly string[];
	onChosen: (emoji: string, ev: ReactMouseEvent<HTMLButtonElement>) => void;
	depth?: number;
	children?: ReactNode;
};

function resolveCustomUrl(
	emojiKey: string,
	customEmojisMap?: ReadonlyMap<string, Misskey.entities.EmojiSimple>,
): string | undefined {
	if (!customEmojisMap) return undefined;
	return customEmojisMap.get(emojiKey.replaceAll(':', ''))?.url;
}

export function PakkiEmojiPickerSection({
	emojis,
	disabledEmojis,
	initialShown = false,
	hasChildSection = false,
	customEmojiTree,
	customEmojisMap,
	getCategoryEmojiNames,
	onChosen,
	depth = 0,
	children,
}: PakkiEmojiPickerSectionProps): ReactElement {
	const [shown, setShown] = useState(Boolean(initialShown));
	const emojiExample = emojis[0];

	const isDisabled = useCallback((emoji: string): boolean => {
		return disabledEmojis?.has(emoji) ?? false;
	}, [disabledEmojis]);

	const computeButtonTitle = useCallback((ev: ReactPointerEvent<HTMLButtonElement> | ReactMouseEvent<HTMLButtonElement>) => {
		const elm = ev.currentTarget;
		const emoji = elm.dataset.emoji ?? '';
		elm.title = getEmojiName(emoji);
	}, []);

	const renderEmojiButton = (emoji: string, idx: number, fallbackToImage: boolean) => {
		const disabled = isDisabled(emoji);
		return h('button', {
			key: `${idx}:${emoji}`,
			type: 'button',
			'data-emoji': emoji,
			'aria-label': getEmojiName(emoji),
			className: cx('_button', styles.item),
			disabled,
			onPointerEnter: computeButtonTitle,
			onMouseEnter: computeButtonTitle,
			onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
				if (disabled) return;
				onChosen(emoji, ev);
			},
		},
		emoji[0] === ':'
			? h(PakkiCustomEmoji, {
				className: styles.emoji,
				name: emoji,
				normal: true,
				fallbackToImage,
				url: resolveCustomUrl(emoji, customEmojisMap),
			})
			: h(PakkiEmoji, {
				className: styles.emoji,
				emoji,
			}),
		);
	};

	const sectionBg = depth % 2 === 0 ? 'var(--MI_THEME-panel)' : 'var(--MI_THEME-bg)';
	const sectionStyle = {
		borderBottom: '0.5px solid var(--MI_THEME-divider)',
		backgroundColor: sectionBg,
	};
	const toggleProps = {
		type: 'button' as const,
		className: cx('_button', styles.sectionHeader),
		style: { backgroundColor: sectionBg },
		'aria-expanded': shown,
		onClick: () => setShown((prev) => !prev),
	};

	if (!hasChildSection) {
		return h('section', {
			className: styles.section,
			style: sectionStyle,
		},
		h('button', toggleProps,
		h('i', {
			className: cx('toggle ti-fw', shown ? 'ti ti-chevron-down' : 'ti ti-chevron-up'),
		}),
		emojiExample && h('span', { className: styles.emojiExample },
			emojiExample[0] === ':'
				? h(PakkiCustomEmoji, {
					className: styles.emoji,
					name: emojiExample,
					normal: true,
					fallbackToImage: true,
					url: resolveCustomUrl(emojiExample, customEmojisMap),
				})
				: h(PakkiEmoji, {
					className: styles.emoji,
					emoji: emojiExample,
				}),
		),
		children,
		' (',
		h('i', { className: 'ti ti-mood-smile' }),
		`:${emojis.length})`,
		),
		shown && h('div', { className: styles.body },
			emojis.map((emoji, idx) => renderEmojiButton(emoji, idx, true)),
		),
		);
	}

	return h('section', {
		className: styles.section,
		style: sectionStyle,
	},
	h('button', toggleProps,
	h('i', {
		className: cx('toggle ti-fw', shown ? 'ti ti-chevron-down' : 'ti ti-chevron-up'),
	}),
	' ',
	children,
	' (',
	h('i', { className: 'ti ti-folder ti-fw' }),
	`:${customEmojiTree?.length ?? 0} `,
	h('i', { className: 'ti ti-icons ti-fw' }),
	`:${emojis.length})`,
	),
	shown && h('div', { style: { paddingLeft: '9px' } },
		(customEmojiTree ?? []).map((child) => h(PakkiEmojiPickerSection, {
			key: `custom:${child.category || child.value}`,
			initialShown,
			emojis: getCategoryEmojiNames?.(child.category) ?? EMPTY_EMOJI_LIST,
			disabledEmojis,
			hasChildSection: child.children.length !== 0,
			customEmojiTree: child.children,
			customEmojisMap,
			getCategoryEmojiNames,
			depth: depth + 1,
			onChosen,
		}, child.value || pakkiI18n.ts.other)),
	),
	shown && h('div', { className: styles.body },
		emojis.map((emoji, idx) => renderEmojiButton(emoji, idx, true)),
	),
	);
}
