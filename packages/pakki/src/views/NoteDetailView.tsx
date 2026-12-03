/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import { fetchThreadConversationCached } from '../core/caches.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiRouter, usePakkiSession } from '../core/context.js';
import { MfmRenderer } from '../components/mfm/MfmRenderer.js';
import { Acct } from '../components/motion/Acct.js';
import { CustomEmoji } from '../components/mfm/CustomEmoji.js';
import { UnicodeEmoji } from '../components/mfm/UnicodeEmoji.js';
import { NoteCard } from '../components/note/NoteCard.js';
import styles from './views.module.scss';
import type { entities } from 'misskey-js';

export function NoteDetailView(props: {
	noteId: string;
	tab?: string;
}) {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: overlay } = usePakkiOverlay();
	const { store: router } = usePakkiRouter();
	const { t, format } = usePakkiCopy();

	const [focalNote, setFocalNote] = useState<entities.Note | null>(null);
	const [ancestors, setAncestors] = useState<entities.Note[]>([]);
	const [replies, setReplies] = useState<entities.Note[]>([]);
	const [reactions, setReactions] = useState<entities.NoteReaction[]>([]);
	const [activeTab, setActiveTab] = useState<'replies' | 'reactions'>(() => (
		props.tab === 'reactions' ? 'reactions' : 'replies'
	));
	const [loading, setLoading] = useState(true);

	const loadThread = useCallback(async () => {
		setLoading(true);
		const client = session.getClient();
		try {
			const [shown, conv, children] = await Promise.all([
				client.request('notes/show', { noteId: props.noteId }),
				fetchThreadConversationCached(client, props.noteId).catch(() => [] as entities.Note[]),
				client.request('notes/children', { noteId: props.noteId, limit: 40 }).catch(() => [] as entities.Note[]),
			]);
			setFocalNote(shown);
			setAncestors(conv.filter((n) => n.id !== shown.id));
			setReplies(children);
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Failed to load note', 'error');
		} finally {
			setLoading(false);
		}
	}, [overlay, props.noteId, session]);

	useEffect(() => {
		void loadThread();
	}, [loadThread]);

	useEffect(() => {
		if (activeTab !== 'reactions') return;
		let canceled = false;
		void session.getClient().request('notes/reactions', { noteId: props.noteId, limit: 60 })
			.then((res) => {
				if (!canceled) setReactions(res);
			})
			.catch(() => {});
		return () => {
			canceled = true;
		};
	}, [activeTab, props.noteId, session]);

	if (loading && !focalNote) {
		return <div className={styles.emptyMsg}>{t('loading')}</div>;
	}

	if (!focalNote) {
		return <div className={styles.emptyMsg}>{t('searchNoResults')}</div>;
	}

	const renderReactionType = (type: string) => {
		if (type.startsWith(':') && type.endsWith(':')) {
			const clean = type.slice(1, -1).replace(/@\.$/, '');
			return <CustomEmoji name={clean} emojiUrls={focalNote.reactionEmojis} />;
		}
		return <UnicodeEmoji emoji={type} />;
	};

	return (
		<div className={styles.viewRoot} data-pakki-note-detail="true">
			{ancestors.length > 0 ? (
				<div className={styles.ancestorChain}>
					<div className={styles.pinnedBanner}>
						<i className="ti ti-arrow-up" aria-hidden="true" />
						<span>{t('noteAncestorsLabel')}</span>
					</div>
					{ancestors.map((anc) => (
						<div key={anc.id} className={styles.ancestorItem}>
							<div className={styles.ancestorSpine} aria-hidden="true" />
							<NoteCard note={anc} embedded hideReplyHeader />
						</div>
					))}
				</div>
			) : null}

			<div className={styles.focalNoteWrap}>
				<NoteCard note={focalNote} onRemoved={() => router.goBack('/')} />
			</div>

			{sessionState.account ? (
				<div className={styles.viewHeaderBar}>
					<span className={styles.subtleBadge}>{t('noteReplyPlaceholder')}</span>
					<button
						type="button"
						className={styles.primaryActionBtn}
						data-pakki-detail-reply-btn="true"
						onClick={() => overlay.openComposer({
							reply: focalNote,
							onSubmitted: (created) => setReplies((prev) => [created, ...prev]),
						})}
					>
						<i className="ti ti-message-circle" aria-hidden="true" />
						<span>{t('reply')}</span>
					</button>
				</div>
			) : null}

			<div className={styles.viewTabStrip}>
				<button
					type="button"
					className={`${styles.viewTabBtn} ${activeTab === 'replies' ? styles.viewTabBtnActive : ''}`}
					onClick={() => setActiveTab('replies')}
				>
					{t('noteRepliesTab')} ({replies.length})
				</button>
				<button
					type="button"
					className={`${styles.viewTabBtn} ${activeTab === 'reactions' ? styles.viewTabBtnActive : ''}`}
					onClick={() => setActiveTab('reactions')}
				>
					{format('noteReactionsTab', { count: focalNote.reactionCount })}
				</button>
			</div>

			{activeTab === 'replies' ? (
				replies.length === 0 ? (
					<div className={styles.emptyMsg}>{t('noteNoReplies')}</div>
				) : (
					replies.map((reply) => (
						<NoteCard
							key={reply.id}
							note={reply}
							hideReplyHeader
							onRemoved={(id) => setReplies((prev) => prev.filter((item) => item.id !== id))}
						/>
					))
				)
			) : reactions.length === 0 ? (
				<div className={styles.emptyMsg}>{t('searchNoResults')}</div>
			) : (
				reactions.map((item) => (
					<div
						key={item.id}
						className={styles.userRowCard}
						onClick={() => router.navigate(item.user.host ? `/@${item.user.username}@${item.user.host}` : `/@${item.user.username}`, 'push')}
					>
						<div className={styles.userRowMain}>
							<img src={item.user.avatarUrl} alt="" className={styles.userRowAvatar} />
							<div>
								<MfmRenderer text={item.user.name || item.user.username} plain nowrap nyaize={false} />
								<div><Acct user={item.user} interactiveHost={false} /></div>
							</div>
						</div>
						<span>{renderReactionType(item.type)}</span>
					</div>
				))
			)}
		</div>
	);
}
