/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { useEffect, useRef, useState } from 'react';
import {
	usePakkiCopy,
	usePakkiOverlay,
	usePakkiPreferences,
	usePakkiRouter,
} from '../../core/context.js';
import { appendStaticFlag } from '../../core/emojis.js';
import { MfmRenderer } from '../mfm/MfmRenderer.js';
import { Acct } from '../motion/Acct.js';
import { useHeightCollapse } from '../motion/useHeightCollapse.js';
import { extractPrimaryPreviewUrl, formatRelativeTime } from './note-format.js';
import styles from './note.module.scss';
import { NoteMediaGrid } from './NoteMediaGrid.js';
import { NotePoll } from './NotePoll.js';
import { NoteReactions } from './NoteReactions.js';
import { UrlPreviewCard } from './UrlPreviewCard.js';
import { useNoteActions } from './useNoteActions.js';
import type { entities } from 'misskey-js';
import type { KeyboardEvent } from 'react';

const LONG_NOTE_MAX_HEIGHT = 360;

export function NoteCard(props: {
	note: entities.Note;
	compact?: boolean;
	embedded?: boolean;
	hideReplyHeader?: boolean;
	onRemoved?: (noteId: string) => void;
}) {
	const { store: router } = usePakkiRouter();
	const { state: prefs } = usePakkiPreferences();
	const { store: overlay } = usePakkiOverlay();
	const { t, format } = usePakkiCopy();

	const isPureRenote = Misskey.note.isPureRenote(props.note);
	const {
		note,
		setNote,
		isDeleted,
		renotedByMe,
		toggleReaction,
		openReactionPicker,
		toggleQuickRenote,
		openReplyComposer,
		openQuoteComposer,
		copyLink,
		toggleFavorite,
		openMoreMenu,
		onReactPointerDown,
		onReactPointerUp,
		onReactClick,
	} = useNoteActions(props.note, { onRemoved: props.onRemoved });

	const [renoteUncollapsed, setRenoteUncollapsed] = useState(false);
	const [cwExpanded, setCwExpanded] = useState(false);
	const [longExpanded, setLongExpanded] = useState(false);
	const [needsReadMore, setNeedsReadMore] = useState(false);

	const cwContainerRef = useRef<HTMLDivElement | null>(null);
	const bodyContainerRef = useRef<HTMLDivElement | null>(null);

	const cwCollapse = useHeightCollapse({ containerEl: cwContainerRef, collapsedHeight: () => 0 });
	const longCollapse = useHeightCollapse({ containerEl: bodyContainerRef, collapsedHeight: () => LONG_NOTE_MAX_HEIGHT });

	useEffect(() => {
		const el = bodyContainerRef.current;
		if (!el || !prefs.collapseLongNotes || longExpanded) {
			setNeedsReadMore(false);
			return;
		}
		if (el.scrollHeight > LONG_NOTE_MAX_HEIGHT + 44) {
			setNeedsReadMore(true);
			el.style.maxHeight = `${LONG_NOTE_MAX_HEIGHT}px`;
		} else {
			setNeedsReadMore(false);
			el.style.maxHeight = '';
		}
	}, [longExpanded, note.id, note.text, prefs.collapseLongNotes]);

	if (isDeleted) return null;

	const files = note.files ?? [];
	const quoteFiles = note.renote?.files ?? [];
	const isQuote = Boolean(note.renote && !Misskey.note.isPureRenote(note));
	const hasCw = note.cw != null;
	const showBody = !hasCw || cwExpanded;
	const previewUrl = files.length === 0 ? extractPrimaryPreviewUrl(note) : null;

	const authorDisplayName = note.user.name || note.user.username;
	const avatarSrc = appendStaticFlag(note.user.avatarUrl, prefs.disableAnimatedImages);
	const renoterDisplayName = props.note.user.name || props.note.user.username;

	if (isPureRenote && prefs.alwaysCollapseRenotes && !renoteUncollapsed && !props.embedded) {
		return (
			<div
				className={styles.collapsedRenoteBar}
				data-pakki-note-card="true"
				onClick={() => setRenoteUncollapsed(true)}
			>
				<span>
					<i className="ti ti-repeat" aria-hidden="true" />{' '}
					{format('renotedBy', { name: renoterDisplayName })} · @{note.user.username}
				</span>
				<i className="ti ti-chevron-down" aria-hidden="true" />
			</div>
		);
	}

	const navigateAuthor = (user: entities.UserLite) => {
		const path = user.host ? `/@${user.username}@${user.host}` : `/@${user.username}`;
		router.navigate(path, 'push');
	};

	const navigateNoteDetail = () => {
		router.navigate(`/notes/${note.id}`, 'push');
	};

	const handleCardKeyDown = (ev: KeyboardEvent<HTMLElement>) => {
		const target = ev.target as HTMLElement | null;
		if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
		if (ev.metaKey || ev.ctrlKey || ev.altKey) return;

		switch (ev.key) {
			case 'r':
				ev.preventDefault();
				openReplyComposer();
				break;
			case 'e':
				ev.preventDefault();
				void toggleQuickRenote();
				break;
			case 'q':
				ev.preventDefault();
				openQuoteComposer();
				break;
			case 'm':
				ev.preventDefault();
				openReactionPicker();
				break;
			case 'c':
				ev.preventDefault();
				copyLink();
				break;
			case 'v':
				ev.preventDefault();
				void toggleFavorite();
				break;
			case 'o':
				if (files.length > 0) {
					ev.preventDefault();
					overlay.openLightbox(files.map((file) => ({
						id: file.id,
						src: file.url,
						type: file.type.startsWith('video/') ? 'video' : file.type.startsWith('audio/') ? 'audio' : 'image',
						alt: file.comment ?? file.name,
						sensitive: file.isSensitive,
						blurhash: file.blurhash,
					})), 0);
				}
				break;
			case 'Enter':
				if (target === ev.currentTarget) {
					ev.preventDefault();
					navigateNoteDetail();
				}
				break;
		}
	};

	const visibilityIcon = note.visibility === 'home'
		? 'ti-home'
		: note.visibility === 'followers'
			? 'ti-lock'
			: note.visibility === 'specified'
				? 'ti-mail'
				: null;

	const renderBodyContent = () => (
		<>
			{note.text ? (
				<div
					ref={bodyContainerRef}
					className={styles.bodyCollapseWrap}
					style={!longExpanded && needsReadMore ? { maxHeight: `${LONG_NOTE_MAX_HEIGHT}px` } : undefined}
				>
					<MfmRenderer
						text={note.text}
						nyaize="respect"
						author={note.user}
						emojiUrls={note.emojis}
					/>
					{!longExpanded && needsReadMore ? <div className={styles.bodyFadeOverlay} aria-hidden="true" /> : null}
				</div>
			) : null}

			{needsReadMore ? (
				<button
					type="button"
					className={styles.readMoreBtn}
					onClick={(ev) => {
						ev.stopPropagation();
						longCollapse.toggle({
							currentlyExpanded: longExpanded,
							onStateChange: setLongExpanded,
						});
					}}
				>
					{longExpanded ? t('readLess') : t('readMore')}
				</button>
			) : null}

			{files.length > 0 ? <NoteMediaGrid files={files} /> : null}
			{note.poll ? (
				<NotePoll
					noteId={note.id}
					poll={note.poll}
					onPollUpdated={(poll) => setNote((cur) => ({ ...cur, poll }))}
				/>
			) : null}
			{previewUrl ? <UrlPreviewCard url={previewUrl} /> : null}

			{isQuote && note.renote ? (
				<div
					className={styles.quoteCard}
					onClick={(ev) => {
						ev.stopPropagation();
						router.navigate(`/notes/${note.renote!.id}`, 'push');
					}}
				>
					<div className={styles.quoteHeader}>
						<img src={appendStaticFlag(note.renote.user.avatarUrl, prefs.disableAnimatedImages)} alt="" className={styles.quoteAvatar} />
						<MfmRenderer text={note.renote.user.name || note.renote.user.username} plain nowrap nyaize={false} />
						<Acct user={note.renote.user} interactiveHost={false} />
					</div>
					{note.renote.text ? (
						<MfmRenderer text={note.renote.text} nyaize="respect" author={note.renote.user} emojiUrls={note.renote.emojis} />
					) : null}
					{quoteFiles.length > 0 ? <NoteMediaGrid files={quoteFiles} /> : null}
				</div>
			) : null}
		</>
	);

	return (
		<article
			className={`${styles.noteCard} ${props.embedded ? styles.noteCardEmbedded : ''}`}
			data-pakki-note-card="true"
			data-note-id={note.id}
			tabIndex={0}
			onKeyDown={handleCardKeyDown}
			onClick={navigateNoteDetail}
		>
			{isPureRenote && !props.embedded ? (
				<div
					className={styles.renoteBanner}
					onClick={(ev) => {
						ev.stopPropagation();
						navigateAuthor(props.note.user);
					}}
				>
					<i className="ti ti-repeat" aria-hidden="true" />
					<span>{format('renotedBy', { name: renoterDisplayName })}</span>
				</div>
			) : null}

			<div className={`${styles.noteRow} ${props.compact ? styles.noteRowCompact : ''}`}>
				<div
					className={`${styles.avatarWrap} ${props.compact ? styles.avatarWrapCompact : ''}`}
					data-pakki-note-avatar="true"
					onClick={(ev) => {
						ev.stopPropagation();
						navigateAuthor(note.user);
					}}
				>
					<img src={avatarSrc} alt={authorDisplayName} className={styles.avatarImg} loading="lazy" />
					{note.user.avatarDecorations?.map((deco) => (
						<img key={deco.id} src={deco.url} alt="" className={styles.avatarDeco} aria-hidden="true" />
					))}
				</div>

				<div className={styles.noteMain}>
					<div className={styles.headerLine}>
						<div className={styles.authorIdentity}>
							<button
								type="button"
								className={styles.authorNameBtn}
								onClick={(ev) => {
									ev.stopPropagation();
									navigateAuthor(note.user);
								}}
							>
								<MfmRenderer text={authorDisplayName} plain nowrap nyaize={false} emojiUrls={note.user.emojis} />
							</button>
							<Acct user={note.user} />
						</div>

						<div className={styles.headerMeta}>
							{note.updatedAt ? <span title={t('editedTag')}>({t('editedTag')})</span> : null}
							{visibilityIcon ? <i className={`ti ${visibilityIcon}`} aria-hidden="true" /> : null}
							<a
								href={`/notes/${note.id}`}
								className={styles.timeLink}
								onClick={(ev) => {
									if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
									ev.preventDefault();
									ev.stopPropagation();
									navigateNoteDetail();
								}}
							>
								{formatRelativeTime(note.createdAt)}
							</a>
						</div>
					</div>

					{note.reply && !props.hideReplyHeader ? (
						<div
							className={styles.replyBanner}
							onClick={(ev) => {
								ev.stopPropagation();
								router.navigate(`/notes/${note.reply!.id}`, 'push');
							}}
						>
							<i className="ti ti-arrow-back-up" aria-hidden="true" />
							<span>@{note.reply.user.username}</span>
						</div>
					) : null}

					{hasCw ? (
						<div className={styles.cwCard} onClick={(ev) => ev.stopPropagation()}>
							{note.cw ? <MfmRenderer text={note.cw} nyaize="respect" author={note.user} emojiUrls={note.emojis} /> : null}
							<button
								type="button"
								className={styles.cwToggle}
								onClick={() => {
									cwCollapse.toggle({
										currentlyExpanded: cwExpanded,
										onStateChange: setCwExpanded,
									});
								}}
							>
								{cwExpanded ? t('cwHide') : t('cwReveal')}
							</button>
							<div
								ref={cwContainerRef}
								style={showBody ? undefined : { height: '0px', overflow: 'hidden' }}
							>
								{showBody ? renderBodyContent() : null}
							</div>
						</div>
					) : renderBodyContent()}

					<NoteReactions
						reactions={note.reactions ?? {}}
						reactionEmojis={note.reactionEmojis}
						myReaction={note.myReaction}
						authorHost={note.user.host}
						onToggleReaction={(reaction) => void toggleReaction(reaction)}
						onOpenPicker={openReactionPicker}
					/>

					<div className={styles.footerBar} onClick={(ev) => ev.stopPropagation()}>
						<button type="button" className={styles.actionBtn} aria-label={t('reply')} onClick={openReplyComposer}>
							<i className="ti ti-message-circle" aria-hidden="true" />
							{note.repliesCount > 0 ? <span>{note.repliesCount}</span> : null}
						</button>

						<div className={styles.renoteSplit}>
							<button
								type="button"
								className={`${styles.actionBtn} ${renotedByMe ? styles.actionBtnRenoted : ''}`}
								aria-label={renotedByMe ? t('unrenote') : t('renote')}
								onClick={() => void toggleQuickRenote()}
							>
								<i className="ti ti-repeat" aria-hidden="true" />
								{note.renoteCount > 0 ? <span>{note.renoteCount}</span> : null}
							</button>
							<button type="button" className={styles.actionBtn} aria-label={t('quote')} onClick={openQuoteComposer}>
								<i className="ti ti-quote" aria-hidden="true" />
							</button>
						</div>

						<button
							type="button"
							className={`${styles.actionBtn} ${note.myReaction ? styles.actionBtnLiked : ''}`}
							aria-label={t('react')}
							onPointerDown={onReactPointerDown}
							onPointerUp={onReactPointerUp}
							onPointerCancel={onReactPointerUp}
							onClick={onReactClick}
						>
							<i className={`ti ${note.myReaction ? 'ti-heart-filled' : 'ti-heart'}`} aria-hidden="true" />
						</button>

						<button
							type="button"
							className={styles.actionBtn}
							aria-label={t('moreActions')}
							onClick={(ev) => void openMoreMenu(ev.currentTarget)}
						>
							<i className="ti ti-dots" aria-hidden="true" />
						</button>
					</div>
				</div>
			</div>
		</article>
	);
}
