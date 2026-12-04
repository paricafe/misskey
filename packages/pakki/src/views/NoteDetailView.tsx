/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { dateTimeFormat } from '@@/js/intl-const.js';
import { notePage } from '@@/js/note.js';
import { userPage } from '@@/js/user.js';
import { pakkiApi, subscribeNoteUpdates } from '@/core/api.js';
import { ingestNotes, isNoteDeleted, subscribeNoteDeleted, useNoteEntity } from '@/core/entity-store.js';
import { i18n, resolveActiveLang } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { getPakkiCopy } from '@/core/pakki-copy.js';
import { usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { getAccount, getInstance } from '@/core/session.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { parseMfmCached } from '@/mfm/mfm-cache.js';
import { NoteActions } from '@/note/NoteActions.js';
import { NoteCard } from '@/note/NoteCard.js';
import { NoteMediaGrid } from '@/note/NoteMediaGrid.js';
import { NotePoll } from '@/note/NotePoll.js';
import { NoteReactions } from '@/note/NoteReactions.js';
import { NoteSimple } from '@/note/NoteSimple.js';
import { NoteSub } from '@/note/NoteSub.js';
import { extractUrlFromMfm, getAppearNote } from '@/note/note-helpers.js';
import { AcctText, Avatar, CwButton, TimeText, UserNameText } from '@/note/Primitives.js';
import { UrlPreviewCard } from '@/note/UrlPreviewCard.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Spinner } from '@/ui/index.js';
import { NoteDetailTabsPanel } from '@/views/features/NoteDetailTabsPanel.js';
import styles from '@/views/note-detail.module.scss';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader } from '@/views/PageWithHeader.js';

