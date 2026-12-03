/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useRef, useState } from 'react';
import { fetchThreadConversationCached } from '../../core/caches.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiPreferences, usePakkiSession } from '../../core/context.js';
import { appendStaticFlag } from '../../core/emojis.js';
import { easeOutCubic, easeOutQuart, lerp, remapProgress, runPakkiTween, shouldAnimatePakki } from '../../core/motion.js';
import { NoteCard } from '../note/NoteCard.js';
import styles from './thread.module.scss';
import type { entities } from 'misskey-js';

export function ThreadFold(props: {
	inlineNotes: readonly entities.Note[];
	hasCollapsedGapAbove: boolean;
	gapFetchNoteId: string | null;
	gapUpperBoundId: string | null;
	skipNoteIds?: ReadonlySet<string>;
	compact?: boolean;
}) {
	const { store: session } = usePakkiSession();
	const { state: prefs } = usePakkiPreferences();
	const { store: overlay } = usePakkiOverlay();
	const { t, format } = usePakkiCopy();

	const [expanded, setExpanded] = useState(false);
	const [loading, setLoading] = useState(false);
	const [fetchedNotes, setFetchedNotes] = useState<entities.Note[]>([]);

	const dotsRef = useRef<HTMLSpanElement | null>(null);
	const listRef = useRef<HTMLDivElement | null>(null);

	const effectiveNotes = fetchedNotes.length > 0 ? fetchedNotes : props.inlineNotes;
	if (!props.hasCollapsedGapAbove && props.inlineNotes.length === 0) return null;

	const animateMorph = (expanding: boolean, done: () => void) => {
		const dotsEl = dotsRef.current;
		const listEl = listRef.current;
		if (!shouldAnimatePakki() || (!dotsEl && !listEl)) {
			done();
			return;
		}
		const durationMs = expanding ? 480 : 380;
		const motion = runPakkiTween({
			from: expanding ? 0 : 1,
			to: expanding ? 1 : 0,
			durationMs,
			easing: expanding ? easeOutQuart : easeOutCubic,
			onUpdate: (p) => {
				if (dotsEl) {
					const dotOpacity = 1 - remapProgress(p, 0, 0.45);
					dotsEl.style.opacity = dotOpacity.toFixed(3);
					dotsEl.style.transform = `scale(${lerp(0.75, 1, dotOpacity).toFixed(4)})`;
				}
				if (listEl) {
					const listProgress = remapProgress(p, 0.16, 1);
					listEl.style.opacity = listProgress.toFixed(3);
					listEl.style.transform = `translate3d(0, ${lerp(-6, 0, listProgress).toFixed(2)}px, 0)`;
				}
			},
			onComplete: done,
		});
		return motion;
	};

	const handleToggle = async () => {
		if (loading) return;
		if (expanded) {
			animateMorph(false, () => setExpanded(false));
			return;
		}

		if (props.hasCollapsedGapAbove && props.gapFetchNoteId && fetchedNotes.length === 0) {
			setLoading(true);
			let fetchFailed = false;
			try {
				const raw = await fetchThreadConversationCached(session.getClient(), props.gapFetchNoteId);
				const filtered: entities.Note[] = [];
				for (const item of raw) {
					if (props.gapUpperBoundId && item.id === props.gapUpperBoundId) {
						filtered.length = 0;
						continue;
					}
					if (!props.skipNoteIds?.has(item.id)) {
						filtered.push(item);
					}
				}
				const combined = [...props.inlineNotes, ...filtered.filter((n) => !props.inlineNotes.some((i) => i.id === n.id))];
				setFetchedNotes(combined);
			} catch (err) {
				fetchFailed = true;
				overlay.toast(err instanceof Error ? err.message : 'Failed to load thread', 'error');
			} finally {
				setLoading(false);
			}
			if (fetchFailed && props.inlineNotes.length === 0) {
				return;
			}
		}

		setExpanded(true);
		window.requestAnimationFrame(() => {
			animateMorph(true, () => {});
		});
	};

	const previewUsers = effectiveNotes.slice(0, 3).map((n) => n.user);

	return (
		<div
			data-pakki-thread-fold="true"
			className={props.compact ? styles.foldCompact : undefined}
		>
			{expanded && effectiveNotes.length > 0 ? (
				<div ref={listRef} className={styles.inlineAncestors}>
					{effectiveNotes.map((item) => (
						<div key={item.id} className={styles.inlineAncestorItem}>
							<div className={styles.inlineTopStub} aria-hidden="true" />
							<div className={styles.inlineAncestorSpine} aria-hidden="true" />
							<NoteCard note={item} compact={props.compact} embedded hideReplyHeader />
						</div>
					))}
				</div>
			) : null}

			<div className={styles.foldRow}>
				<div className={styles.foldSpineThrough} aria-hidden="true" />
				<button
					type="button"
					className={styles.foldTrigger}
					data-pakki-thread-fold-btn="true"
					disabled={loading}
					onClick={() => void handleToggle()}
				>
					<span ref={dotsRef} className={styles.foldDotsWrap} aria-hidden="true">
						<span className={styles.foldDot} />
						<span className={styles.foldDot} />
						<span className={styles.foldDot} />
					</span>
					{previewUsers.length > 0 ? (
						<span className={styles.foldAvatarRow}>
							{previewUsers.map((u) => (
								<img
									key={u.id}
									src={appendStaticFlag(u.avatarUrl, prefs.disableAnimatedImages)}
									alt=""
									className={styles.foldAvatarMini}
								/>
							))}
						</span>
					) : null}
					<span>
						{expanded
							? t('collapseThread')
							: effectiveNotes.length > 0
								? format('expandCollapsedNotes', { count: effectiveNotes.length })
								: t('expandThread')}
					</span>
				</button>
			</div>
		</div>
	);
}
