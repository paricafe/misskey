/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { PakkiReactionIcon } from '../note/PakkiReactionIcon.js';
import { PakkiTooltip } from '../overlays/PakkiTooltip.js';
import { h } from '../shell/h.js';
import styles from './pakki-effects.module.scss';

export type PakkiReactionTooltipProps = {
	showing: boolean;
	reaction: string;
	anchorElement: HTMLElement | null;
	emojiUrl?: string;
	onClosed?: () => void;
};

export function PakkiReactionTooltip({
	showing,
	reaction,
	anchorElement,
	emojiUrl,
	onClosed,
}: PakkiReactionTooltipProps) {
	return h(PakkiTooltip, {
		showing,
		anchorElement,
		maxWidth: 340,
		onClosed,
		content: h('div', { className: styles.reactionTooltipRoot },
			h(PakkiReactionIcon, {
				reaction,
				emojiUrl,
				noStyle: true,
				className: styles.reactionTooltipIcon,
			}),
			h('div', { className: styles.reactionTooltipName }, reaction.replace('@.', '')),
		),
	});
}
