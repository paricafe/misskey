/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { dateTimeFormat } from '@@/js/intl-const.js';
import { notePage } from '@@/js/note.js';
import { userPage } from '@@/js/user.js';
import { pakkiApi } from '@/core/api.js';
import { ingestNotes, useNoteEntity } from '@/core/entity-store.js';
import { i18n } from '@/core/i18n.js';
import { usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { getAccount } from '@/core/session.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { parseMfmCached } from '@/mfm/mfm-cache.js';
import { NoteActions } from '@/note/NoteActions.js';
import { NoteCard } from '@/note/NoteCard.js';
import { NoteMediaGrid } from '@/note/NoteMediaGrid.js';
import { NotePoll } from '@/note/NotePoll.js';
import { NoteReactions, ReactionIcon } from '@/note/NoteReactions.js';
import { NoteSimple } from '@/note/NoteSimple.js';
import { NoteSub } from '@/note/NoteSub.js';
import { extractUrlFromMfm, getAppearNote } from '@/note/note-helpers.js';
import { AcctText, Avatar, CwButton, LoadingSpinner, TimeText, UserNameText } from '@/note/Primitives.js';
import { UrlPreviewCard } from '@/note/UrlPreviewCard.js';
import { cx } from '@/shell/h.js';
import styles from '@/views/note-detail.module.scss';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader } from '@/views/PageWithHeader.js';

type ReactionRecord = { id: string; createdAt: string; user: Misskey.entities.UserDetailed; type: string };

