/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type Ref } from 'react';
import * as Misskey from 'misskey-js';
import { shouldCollapsed } from '@@/js/collapsed.js';
import { lang } from '@@/js/config.js';
import { userPage } from '@@/js/user.js';
import { pakkiApi } from '@/core/api.js';
import { applyNoteUpdatedEvent, updateNoteEntity, useNoteEntity } from '@/core/entity-store.js';
import { i18n } from '@/core/i18n.js';
import { usePref, useStoreVal } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { getAccount, getInstance } from '@/core/session.js';
import { pakkiStorage } from '@/core/storage.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { parseMfmCached } from '@/mfm/mfm-cache.js';
import { NoteActions } from '@/note/NoteActions.js';
import { NoteActionDrawer } from '@/note/NoteActionDrawer.js';
import {
	buildStandaloneNoteMenuItems,
	useStandaloneNoteCardDrawer,
	type StandaloneDrawerItemInput,
} from '@/note/note-action-drawer-utils.js';
import styles from '@/note/note-card.module.scss';
import { applyMockReactionToNote, checkNoteWordMute, extractUrlFromMfm, getAppearNote, getNoteSummary } from '@/note/note-helpers.js';
import { NoteHeader } from '@/note/NoteHeader.js';
import { NoteMediaGrid } from '@/note/NoteMediaGrid.js';
import { NotePoll } from '@/note/NotePoll.js';
import { NoteReactions } from '@/note/NoteReactions.js';
import { NoteSimple } from '@/note/NoteSimple.js';
import { NoteSub } from '@/note/NoteSub.js';
import { Avatar, CwButton, LoadingSpinner, TimeText } from '@/note/Primitives.js';
import { ThreadFold } from '@/note/ThreadFold.js';
import { UrlPreviewCard } from '@/note/UrlPreviewCard.js';
import { useHeightCollapse } from '@/note/use-height-collapse.js';
import { cx } from '@/shell/h.js';
import { Icon } from '@/ui/index.js';

