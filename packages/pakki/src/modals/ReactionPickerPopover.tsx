/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { i18n } from '@/core/i18n.js';
import { closeReactionPicker, useOverlaySnapshot } from '@/core/overlay.js';
import { usePref } from '@/core/preferences.js';
import { getCustomEmojis } from '@/core/session.js';
import styles from '@/modals/modals.module.scss';

const DEFAULT_PALETTE = ['👍', '❤️', '😂', '😮', '😢', '🎉', '👀', '🙏', '🔥', '💯'];

export const ReactionPickerPopover = memo(() => {
	const { modals } = useOverlaySnapshot();
	const picker = modals.reactionPicker;
	const emojiPalettes = usePref('emojiPalettes');
	const emojiPaletteForReaction = usePref('emojiPaletteForReaction');
	const [query, setQuery] = useState('');

	useEffect(() => {
		if (!picker) return;
		setQuery('');
		const onKey = (ev: KeyboardEvent) => {
			if (ev.key === 'Escape') closeReactionPicker();
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [picker]);

	const activePalette = useMemo(() => {
		const matched = emojiPaletteForReaction
			? emojiPalettes.find((p) => p.id === emojiPaletteForReaction)
			: emojiPalettes[0];
		return matched?.emojis?.length ? matched.emojis : DEFAULT_PALETTE;
	}, [emojiPaletteForReaction, emojiPalettes]);

	const customEmojis = useMemo(() => {
		const list = getCustomEmojis();
		const q = query.trim().toLowerCase();
		if (!q) return list.slice(0, 60);
		return list.filter((e) => e.name.toLowerCase().includes(q) || e.aliases?.some((a) => a.toLowerCase().includes(q))).slice(0, 60);
	}, [query]);

	if (!picker) return null;

	const baseList = activePalette;
	const filteredUnicode = query.trim()
		? baseList.filter((e) => e.toLowerCase().includes(query.trim().toLowerCase()))
		: baseList;

	return createPortal(
		<div className={styles.backdrop} onClick={closeReactionPicker}>
			<div className={styles.dialogBox} onClick={(ev) => ev.stopPropagation()}>
				<h3 className={styles.dialogTitle}>{i18n.ts.reaction}</h3>
				<input
					className={styles.dialogInput}
					type="search"
					placeholder={i18n.ts.search}
					value={query}
					onChange={(e) => setQuery(e.target.value)}
					autoFocus
				/>
				<div className={styles.pickerGrid}>
					{filteredUnicode.map((emoji) => (
						<button
							key={emoji}
							type="button"
							className={styles.pickerEmojiBtn}
							onClick={() => {
								const fn = picker.onChosen;
								closeReactionPicker();
								fn(emoji);
							}}
						>
							<span>{emoji}</span>
						</button>
					))}
					{customEmojis.map((ce) => (
						<button
							key={ce.name}
							type="button"
							className={styles.pickerEmojiBtn}
							title={`:${ce.name}:`}
							onClick={() => {
								const fn = picker.onChosen;
								closeReactionPicker();
								fn(`:${ce.name}:`);
							}}
						>
							<img src={ce.url} alt={`:${ce.name}:`} />
						</button>
					))}
				</div>
				<div className={styles.dialogActions}>
					<button type="button" className={styles.btn} onClick={closeReactionPicker}>
						{i18n.ts.close}
					</button>
				</div>
			</div>
		</div>,
		window.document.body,
	);
});
