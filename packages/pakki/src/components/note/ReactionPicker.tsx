/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useState } from 'react';
import { usePakkiCopy, usePakkiEmojis } from '../../core/context.js';
import { readJson, writeJson } from '../../core/storage.js';
import { CustomEmoji } from '../mfm/CustomEmoji.js';
import { UnicodeEmoji } from '../mfm/UnicodeEmoji.js';
import styles from './overlay-controls.module.scss';

const RECENT_KEY = 'pakkiRecentReactions';
const MAX_RECENT = 18;

const UNICODE_PALETTE: readonly { char: string; alias: string }[] = [
	{ char: '❤️', alias: 'heart love red like' },
	{ char: '👍', alias: 'thumbs up like ok' },
	{ char: '😂', alias: 'joy laugh lol haha' },
	{ char: '😮', alias: 'wow surprised open mouth' },
	{ char: '😢', alias: 'cry sad tear' },
	{ char: '🔥', alias: 'fire lit hot flame' },
	{ char: '✨', alias: 'sparkle stars magic' },
	{ char: '🎉', alias: 'tada party congrats' },
	{ char: '🤔', alias: 'think hmm question' },
	{ char: '😍', alias: 'heart eyes love' },
	{ char: '🙏', alias: 'pray thanks please' },
	{ char: '👀', alias: 'eyes look watch' },
	{ char: '💯', alias: '100 hundred perfect' },
	{ char: '😭', alias: 'sob cry loud' },
	{ char: '🥳', alias: 'party celebrate' },
	{ char: '🤝', alias: 'handshake agree' },
	{ char: '🌟', alias: 'star' },
	{ char: '💫', alias: 'dizzy star' },
	{ char: '🐾', alias: 'paw cat nya' },
	{ char: '🌸', alias: 'sakura flower' },
	{ char: '☕', alias: 'coffee tea' },
	{ char: '🍵', alias: 'tea matcha' },
	{ char: '🎵', alias: 'music note' },
	{ char: '🚀', alias: 'rocket launch' },
	{ char: '✅', alias: 'check done ok' },
	{ char: '❌', alias: 'cross no error' },
	{ char: '⚠️', alias: 'warn alert' },
	{ char: '💡', alias: 'idea bulb' },
];

function recordRecentReaction(reaction: string): void {
	const existing = readJson<string[]>(RECENT_KEY);
	const safe = Array.isArray(existing) ? existing.filter((x) => typeof x === 'string') : [];
	const next = [reaction, ...safe.filter((x) => x !== reaction)].slice(0, MAX_RECENT);
	writeJson(RECENT_KEY, next);
}

export function ReactionPicker(props: {
	title?: string;
	onPick: (reaction: string) => void;
	onClose: () => void;
}) {
	const { store: emojis, state: emojiState } = usePakkiEmojis();
	const { t } = usePakkiCopy();
	const [query, setQuery] = useState('');

	useEffect(() => {
		void emojis.ensureLoaded();
	}, [emojis]);

	const recent = useMemo(() => {
		const raw = readJson<string[]>(RECENT_KEY);
		return Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : [];
	}, []);

	const q = query.trim().toLowerCase();

	const filteredCustom = useMemo(() => {
		if (!q) return emojiState.emojis.slice(0, 96);
		return emojis.searchLocalEmojis(q, 96);
	}, [emojiState.emojis, emojis, q]);

	const filteredUnicode = useMemo(() => {
		if (!q) return UNICODE_PALETTE;
		return UNICODE_PALETTE.filter((item) => item.char === q || item.alias.includes(q));
	}, [q]);

	const pick = (reaction: string) => {
		recordRecentReaction(reaction);
		props.onPick(reaction);
		props.onClose();
	};

	const renderEmojiContent = (reaction: string) => {
		if (reaction.startsWith(':') && reaction.endsWith(':')) {
			const clean = reaction.slice(1, -1).replace(/@\.$/, '');
			return <CustomEmoji name={clean} />;
		}
		return <UnicodeEmoji emoji={reaction} />;
	};

	return (
		<div className={styles.pickerCard} data-pakki-reaction-picker="true" onClick={(ev) => ev.stopPropagation()}>
			<div className={styles.pickerHeader}>
				<h2 className={styles.pickerTitle}>{props.title || t('reactionPickerTitle')}</h2>
				<button type="button" className={styles.menuItem} onClick={props.onClose} aria-label={t('cancel')}>
					<i className="ti ti-x" aria-hidden="true" />
				</button>
			</div>

			<input
				type="search"
				autoFocus
				className={styles.pickerSearch}
				placeholder={t('searchEmojiPlaceholder')}
				value={query}
				onChange={(ev) => setQuery(ev.target.value)}
			/>

			<div className={styles.pickerScroll}>
				{!q && recent.length > 0 ? (
					<div>
						<p className={styles.pickerSectionTitle}>Recent</p>
						<div className={styles.pickerGrid}>
							{recent.map((reaction) => (
								<button key={reaction} type="button" className={styles.pickerEmojiBtn} onClick={() => pick(reaction)}>
									{renderEmojiContent(reaction)}
								</button>
							))}
						</div>
					</div>
				) : null}

				{filteredCustom.length > 0 ? (
					<div>
						<p className={styles.pickerSectionTitle}>{t('localEmojisLabel')}</p>
						<div className={styles.pickerGrid}>
							{filteredCustom.map((item) => (
								<button
									key={item.name}
									type="button"
									title={`:${item.name}:`}
									className={styles.pickerEmojiBtn}
									onClick={() => pick(`:${item.name}:`)}
								>
									<CustomEmoji name={item.name} />
								</button>
							))}
						</div>
					</div>
				) : null}

				{filteredUnicode.length > 0 ? (
					<div>
						<p className={styles.pickerSectionTitle}>{t('unicodeEmojisLabel')}</p>
						<div className={styles.pickerGrid}>
							{filteredUnicode.map((item) => (
								<button
									key={item.char}
									type="button"
									title={item.alias}
									className={styles.pickerEmojiBtn}
									onClick={() => pick(item.char)}
								>
									<UnicodeEmoji emoji={item.char} />
								</button>
							))}
						</div>
					</div>
				) : null}
			</div>
		</div>
	);
}