export const NoteDetailView = memo(({ noteId, initialTab }: { noteId: string; initialTab?: string }) => {
	const [fetchedNote, setFetchedNote] = useState<Misskey.entities.Note | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [deleted, setDeleted] = useState(false);
	const [showNext, setShowNext] = useState(false);
	const [nextNotes, setNextNotes] = useState<Misskey.entities.Note[]>([]);
	const [conversation, setConversation] = useState<Misskey.entities.Note[]>([]);
	const [convHasMore, setConvHasMore] = useState(false);
	const [loadingMoreConv, setLoadingMoreConv] = useState(false);
	const [replies, setReplies] = useState<Misskey.entities.Note[]>([]);
	const [repliesHasMore, setRepliesHasMore] = useState(false);
	const [showCw, setShowCw] = useState(false);
	const [prevNotes, setPrevNotes] = useState<Misskey.entities.Note[]>([]);
	const [translation, setTranslation] = useState<{ sourceLang: string; text: string } | null>(null);
	const [translating, setTranslating] = useState(false);

	const disableUrlPreview = usePref('dataSaver').disableUrlPreview;
	const disableReactionsViewer = usePref('disableReactionsViewer');
	const enableUrlPreview = !disableUrlPreview;

	const liveNote = useNoteEntity(noteId, fetchedNote ?? undefined) ?? fetchedNote;
	const resolvedAppear = useMemo(() => (liveNote ? getAppearNote(liveNote) : null), [liveNote]);
	const appearNote = useNoteEntity(resolvedAppear?.id, resolvedAppear ?? undefined) ?? resolvedAppear;
	const appearNoteId = appearNote?.id ?? null;

	const loadNote = useCallback(async () => {
		setLoading(true);
		setError(false);
		setDeleted(false);
		setNextNotes([]);
		setPrevNotes([]);
		setShowNext(false);
		setTranslation(null);
		try {
			const res = await pakkiApi<Misskey.entities.Note>('notes/show', { noteId });
			const target = getAppearNote(res);
			ingestNotes([res, target]);
			setFetchedNote(res);
			const [conv, kids] = await Promise.all([
				pakkiApi<Misskey.entities.Note[]>('notes/conversation', { noteId: target.id, limit: 10 }).catch(() => []),
				pakkiApi<Misskey.entities.Note[]>('notes/children', { noteId: target.id, limit: 30 }).catch(() => []),
			]);
			ingestNotes([...conv, ...kids]);
			setConversation(conv);
			setConvHasMore(conv.length >= 10);
			setReplies(kids);
			setRepliesHasMore(kids.length >= 30);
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
		const ids = new Set<string>([noteId]);
		if (appearNoteId) ids.add(appearNoteId);
		const unsubs = Array.from(ids).map((id) => subscribeNoteUpdates(id));
		return () => {
			for (const unsub of unsubs) unsub();
		};
	}, [appearNoteId, noteId]);

	useEffect(() => {
		setDeleted(Boolean(isNoteDeleted(noteId) || (appearNoteId && isNoteDeleted(appearNoteId))));
		return subscribeNoteDeleted((deletedId) => {
			if (deletedId === noteId || (appearNoteId != null && deletedId === appearNoteId)) {
				setDeleted(true);
			}
		});
	}, [appearNoteId, noteId]);

	const loadMoreConversation = async () => {
		if (!appearNote || loadingMoreConv || !convHasMore) return;
		setLoadingMoreConv(true);
		try {
			const more = await pakkiApi<Misskey.entities.Note[]>('notes/conversation', {
				noteId: appearNote.id,
				limit: 10,
				offset: conversation.length,
			}).catch(() => []);
			ingestNotes(more);
			setConversation((prev) => {
				const seen = new Set(prev.map((n) => n.id));
				return [...prev, ...more.filter((n) => !seen.has(n.id))];
			});
			setConvHasMore(more.length >= 10);
		} finally {
			setLoadingMoreConv(false);
		}
	};

	const translateNote = async () => {
		if (!appearNote || translating) return;
		if (translation) {
			setTranslation(null);
			return;
		}
		setTranslating(true);
		try {
			const instNow = getInstance();
			const targetLang = resolveActiveLang() || instNow.langs?.[0] || 'en-US';
			const res = await pakkiApi<{ sourceLang: string; text: string }>('notes/translate', {
				noteId: appearNote.id,
				targetLang,
			});
			if (res?.text) setTranslation(res);
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setTranslating(false);
		}
	};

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
	const inst = getInstance();
	const canTranslate = Boolean(me?.policies?.canUseTranslator && inst.translatorAvailable);
	const subtitle = appearNote ? dateTimeFormat.format(new Date(appearNote.createdAt)) : undefined;

	return (
		<PageWithHeader
			title={i18n.ts.note}
			subtitle={subtitle}
			avatar={appearNote?.user ?? null}
		>
			<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
				{loading ? (
					<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
				) : deleted ? (
					<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.deletedNote}</div>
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
								<button
									type="button"
									aria-label={getPakkiCopy('newerNoteByUser')}
									title={getPakkiCopy('newerNoteByUser')}
									className={cx('_button', styles.loadIconBtn)}
									onClick={() => void loadNextByUser()}
								>
									<Icon name="chevron-up" />
									<Icon name="user" />
								</button>
							) : null}
						</div>

						{nextNotes.map((n) => (
							<div key={n.id} style={{ marginBottom: 'var(--MI-margin, 16px)' }}>
								<NoteCard note={n} />
							</div>
						))}

						{convHasMore && (
							<div className={headerStyles.moreCenter} style={{ marginBottom: '8px' }}>
								<Button size="sm" variant="ghost" loading={loadingMoreConv} onClick={() => void loadMoreConversation()}>
									{i18n.ts.loadMore}
								</Button>
							</div>
						)}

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
											{appearNote.cw !== '' && (
												<MfmRenderer
													text={appearNote.cw}
													author={appearNote.user}
													nyaize="respect"
													className="_textAutoSpacing"
												/>
											)}
											<span style={{ marginLeft: appearNote.cw !== '' ? '8px' : 0 }}>
												<CwButton shown={showCw} onToggle={() => setShowCw((v) => !v)} text={appearNote.text} files={appearNote.files} poll={appearNote.poll} />
											</span>
										</p>
									)}
									{(appearNote.cw == null || showCw) && (
										<>
											{appearNote.text && (
												<MfmRenderer
													text={appearNote.text}
													parsedNodes={parsed}
													author={appearNote.user}
													nyaize="respect"
													emojiUrls={appearNote.emojis}
													className="_selectable _textAutoSpacing"
												/>
											)}
											{translation && (
												<div className="_panel" style={{ padding: '10px 12px', marginTop: '10px' }}>
													<div style={{ fontSize: '0.78em', opacity: 0.7, marginBottom: '4px' }}>
														{i18n.ts.translate} ({translation.sourceLang})
													</div>
													<MfmRenderer
														text={translation.text}
														author={appearNote.user}
														nyaize="respect"
														emojiUrls={appearNote.emojis}
														className="_selectable _textAutoSpacing"
													/>
												</div>
											)}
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
										{appearNote.updatedAt && (
											<span style={{ marginRight: '0.5em' }} title={i18n.ts.edited}>
												<Icon name="pencil" />
											</span>
										)}
										<a href={notePage(appearNote)} onClick={(ev) => { ev.preventDefault(); navigateTo(notePage(appearNote)); }}>
											<TimeText time={appearNote.createdAt} mode="detail" colored />
										</a>
										<span style={{ marginLeft: '0.5em' }}>
											<span className={styles.noteFooterDivider} />
											<Icon name={appearNote.visibility === 'public' ? 'world' : appearNote.visibility === 'home' ? 'home' : appearNote.visibility === 'followers' ? 'lock' : 'mail'} />
											<span style={{ marginLeft: '0.3em' }}>{i18n.ts._visibility[appearNote.visibility]}</span>
										</span>
										{appearNote.localOnly && (
											<span style={{ marginLeft: '0.5em' }} title={i18n.ts._visibility.disableFederation}>
												<Icon name="rocket-off" />
											</span>
										)}
										{appearNote.text && canTranslate && (
											<span style={{ marginLeft: '0.75em' }}>
												<Button size="sm" variant="ghost" icon="language" loading={translating} onClick={() => void translateNote()}>
													{i18n.ts.translate}
												</Button>
											</span>
										)}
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

						<NoteDetailTabsPanel
							appearNote={appearNote}
							initialReplies={replies}
							initialRepliesHasMore={repliesHasMore}
							initialTab={initialTab}
						/>

						<div className={styles.loadBtnRow} style={{ marginTop: 'var(--MI-margin, 16px)' }}>
							{prevNotes.length === 0 ? (
								<button
									type="button"
									aria-label={getPakkiCopy('olderNoteByUser')}
									title={getPakkiCopy('olderNoteByUser')}
									className={cx('_button', styles.loadIconBtn)}
									onClick={() => void loadPrevByUser()}
								>
									<Icon name="chevron-down" />
									<Icon name="user" />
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