export const NoteCard = memo(({
	note: initialNote,
	pinned = false,
	mock = false,
	withHardMute = false,
	embeddedInThread = false,
	threadContinue = false,
	threadLineScale = 1,
	hasFoldBelow = false,
	threadLineRef,
	inTimeline = true,
	sensitiveAllowed = true,
}: {
	note: Misskey.entities.Note;
	pinned?: boolean;
	mock?: boolean;
	withHardMute?: boolean;
	embeddedInThread?: boolean;
	threadContinue?: boolean;
	threadLineScale?: number;
	hasFoldBelow?: boolean;
	threadLineRef?: Ref<HTMLDivElement>;
	inTimeline?: boolean;
	sensitiveAllowed?: boolean;
}) => {
	const liveRawNote = useNoteEntity(initialNote.id, initialNote) ?? initialNote;
	const isPureRenote = Misskey.note.isPureRenote(liveRawNote);
	const initialAppear = getAppearNote(liveRawNote);
	const liveAppearNote = useNoteEntity(initialAppear.id, initialAppear) ?? initialAppear;

	const me = getAccount();
	const inst = getInstance();

	const skipRender = usePref('skipNoteRender');
	const useStickyIcons = usePref('useStickyIcons');
	const noteClickToOpenPref = usePref('noteClickToOpen');
	const disableReactionsViewer = usePref('disableReactionsViewer');
	const enableTranslateButton = usePref('enableTranslateButton');
	const collapseRepliedTo = usePref('collapseNotesRepliedTo');
	const collapseEverything = usePref('collapseEverything');
	const alwaysCollapseRenotes = usePref('alwaysCollapseRenotes');
	const collapseRenotes = usePref('collapseRenotes');
	const showSoftWordMutedWord = usePref('showSoftWordMutedWord');
	const disableUrlPreview = usePref('dataSaver').disableUrlPreview;
	const realtimeMode = useStoreVal('realtimeMode');
	void realtimeMode;

	const hardMuted = withHardMute && me ? Boolean(checkNoteWordMute(liveAppearNote, me.id, me.hardMutedWords)) : false;
	const softMuteReason = useMemo(() => {
		if (!me) return null;
		const wm = checkNoteWordMute(liveAppearNote, me.id, me.mutedWords);
		if (wm) return typeof wm === 'string' ? wm : '';
		if (inTimeline && !sensitiveAllowed && liveAppearNote.files?.some((f) => f.isSensitive)) return '';
		return null;
	}, [inTimeline, liveAppearNote, me, sensitiveAllowed]);
	const initialSoftMuted = softMuteReason !== null;

	const [mutedDismissed, setMutedDismissed] = useState(false);
	const [showContent, setShowContent] = useState(false);
	const [inReplyToCollapsed, setInReplyToCollapsed] = useState(collapseRepliedTo);
	const [renoteCollapsed, setRenoteCollapsed] = useState(() => (
		collapseEverything
		|| (alwaysCollapseRenotes && isPureRenote)
		|| (collapseRenotes && isPureRenote && (
			(me != null && (me.id === liveRawNote.userId || me.id === liveAppearNote.userId))
			|| liveAppearNote.myReaction != null
		))
	));
	const [standaloneRootLine, setStandaloneRootLine] = useState({ connected: false, scale: 0 });
	const standaloneRootLineRef = useRef<HTMLDivElement | null>(null);
	const [translating, setTranslating] = useState(false);
	const [translation, setTranslation] = useState<{ sourceLang: string; text: string } | null>(null);

	const parsed = useMemo(
		() => (liveAppearNote.text ? parseMfmCached(liveAppearNote.text, false) : null),
		[liveAppearNote.text],
	);
	const urls = useMemo(() => (
		parsed
			? extractUrlFromMfm(parsed).filter((u) => liveAppearNote.renote?.url !== u && liveAppearNote.renote?.uri !== u)
			: null
	), [liveAppearNote.renote?.uri, liveAppearNote.renote?.url, parsed]);
	const isLong = useMemo(
		() => shouldCollapsed(liveAppearNote, urls ?? []),
		[liveAppearNote, urls],
	);
	const [trackedAppearId, setTrackedAppearId] = useState(liveAppearNote.id);
	const [longCollapsed, setLongCollapsed] = useState(() => liveAppearNote.cw == null && isLong);
	if (trackedAppearId !== liveAppearNote.id) {
		setTrackedAppearId(liveAppearNote.id);
		setLongCollapsed(liveAppearNote.cw == null && isLong);
	}
	const longContentRef = useRef<HTMLDivElement | null>(null);
	const {
		isAnimating: longCollapseAnimating,
		prepareTransition: prepareLongCollapseTransition,
		cancelImmediately: cancelLongCollapseAnim,
	} = useHeightCollapse({
		elRef: longContentRef,
		collapsed: longCollapsed,
		resetKey: liveAppearNote.id,
	});

	const showUrlPreview = inst.enableUrlPreview && !disableUrlPreview && urls != null && urls.length > 0;
	const canTranslate = me != null && me.policies?.canUseTranslator && inst.translatorAvailable;

	const isPakkiThreadMode = !embeddedInThread
		&& Boolean(liveAppearNote.replyId)
		&& !renoteCollapsed
		&& !inReplyToCollapsed
		&& !isPureRenote
		&& !pinned;
	const parentNote = liveAppearNote.reply ?? null;
	const hasAncestorAboveParent = isPakkiThreadMode && Boolean(parentNote?.replyId);
	const rootNote = useMemo(() => {
		if (!hasAncestorAboveParent) return null;
		const backendRoot = liveAppearNote.threadRoot ?? null;
		if (backendRoot && backendRoot.id !== parentNote?.id && backendRoot.id !== liveAppearNote.id) {
			return backendRoot;
		}
		return null;
	}, [hasAncestorAboveParent, liveAppearNote.id, liveAppearNote.threadRoot, parentNote?.id]);
	const hasCollapsedMiddle = hasAncestorAboveParent && (!rootNote || parentNote?.replyId !== rootNote.id);

	const onMockUpdateReaction = useCallback((nextEmoji: string | null) => {
		updateNoteEntity(liveAppearNote.id, (cur) => applyMockReactionToNote(cur, nextEmoji));
	}, [liveAppearNote.id]);

	const onMockTogglePill = useCallback((reaction: string) => {
		if (!me) return;
		const same = liveAppearNote.myReaction === reaction;
		if (same) {
			applyNoteUpdatedEvent({ id: liveAppearNote.id, type: 'unreacted', body: { reaction, userId: me.id } }, me.id);
		} else {
			if (liveAppearNote.myReaction) {
				applyNoteUpdatedEvent({ id: liveAppearNote.id, type: 'unreacted', body: { reaction: liveAppearNote.myReaction, userId: me.id } }, me.id);
			}
			applyNoteUpdatedEvent({ id: liveAppearNote.id, type: 'reacted', body: { reaction, userId: me.id } }, me.id);
		}
	}, [liveAppearNote.id, liveAppearNote.myReaction, me]);

	const handleTranslate = useCallback(async () => {
		if (translating || translation || !liveAppearNote.text) return;
		setTranslating(true);
		try {
			const targetLang = pakkiStorage.getItem('lang') || lang || inst.langs?.[0] || 'en-US';
			const res = await pakkiApi<{ sourceLang: string; text: string }>('notes/translate', {
				noteId: liveAppearNote.id,
				targetLang,
			});
			setTranslation(res);
		} catch {
			setTranslation(null);
		} finally {
			setTranslating(false);
		}
	}, [inst.langs, liveAppearNote.id, liveAppearNote.text, translating, translation]);

	const rootRef = useRef<HTMLDivElement | null>(null);
	const articleRef = useRef<HTMLElement | null>(null);
	const [drawerState, setDrawerState] = useState<{
		originEl: HTMLElement;
		items: readonly StandaloneDrawerItemInput[];
		anchorX?: number;
	} | null>(null);

	const getDrawerOriginEl = useCallback(
		() => (embeddedInThread ? articleRef.current : rootRef.current),
		[embeddedInThread],
	);

	const handleOpenDrawer = useCallback((originEl: HTMLElement, anchorX?: number) => {
		if (mock) return;
		const items = buildStandaloneNoteMenuItems({
			rawNote: liveRawNote,
			appearNote: liveAppearNote,
			me,
			disableReactionsViewer,
			mock,
			onTranslate: canTranslate && !translating && !translation ? () => { void handleTranslate(); } : undefined,
		});
		setDrawerState({ originEl, items, anchorX });
	}, [canTranslate, disableReactionsViewer, handleTranslate, liveAppearNote, liveRawNote, me, mock, translating, translation]);

	useStandaloneNoteCardDrawer({
		getOriginEl: getDrawerOriginEl,
		disabled: mock,
		onOpenDrawer: handleOpenDrawer,
	});

	const handleBodyClick = useCallback((ev: MouseEvent<HTMLDivElement>) => {
		if (mock || !noteClickToOpenPref) return;
		if (ev.target instanceof Element && ev.target.closest('a, button, [role="button"], input, textarea, summary, label') != null) {
			return;
		}
		if (window.document.getSelection()?.toString().length === 0) {
			ev.stopPropagation();
			navigateTo(`/notes/${liveAppearNote.id}`);
		}
	}, [liveAppearNote.id, mock, noteClickToOpenPref]);

	if (hardMuted) return null;

	if (initialSoftMuted && !mutedDismissed) {
		return (
			<div className={styles.muted} onClick={() => setMutedDismissed(true)}>
				<small>
					{liveAppearNote.user.name || liveAppearNote.user.username}
					{showSoftWordMutedWord && softMuteReason ? ` (${softMuteReason})` : ''}
					{' · '}
					{i18n.ts.clickToShow}
				</small>
			</div>
		);
	}

	const articleInThread = !embeddedInThread && Boolean(liveAppearNote.replyId) && !renoteCollapsed && !inReplyToCollapsed && !isPureRenote && !pinned;
	const showEmbeddedLine = threadContinue || hasFoldBelow;
	const embeddedScale = hasFoldBelow && !threadContinue ? 0 : Math.max(0, Math.min(1, threadLineScale));
	const embeddedLineStyle = embeddedScale < 0.999
		? { transform: `scaleY(${embeddedScale.toFixed(4)})`, opacity: embeddedScale <= 0.005 ? 0 : 1 }
		: undefined;
	const isMyPureRenote = me != null && me.id === liveRawNote.userId && isPureRenote;

	return (
		<div
			ref={rootRef}
			className={cx(styles.root, embeddedInThread && styles.embeddedRoot, skipRender && styles.skipRender)}
			tabIndex={0}
		>
			{!embeddedInThread && liveAppearNote.reply && inReplyToCollapsed && !isPureRenote && (
				<div className={styles.collapsedInReplyTo}>
					<Avatar user={liveAppearNote.reply.user} link={!mock} className={styles.collapsedInReplyToAvatar} />
					<div className={styles.collapsedInReplyToText} onClick={(ev) => { ev.stopPropagation(); setInReplyToCollapsed(false); }}>
						<MfmRenderer text={getNoteSummary(liveAppearNote.reply)} plain nowrap author={liveAppearNote.reply.user} nyaize="respect" />
					</div>
				</div>
			)}

			{isPakkiThreadMode && (
				<>
					{hasAncestorAboveParent && rootNote && (
						<NoteSub
							note={rootNote}
							className={styles.replyTo}
							threadContinue={!hasCollapsedMiddle || standaloneRootLine.connected}
							threadLineScale={hasCollapsedMiddle ? standaloneRootLine.scale : 1}
							hasFoldBelow={hasCollapsedMiddle}
							threadLineRef={hasCollapsedMiddle ? standaloneRootLineRef : undefined}
							hideReplyIcon
							embedded
							mock={mock}
							data-pakki-thread-root="true"
						/>
					)}
					{hasCollapsedMiddle && parentNote && (
						<ThreadFold
							fetchNoteId={liveAppearNote.id}
							upperBoundId={rootNote?.id ?? null}
							lowerBoundId={parentNote.id}
							excludeIds={[liveAppearNote.id]}
							mock={mock}
							lineTargetRef={standaloneRootLineRef}
							onLineProgress={setStandaloneRootLine}
						/>
					)}
					<NoteSub
						note={parentNote}
						className={cx(styles.replyTo, hasAncestorAboveParent && styles.replyToNested)}
						threadContinue
						hideReplyIcon={hasAncestorAboveParent}
						embedded
						mock={mock}
						data-pakki-thread-parent="true"
					/>
				</>
			)}

			{pinned && (
				<div className={styles.tip}>
					<Icon name="pin" /> {i18n.ts.pinnedNote}
				</div>
			)}

			{isPureRenote && (
				<div className={styles.renote}>
					<Avatar user={liveRawNote.user} link={!mock} className={styles.renoteAvatar} />
					<Icon name="repeat" style={{ marginRight: '4px' }} />
					<span className={styles.renoteText}>
						<a
							href={userPage(liveRawNote.user)}
							className={styles.renoteUserName}
							onClick={(ev) => {
								ev.stopPropagation();
								if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
								ev.preventDefault();
								navigateTo(userPage(liveRawNote.user));
							}}
						>
							{liveRawNote.user.name || liveRawNote.user.username}
						</a>{' '}
						<span>{i18n.ts.renotedBy.replace('{user}', '').trim()}</span>
					</span>
					<div className={styles.renoteInfo}>
						<span className={styles.renoteTime}>
							<TimeText time={liveRawNote.createdAt} />
						</span>
					</div>
				</div>
			)}

			{isPureRenote && liveRawNote.renote == null ? (
				<div className={styles.deleted}>{i18n.ts.deletedNote}</div>
			) : renoteCollapsed ? (
				<div className={styles.collapsedRenoteTarget}>
					<Avatar user={liveAppearNote.user} link={!mock} className={styles.collapsedRenoteTargetAvatar} />
					<div
						className={styles.collapsedRenoteTargetText}
						onClick={(ev) => {
							ev.stopPropagation();
							setRenoteCollapsed(false);
							setInReplyToCollapsed(false);
						}}
					>
						<MfmRenderer text={getNoteSummary(liveAppearNote)} plain nowrap author={liveAppearNote.user} nyaize="respect" />
					</div>
				</div>
			) : (
				<article
					ref={articleRef}
					className={cx(
						styles.article,
						embeddedInThread && styles.embeddedArticle,
						articleInThread && styles.articleInThread,
					)}
				>
					{embeddedInThread ? (
						<div className={styles.embeddedAvatarCol}>
							<Avatar
								user={liveAppearNote.user}
								link={!mock}
								dataAvatarAttr
								className={cx(styles.avatar, styles.embeddedAvatar, useStickyIcons && styles.useSticky)}
							/>
							{showEmbeddedLine && (
								<div
									ref={threadLineRef}
									data-pakki-thread-line="true"
									className={styles.embeddedThreadLine}
									style={embeddedLineStyle}
								/>
							)}
						</div>
					) : (
						<Avatar
							user={liveAppearNote.user}
							link={!mock}
							className={cx(styles.avatar, useStickyIcons && styles.useSticky)}
						/>
					)}

					<div className={styles.main}>
						<NoteHeader note={liveAppearNote} mock={mock} />

						<div className={cx(!mock && noteClickToOpenPref && styles.noteClickToOpen)} onClick={handleBodyClick}>
							<div style={{ containerType: 'inline-size' }}>
								{liveAppearNote.cw != null && (
									<p className={styles.cw}>
										{liveAppearNote.cw !== '' && (
											<MfmRenderer
												text={liveAppearNote.cw}
												author={liveAppearNote.user}
												nyaize="respect"
												className="_textAutoSpacing"
											/>
										)}
										<span style={{ display: 'inline-block', margin: '4px 0' }}>
											<CwButton
												shown={showContent}
												onToggle={() => {
													if (showContent) cancelLongCollapseAnim();
													setShowContent((v) => !v);
												}}
												text={liveAppearNote.text}
												renote={liveAppearNote.renote}
												files={liveAppearNote.files}
												poll={liveAppearNote.poll}
											/>
										</span>
									</p>
								)}

								{(liveAppearNote.cw == null || showContent) && (
									<div
										ref={longContentRef}
										data-pakki-long-note-wrap="true"
										className={cx(isLong && (longCollapsed || longCollapseAnimating) && styles.contentCollapsed)}
									>
										<div className={styles.text}>
											{liveAppearNote.isHidden && <span style={{ opacity: 0.5 }}>({i18n.ts.private})</span>}
											{liveAppearNote.replyId && !(!renoteCollapsed && !inReplyToCollapsed && !isPureRenote && !pinned) && (
												<a
													href={`/notes/${liveAppearNote.replyId}`}
													className={styles.replyIcon}
													onClick={(ev) => {
														ev.stopPropagation();
														if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
														ev.preventDefault();
														navigateTo(`/notes/${liveAppearNote.replyId}`);
													}}
												>
													<Icon name="arrow-back-up" />
												</a>
											)}
											{liveAppearNote.text && (
												<MfmRenderer
													text={liveAppearNote.text}
													parsedNodes={parsed}
													author={liveAppearNote.user}
													nyaize="respect"
													emojiUrls={liveAppearNote.emojis}
													className="_selectable _textAutoSpacing"
												/>
											)}
											{enableTranslateButton && canTranslate && liveAppearNote.text && (
												<div style={{ paddingTop: '5px', color: 'var(--MI_THEME-accent)' }}>
													{!(translating || translation) ? (
														<button type="button" className="_button" onClick={(ev) => { ev.stopPropagation(); void handleTranslate(); }}>
															<Icon name="language-hiragana" />{i18n.ts.translate}
														</button>
													) : (
														<button type="button" className="_button" onClick={(ev) => { ev.stopPropagation(); setTranslation(null); }}>
															{i18n.ts.close}
														</button>
													)}
												</div>
											)}
											{(translating || translation) && (
												<div className={styles.translation}>
													{translating ? <LoadingSpinner inline /> : translation && (
														<div>
															<b>{i18n.tsx.translatedFrom({ x: translation.sourceLang })}: </b>
															<MfmRenderer text={translation.text} author={liveAppearNote.user} nyaize="respect" emojiUrls={liveAppearNote.emojis} className="_selectable _textAutoSpacing" />
														</div>
													)}
												</div>
											)}
										</div>

										{liveAppearNote.files && liveAppearNote.files.length > 0 && (
											<div style={{ marginTop: '8px' }}>
												<NoteMediaGrid mediaList={liveAppearNote.files} />
											</div>
										)}

										{liveAppearNote.poll && (
											<NotePoll
												noteId={liveAppearNote.id}
												poll={liveAppearNote.poll}
												author={liveAppearNote.user}
												emojiUrls={liveAppearNote.emojis}
												className={styles.poll}
											/>
										)}

										{showUrlPreview && (
											<div>
												{urls.map((u) => (
													<UrlPreviewCard key={u} url={u} compact className={styles.urlPreview} />
												))}
											</div>
										)}

										{liveAppearNote.renoteId && (
											<div className={styles.quote}>
												<NoteSimple note={liveAppearNote.renote ?? null} className={styles.quoteNote} mock={mock} />
											</div>
										)}

										{isLong && longCollapsed && (
											<button
												type="button"
												className={cx('_button', styles.collapsed)}
												data-pakki-long-toggle="more"
												onClick={(ev) => {
													ev.stopPropagation();
													prepareLongCollapseTransition();
													setLongCollapsed(false);
												}}
											>
												<span className={styles.collapsedLabel}>{i18n.ts.showMore}</span>
											</button>
										)}

										{isLong && !longCollapsed && (
											<button
												type="button"
												className={cx('_button', styles.showLess)}
												data-pakki-long-toggle="less"
												onClick={(ev) => {
													ev.stopPropagation();
													prepareLongCollapseTransition();
													setLongCollapsed(true);
												}}
											>
												<span className={styles.showLessLabel}>{i18n.ts.showLess}</span>
											</button>
										)}
									</div>
								)}
							</div>
						</div>

						{liveAppearNote.reactionAcceptance !== 'likeOnly' && !disableReactionsViewer && (
							<NoteReactions
								noteId={liveAppearNote.id}
								reactions={liveAppearNote.reactions}
								reactionEmojis={liveAppearNote.reactionEmojis}
								myReaction={liveAppearNote.myReaction}
								maxNumber={16}
								mock={mock}
								onMockToggle={onMockTogglePill}
							/>
						)}

						<NoteActions
							rawNote={liveRawNote}
							appearNote={liveAppearNote}
							initialIsMyPureRenote={isMyPureRenote}
							mock={mock}
							onMockUpdateReaction={onMockUpdateReaction}
						/>
					</div>
				</article>
			)}
			{drawerState && (
				<NoteActionDrawer
					originEl={drawerState.originEl}
					items={drawerState.items}
					anchorX={drawerState.anchorX}
					onClose={() => setDrawerState(null)}
				/>
			)}
		</div>
	);
});
