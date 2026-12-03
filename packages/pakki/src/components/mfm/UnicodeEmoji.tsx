/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useState } from 'react';
import { usePakkiPreferences } from '../../core/context.js';
import { charToEmojiImageUrl, colorizeNativeEmoji } from '../../core/emojis.js';
import styles from './mfm.module.scss';

export function UnicodeEmoji(props: {
	emoji: string;
	className?: string;
}) {
	const { state: prefs } = usePakkiPreferences();
	const [imgFailed, setImgFailed] = useState(false);

	const imageUrl = imgFailed ? null : charToEmojiImageUrl(props.emoji, prefs.emojiStyle);
	if (!imageUrl) {
		return (
			<span className={`${styles.nativeEmoji} ${props.className ?? ''}`}>
				{colorizeNativeEmoji(props.emoji)}
			</span>
		);
	}

	return (
		<img
			src={imageUrl}
			alt={props.emoji}
			title={props.emoji}
			className={`${styles.inlineEmoji} ${props.className ?? ''}`}
			loading="lazy"
			decoding="async"
			draggable={false}
			onError={() => setImgFailed(true)}
		/>
	);
}
