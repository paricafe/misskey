/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { CSSProperties } from 'react';
import { PakkiCustomEmoji, PakkiEmoji } from '../mfm/PakkiMfmEmojiNodes.js';
import { h } from '../shell/h.js';

export type PakkiReactionIconProps = {
	reaction: string;
	noStyle?: boolean;
	emojiUrl?: string;
	className?: string;
	style?: CSSProperties;
};

export function PakkiReactionIcon({
	reaction,
	noStyle = false,
	emojiUrl,
	className,
	style,
}: PakkiReactionIconProps) {
	if (reaction[0] === ':') {
		return h(PakkiCustomEmoji, {
			name: reaction,
			normal: true,
			noStyle,
			url: emojiUrl,
			fallbackToImage: true,
			className,
			style,
		});
	}

	return h(PakkiEmoji, {
		emoji: reaction,
		noStyle,
		className,
		style,
	});
}