export const NoteDetailView = memo(({ noteId }: { noteId: string }) => {
	const [fetchedNote, setFetchedNote] = useState<Misskey.entities.Note | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [showNext, setShowNext] = useState(false);
	const [nextNotes, setNextNotes] = useState<Misskey.entities.Note[]>([]);
	const [conversation, setConversation] = useState<Misskey.entities.Note[]>([]);
	const [replies, setReplies] = useState<Misskey.entities.Note[]>([]);
	const [renotes, setRenotes] = useState<Misskey.entities.Note[]>([]);
	const [reactions, setReactions] = useState<ReactionRecord[]>([]);
	const [reactionType, setReactionType] = useState<string | null>(null);
	const [tab, setTab] = useState<'replies' | 'renotes' | 'reactions'>('replies');
	const [showCw, setShowCw] = useState(false);
	const [prevNotes, setPrevNotes] = useState<Misskey.entities.Note[]>([]);

	const disableUrlPreview = usePref('dataSaver').disableUrlPreview;
	const disableReactionsViewer = usePref('disableReactionsViewer');
	const enableUrlPreview = !disableUrlPreview;

	const liveNote = useNoteEntity(noteId, fetchedNote ?? undefined) ?? fetchedNote;
	const appearNote = useMemo(() => (liveNote ? getAppearNote(liveNote) : null), [liveNote]);

	const loadNote = useCallback(async () => {
		setLoading(true);
		setError(false);
		setNextNotes([]);
		setPrevNotes([]);
		setShowNext(false);
		try {
			const res = await pakkiApi<Misskey.entities.Note>('notes/show', { noteId });
			const target = getAppearNote(res);
			ingestNotes([res, target]);
			setFetchedNote(target);
			const [conv, kids] = await Promise.all([
				pakkiApi<Misskey.entities.Note[]>('notes/conversation', { noteId: target.id, limit: 10 }).catch(() => []),
				pakkiApi<Misskey.entities.Note[]>('notes/children', { noteId: target.id, limit: 30 }).catch(() => []),
			]);
			ingestNotes([...conv, ...kids]);
			setConversation(conv);
			setReplies(kids);
		} catch {
			setError(true);
		} finally {
			setLoading(false);
		}
	}, [noteId]);

	useEffect(() => {
		void loadNote();
	}, [loadNote]);

	useEffect(() => {
		if (!appearNote) return;
		if (tab === 'renotes') {
			void pakkiApi<Misskey.entities.Note[]>('notes/renotes', { noteId: appearNote.id, limit: 20 })
				.then((list) => { ingestNotes(list); setRenotes(list); })
				.catch(() => {});
		} else if (tab === 'reactions') {
			void pakkiApi<ReactionRecord[]>('notes/reactions', { noteId: appearNote.id, type: reactionType, limit: 30 })
				.then(setReactions)
				.catch(() => {});
		}
	}, [appearNote?.id, reactionType, tab]);

	const loadNextByUser = async () => {
		if (!appearNote) return;
		setShowNext(true);
		const list = await pakkiApi<Misskey.entities.Note[]>('users/notes', { userId: appearNote.userId, sinceId: appearNote.id, limit: 1 }).catch(() => []);
		ingestNotes(list);
		setNextNotes(list.reverse());
	};

	const loadPrevByUser = async () => {
		if (!appearNote) return;
		const list = await pakkiApi<Misskey.entities.Note[]>('users/notes', { userId: appearNote.userId, untilId: appearNote.id, limit: 1 }).catch(() => []);
		ingestNotes(list);
		setPrevNotes(list);
	};

	const ancestors = useMemo(() => {
		const ordered = [...conversation].reverse();
		if (appearNote?.reply && !ordered.some((c) => c.id === appearNote.replyId)) {
			ordered.push(appearNote.reply);
		}
		return ordered;
	}, [appearNote, conversation]);

	const parsed = useMemo(() => (appearNote?.text ? parseMfmCached(appearNote.text, false) : null), [appearNote?.text]);
	const urls = useMemo(() => (parsed ? extractUrlFromMfm(parsed) : []), [parsed]);
	const hasParent = ancestors.length > 0;
	const me = getAccount();
	const subtitle = appearNote ? dateTimeFormat.format(new Date(appearNote.createdAt)) : undefined;

	return (
		<PageWithHeader
			title={i18n.ts.note}
			subtitle={subtitle}
			avatar={appearNote?.user ?? null}
		>
			<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
				{loading ? (
					<div className={headerStyles.moreCenter}><LoadingSpinner /></div>
				) : error || !appearNote ? (
					<div className={headerStyles.moreCenter}>
						<button type="button" className={cx('_button', headerStyles.pakkiBtn)} onClick={() => void loadNote()}>
							{i18n.ts.retry}
						</button>
					</div>
				) : (
					<div style={{ margin: 'var(--MI-margin, 16px) 0' }}>
						<div className={styles.loadBtnRow}>
							{!showNext ? (
								<button type="button" className={cx('_button', styles.loadIconBtn)} onClick={() => void loadNextByUser()}>
									<i className="ti ti-chevron-up" />
									<i className="ti ti-user" />
								</button>
							) : null}
						</div>

						{nextNotes.map((n) => (
							<div key={n.id} style={{ marginBottom: 'var(--MI-margin, 16px)' }}>
								<NoteCard note={n} />
							</div>
						))}

						<div className={styles.threadStack}>
							{ancestors.map((parent) => (
								<NoteSub key={parent.id} note={parent} threadContinue className={styles.ancestor} />
							))}

							<article className={cx(styles.note, hasParent && styles.noteWithParentThread)}>
								<header className={styles.noteHeader}>
									<Avatar user={appearNote.user} link indicator className={styles.noteHeaderAvatar} />
									<div className={styles.noteHeaderBody}>
										<div>
											<a
												href={userPage(appearNote.user)}
												className={styles.noteHeaderName}
												onClick={(ev) => {
													if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
														ev.preventDefault();
														navigateTo(userPage(appearNote.user));
													}
												}}
											>
												<UserNameText user={appearNote.user} />
											</a>
										</div>
										<div className={styles.noteHeaderUsername}>
											<AcctText user={appearNote.user} interactiveHost />
										</div>
									</div>
								</header>

								<div className={styles.noteBody}>
									{appearNote.cw != null && (
										<p className={styles.cw}>
											{appearNote.cw !== '' && <MfmRenderer text={appearNote.cw} author={appearNote.user} />}
											<span style={{ marginLeft: appearNote.cw !== '' ? '8px' : 0 }}>
												<CwButton shown={showCw} onToggle={() => setShowCw((v) => !v)} text={appearNote.text} files={appearNote.files} poll={appearNote.poll} />
											</span>
										</p>
									)}
									{(appearNote.cw == null || showCw) && (
										<>
											{appearNote.text && <MfmRenderer text={appearNote.text} parsedNodes={parsed} author={appearNote.user} emojiUrls={appearNote.emojis} />}
											{appearNote.files && appearNote.files.length > 0 && <NoteMediaGrid mediaList={appearNote.files} />}
											{appearNote.poll && <NotePoll noteId={appearNote.id} poll={appearNote.poll} author={appearNote.user} emojiUrls={appearNote.emojis} />}
											{enableUrlPreview && urls.map((u) => <UrlPreviewCard key={u} url={u} compact />)}
											{appearNote.renote && (
												<div className={styles.quote}>
													<NoteSimple note={appearNote.renote} className={styles.quoteNote} />
												</div>
											)}
										</>
									)}
								</div>

								<footer className={styles.noteFooter}>
									<div className={styles.noteFooterInfo}>
										<a href={notePage(appearNote)} onClick={(ev) => { ev.preventDefault(); navigateTo(notePage(appearNote)); }}>
											<TimeText time={appearNote.createdAt} mode="detail" colored />
										</a>
										<span style={{ marginLeft: '0.5em' }}>
											<span className={styles.noteFooterDivider} />
											<i className={appearNote.visibility === 'public' ? 'ti ti-world' : appearNote.visibility === 'home' ? 'ti ti-home' : appearNote.visibility === 'followers' ? 'ti ti-lock' : 'ti ti-mail'} />
											<span style={{ marginLeft: '0.3em' }}>{i18n.ts._visibility[appearNote.visibility]}</span>
										</span>
									</div>

									{appearNote.reactionAcceptance !== 'likeOnly' && !disableReactionsViewer && (
										<NoteReactions
											noteId={appearNote.id}
											reactions={appearNote.reactions ?? {}}
											reactionEmojis={appearNote.reactionEmojis}
											myReaction={appearNote.myReaction}
										/>
									)}

									<NoteActions
										rawNote={liveNote ?? appearNote}
										appearNote={appearNote}
										detailFooter
										initialIsMyPureRenote={Boolean(liveNote && me && liveNote.userId === me.id && liveNote.renoteId != null && liveNote.text == null)}
									/>
								</footer>
							</article>
						</div>

						<div className={styles.tabs}>
							<button type="button" className={cx('_button', styles.tab, tab === 'replies' && styles.tabActive)} onClick={() => setTab('replies')}>
								<i className="ti ti-arrow-back-up" /> <span>{i18n.ts.replies}</span>
							</button>
							<button type="button" className={cx('_button', styles.tab, tab === 'renotes' && styles.tabActive)} onClick={() => setTab('renotes')}>
								<i className="ti ti-repeat" /> <span>{i18n.ts.renotes}</span>
							</button>
							<button type="button" className={cx('_button', styles.tab, tab === 'reactions' && styles.tabActive)} onClick={() => setTab('reactions')}>
								<i className="ti ti-icons" /> <span>{i18n.ts.reactions}</span>
							</button>
						</div>

						{tab === 'replies' && (
							<div className={styles.replies}>
								{replies.map((r) => (
									<NoteSub key={r.id} note={r} detail />
								))}
							</div>
						)}

						{tab === 'renotes' && (
							<div className={styles.replies}>
								{renotes.map((rn) => (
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
								))}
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
									{reactions.map((rec) => (
										<div key={rec.id} className={styles.reactionRow}>
											<ReactionIcon reaction={rec.type} emojiUrl={appearNote.reactionEmojis?.[rec.type.replace(/^:|:$/g, '')]} />
											<Avatar user={rec.user} link className={styles.reactionAvatar} />
											<UserNameText user={rec.user} />
										</div>
									))}
								</div>
							</div>
						)}

						<div className={styles.loadBtnRow} style={{ marginTop: 'var(--MI-margin, 16px)' }}>
							{prevNotes.length === 0 ? (
								<button type="button" className={cx('_button', styles.loadIconBtn)} onClick={() => void loadPrevByUser()}>
									<i className="ti ti-chevron-down" />
									<i className="ti ti-user" />
								</button>
							) : (
								<div style={{ width: '100%' }}>
									{prevNotes.map((n) => <NoteCard key={n.id} note={n} />)}
								</div>
							)}
						</div>
					</div>
				)}
			</div>
		</PageWithHeader>
	);
});
