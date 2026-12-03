/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useState } from 'react';
import { usePakkiEmojis, usePakkiPreferences, usePakkiSession } from '../../core/context.js';
import styles from './mfm.module.scss';

export function CustomEmoji(props: {
	name: string;
	host?: string | null;
	emojiUrls?: Record<string, string> | null;
	useOriginalSize?: boolean;
	className?: string;
}) {
	const { store: emojis } = usePakkiEmojis();
	const { state: prefs } = usePakkiPreferences();
	const { state: sessionState } = usePakkiSession();
	const [failedUrl, setFailedUrl] = useState<string | null>(null);

	const url = emojis.resolveCustomEmojiUrl({
		name: props.name,
		host: props.host,
		emojiUrls: props.emojiUrls,
		mediaProxy: sessionState.meta.mediaProxy,
		useOriginalSize: props.useOriginalSize,
		disableAnimated: prefs.disableAnimatedImages,
		fallbackToEndpoint: false,
	});

	if (!url || failedUrl === url) {
		return (
			<span className={`${styles.fallbackEmojiText} ${props.className ?? ''}`}>
				:{props.name}:
			</span>
		);
	}

	return (
		<img
			src={url}
			alt={`:${props.name}:`}
			title={`:${props.name}:`}
			className={`${styles.inlineEmoji} ${props.className ?? ''}`}
			loading="lazy"
			decoding="async"
			draggable={false}
			onError={() => setFailedUrl(url)}
		/>
	);
}
