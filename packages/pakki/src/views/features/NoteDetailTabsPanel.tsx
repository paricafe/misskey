/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { userPage } from '@@/js/user.js';
import { pakkiApi } from '@/core/api.js';
import { ingestNotes } from '@/core/entity-store.js';
import { i18n, tr } from '@/core/i18n.js';
import { navigateTo } from '@/core/router.js';
import { NoteCard } from '@/note/NoteCard.js';
import { ReactionIcon } from '@/note/NoteReactions.js';
import { NoteSub } from '@/note/NoteSub.js';
import { Avatar, TimeText, UserNameText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { Button, Spinner, Tabs } from '@/ui/index.js';
import styles from '@/views/note-detail.module.scss';
import headerStyles from '@/views/page-header.module.scss';
import { ClipPreviewCard } from '@/views/UserCards.js';

type ReactionRecord = { id: string; createdAt: string; user: Misskey.entities.UserDetailed; type: string };
type DetailTab = 'replies' | 'renotes' | 'reactions' | 'clips';
const DETAIL_TABS: readonly DetailTab[] = ['replies', 'renotes', 'reactions', 'clips'];

function resolveDetailTab(raw?: string): DetailTab {
	return raw && DETAIL_TABS.includes(raw as DetailTab) ? (raw as DetailTab) : 'replies';
}

export const NoteDetailTabsPanel = memo(({
	appearNote,
	initialReplies,
	initialRepliesHasMore,
	initialTab,
}: {
	appearNote: Misskey.entities.Note;
	initialReplies: Misskey.entities.Note[];
	initialRepliesHasMore: boolean;
	initialTab?: string;
}) => {
	const [tab, setTab] = useState<DetailTab>(() => resolveDetailTab(initialTab));
	const [replies, setReplies] = useState<Misskey.entities.Note[]>(initialReplies);
	const [repliesHasMore, setRepliesHasMore] = useState(initialRepliesHasMore);
	const [loadingMoreReplies, setLoadingMoreReplies] = useState(false);
	const [renotes, setRenotes] = useState<Misskey.entities.Note[]>([]);
	const [loadingRenotes, setLoadingRenotes] = useState(false);
	const [renotesHasMore, setRenotesHasMore] = useState(false);
	const [loadingMoreRenotes, setLoadingMoreRenotes] = useState(false);
	const [reactions, setReactions] = useState<ReactionRecord[]>([]);
	const [loadingReactions, setLoadingReactions] = useState(false);
	const [reactionsHasMore, setReactionsHasMore] = useState(false);
	const [loadingMoreReactions, setLoadingMoreReactions] = useState(false);
	const [reactionType, setReactionType] = useState<string | null>(null);
	const [clips, setClips] = useState<Misskey.entities.Clip[]>([]);
	const [loadingClips, setLoadingClips] = useState(false);

	useEffect(() => {
		setTab(resolveDetailTab(initialTab));
	}, [initialTab]);

	useEffect(() => {
		setReplies(initialReplies);
		setRepliesHasMore(initialRepliesHasMore);
	}, [appearNote.id, initialReplies, initialRepliesHasMore]);

	useEffect(() => {
		let cancelled = false;
		if (tab === 'renotes') {
			setLoadingRenotes(true);
			void pakkiApi<Misskey.entities.Note[]>('notes/renotes', { noteId: appearNote.id, limit: 20 })
				.then((list) => {
					if (cancelled) return;
					const arr = Array.isArray(list) ? list : [];
					ingestNotes(arr);
					setRenotes(arr);
					setRenotesHasMore(arr.length >= 20);
				})
				.catch(() => {
					if (!cancelled) {
						setRenotes([]);
						setRenotesHasMore(false);
					}
				})
				.finally(() => {
					if (!cancelled) setLoadingRenotes(false);
				});
		} else if (tab === 'reactions') {
			setLoadingReactions(true);
			void pakkiApi<ReactionRecord[]>('notes/reactions', { noteId: appearNote.id, type: reactionType, limit: 30 })
				.then((list) => {
					if (cancelled) return;
					const arr = Array.isArray(list) ? list : [];
					setReactions(arr);
					setReactionsHasMore(arr.length >= 30);
				})
				.catch(() => {
					if (!cancelled) {
						setReactions([]);
						setReactionsHasMore(false);
					}
				})
				.finally(() => {
					if (!cancelled) setLoadingReactions(false);
				});
		} else if (tab === 'clips') {
			setLoadingClips(true);
			void pakkiApi<Misskey.entities.Clip[]>('notes/clips', { noteId: appearNote.id })
				.then((list) => { if (!cancelled) setClips(Array.isArray(list) ? list : []); })
				.catch(() => { if (!cancelled) setClips([]); })
				.finally(() => { if (!cancelled) setLoadingClips(false); });
		}
		return () => { cancelled = true; };
	}, [appearNote.id, reactionType, tab]);

	const loadMoreReplies = async () => {
		if (loadingMoreReplies || !repliesHasMore || replies.length === 0) return;
		setLoadingMoreReplies(true);
		try {
			const lastId = replies[replies.length - 1].id;
			const more = await pakkiApi<Misskey.entities.Note[]>('notes/children', {
				noteId: appearNote.id,
				limit: 30,
				untilId: lastId,
			}).catch(() => []);
			ingestNotes(more);
			setReplies((prev) => {
				const seen = new Set(prev.map((n) => n.id));
				return [...prev, ...more.filter((n) => !seen.has(n.id))];
			});
			setRepliesHasMore(more.length >= 30);
		} finally {
			setLoadingMoreReplies(false);
		}
	};

	const loadMoreRenotes = async () => {
		if (loadingMoreRenotes || !renotesHasMore || renotes.length === 0) return;
		setLoadingMoreRenotes(true);
		try {
			const lastId = renotes[renotes.length - 1].id;
			const more = await pakkiApi<Misskey.entities.Note[]>('notes/renotes', {
				noteId: appearNote.id,
				limit: 20,
				untilId: lastId,
			}).catch(() => []);
			ingestNotes(more);
			setRenotes((prev) => {
				const seen = new Set(prev.map((n) => n.id));
				return [...prev, ...more.filter((n) => !seen.has(n.id))];
			});
			setRenotesHasMore(more.length >= 20);
		} finally {
			setLoadingMoreRenotes(false);
		}
	};

	const loadMoreReactions = async () => {
		if (loadingMoreReactions || !reactionsHasMore || reactions.length === 0) return;
		setLoadingMoreReactions(true);
		try {
			const lastId = reactions[reactions.length - 1].id;
			const more = await pakkiApi<ReactionRecord[]>('notes/reactions', {
				noteId: appearNote.id,
				type: reactionType,
				limit: 30,
				untilId: lastId,
			}).catch(() => []);
			setReactions((prev) => {
				const seen = new Set(prev.map((r) => r.id));
				return [...prev, ...more.filter((r) => !seen.has(r.id))];
			});
			setReactionsHasMore(more.length >= 30);
		} finally {
			setLoadingMoreReactions(false);
		}
	};

	return (
		<>
			<Tabs
				value={tab}
				onChange={setTab}
				items={[
					{ key: 'replies', label: i18n.ts.replies, icon: 'arrow-back-up' },
					{ key: 'renotes', label: i18n.ts.renotes, icon: 'repeat' },
					{ key: 'reactions', label: i18n.ts.reactions, icon: 'icons' },
					{ key: 'clips', label: tr(i18n.ts.clips, 'Clips'), icon: 'paperclip' },
				]}
			/>

			{tab === 'replies' && (
				<div className={styles.replies}>
					{replies.length === 0 ? (
						<div className={styles.mutedMsg}>{i18n.ts.noNotes}</div>
					) : (
						replies.map((r) => (
							<NoteSub key={r.id} note={r} detail />
						))
					)}
					{repliesHasMore && (
						<div className={headerStyles.moreCenter}>
							<Button size="sm" variant="ghost" loading={loadingMoreReplies} onClick={() => void loadMoreReplies()}>
								{i18n.ts.loadMore}
							</Button>
						</div>
					)}
				</div>
			)}

			{tab === 'renotes' && (
				<div className={styles.replies}>
					{loadingRenotes ? (
						<div className={headerStyles.moreCenter}><Spinner size="sm" /></div>
					) : renotes.length === 0 ? (
						<div className={styles.mutedMsg}>{i18n.ts.nothing}</div>
					) : (
						renotes.map((rn) => (
							rn.text || (rn.files && rn.files.length > 0) ? (
								<NoteCard key={rn.id} note={rn} />
							) : (
								<div key={rn.id} className={styles.renoteRow}>
									<a href={userPage(rn.user)} className={styles.renoteUser} onClick={(ev) => { ev.preventDefault(); navigateTo(userPage(rn.user)); }}>
										<Avatar user={rn.user} className={styles.reactionAvatar} />
										<UserNameText user={rn.user} />
									</a>
									<TimeText time={rn.createdAt} colored />
								</div>
							)
						))
					)}
					{renotesHasMore && (
						<div className={headerStyles.moreCenter}>
							<Button size="sm" variant="ghost" loading={loadingMoreRenotes} onClick={() => void loadMoreRenotes()}>
								{i18n.ts.loadMore}
							</Button>
						</div>
					)}
				</div>
			)}

			{tab === 'reactions' && (
				<div>
					<div className={styles.reactionTabs}>
						<button
							type="button"
							className={cx('_button', styles.reactionTab, reactionType == null && styles.reactionTabActive)}
							onClick={() => setReactionType(null)}
						>
							{i18n.ts.all}
						</button>
						{Object.entries(appearNote.reactions ?? {}).map(([key, count]) => (
							<button
								key={key}
								type="button"
								className={cx('_button', styles.reactionTab, reactionType === key && styles.reactionTabActive)}
								onClick={() => setReactionType(key)}
							>
								<ReactionIcon reaction={key} emojiUrl={appearNote.reactionEmojis?.[key.replace(/^:|:$/g, '')]} />
								<span>{count}</span>
							</button>
						))}
					</div>
					<div className={styles.replies}>
						{loadingReactions ? (
							<div className={headerStyles.moreCenter}><Spinner size="sm" /></div>
						) : reactions.length === 0 ? (
							<div className={styles.mutedMsg}>{i18n.ts.nothing}</div>
						) : (
							reactions.map((rec) => (
								<a
									key={rec.id}
									href={userPage(rec.user)}
									className={styles.reactionRow}
									onClick={(ev) => {
										if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
											ev.preventDefault();
											navigateTo(userPage(rec.user));
										}
									}}
								>
									<ReactionIcon reaction={rec.type} emojiUrl={appearNote.reactionEmojis?.[rec.type.replace(/^:|:$/g, '')]} />
									<Avatar user={rec.user} className={styles.reactionAvatar} />
									<UserNameText user={rec.user} />
								</a>
							))
						)}
						{reactionsHasMore && (
							<div className={headerStyles.moreCenter}>
								<Button size="sm" variant="ghost" loading={loadingMoreReactions} onClick={() => void loadMoreReactions()}>
									{i18n.ts.loadMore}
								</Button>
							</div>
						)}
					</div>
				</div>
			)}

			{tab === 'clips' && (
				<div className={styles.replies}>
					{loadingClips ? (
						<div className={headerStyles.moreCenter}><Spinner size="sm" /></div>
					) : clips.length === 0 ? (
						<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
					) : (
						clips.map((clip) => <ClipPreviewCard key={clip.id} clip={clip} />)
					)}
				</div>
			)}
		</>
	);
});
