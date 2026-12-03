/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { usePakkiCopy, usePakkiPreferences } from '../../core/context.js';
import { normalizeReactionKey } from '../../core/emojis.js';
import { CustomEmoji } from '../mfm/CustomEmoji.js';
import { UnicodeEmoji } from '../mfm/UnicodeEmoji.js';
import styles from './note.module.scss';

export function NoteReactions(props: {
	reactions: Record<string, number>;
	reactionEmojis?: Record<string, string>;
	myReaction?: string | null;
	authorHost?: string | null;
	onToggleReaction: (reaction: string) => void;
	onOpenPicker: () => void;
}) {
	const { state: prefs } = usePakkiPreferences();
	const { t } = usePakkiCopy();
	if (prefs.disableReactionsViewer) return null;

	const entries = Object.entries(props.reactions).filter(([, count]) => count > 0);
	if (entries.length === 0) return null;

	const normalizedMine = props.myReaction ? normalizeReactionKey(props.myReaction) : null;

	const renderEmoji = (reaction: string) => {
		if (reaction.startsWith(':') && reaction.endsWith(':')) {
			const clean = reaction.slice(1, -1);
			const atIdx = clean.indexOf('@');
			const name = atIdx >= 0 ? clean.slice(0, atIdx) : clean;
			const rawHost = atIdx >= 0 ? clean.slice(atIdx + 1) : '';
			const host = rawHost && rawHost !== '.' ? rawHost : rawHost === '.' ? null : props.authorHost;
			return (
				<CustomEmoji
					name={name}
					host={host}
					emojiUrls={props.reactionEmojis}
					className={styles.reactionEmoji}
				/>
			);
		}
		return <UnicodeEmoji emoji={reaction} className={styles.reactionEmoji} />;
	};

	return (
		<div className={styles.reactionsRow} onClick={(ev) => ev.stopPropagation()}>
			{entries.map(([reaction, count]) => {
				const isMine = normalizedMine != null && normalizeReactionKey(reaction) === normalizedMine;
				return (
					<button
						key={reaction}
						type="button"
						aria-pressed={isMine}
						className={`${styles.reactionChip} ${isMine ? styles.reactionChipActive : ''}`}
						onClick={() => props.onToggleReaction(reaction)}
					>
						{renderEmoji(reaction)}
						<span className={styles.reactionCount}>{count}</span>
					</button>
				);
			})}
			<button
				type="button"
				className={styles.reactionChip}
				aria-label={t('react')}
				onClick={props.onOpenPicker}
			>
				<i className="ti ti-plus" aria-hidden="true" />
			</button>
		</div>
	);
}
