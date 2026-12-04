/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type * as Misskey from 'misskey-js';
import { url as localUrl } from '@@/js/config.js';
import { getEmojiNameFromReaction } from '@@/js/emoji-name.js';
import { pakkiApi } from '@/core/api.js';
import { adjustNoteRenoteCount, applyNoteUpdatedEvent, markNoteDeleted, markNoteUnrenoted } from '@/core/entity-store.js';
import { i18n } from '@/core/i18n.js';
import { Icon } from '@/ui/index.js';
import {
	alertDialog,
	confirmDialog,
	getOverlaySnapshot,
	openContextMenu,
	openPostForm,
	openReactionPicker,
	showToast,
	type ContextMenuItem,
} from '@/core/overlay.js';
import { openAddToClipModal } from '@/views/collections/AddToClipModal.js';
import { openReportAbuseModal } from '@/views/features/ReportAbuseModal.js';
import { copyToClipboard } from '@/core/pakki-copy.js';
import { usePref, useStoreVal } from '@/core/preferences.js';
import { getAccount, getCustomEmoji, patchAccount } from '@/core/session.js';
import {
	PAKKI_DEFAULT_REACTION,
	PAKKI_LONG_PRESS_MS,
	PAKKI_MOVE_CANCEL_PX,
	formatNumberCount,
	getPakkiMyRenoteId,
	getPakkiMyRenoted,
	isPakkiHeartReaction,
	setPakkiMyRenoteId,
	setPakkiMyRenoted,
	smallerRenoteVisibility,
	subscribePakkiRenote,
} from '@/note/note-helpers.js';
import { ReactionIcon } from '@/note/NoteReactions.js';
import styles from '@/note/note-card.module.scss';
import { cx } from '@/shell/h.js';

const favoritedNoteState = new Map<string, boolean>();

export const NoteActions = memo(({
	rawNote,
	appearNote,
	initialIsMyPureRenote,
	mock = false,
	detailFooter = false,
	onMockUpdateReaction,
}: {
	rawNote: Misskey.entities.Note;
	appearNote: Misskey.entities.Note;
	initialIsMyPureRenote: boolean;
	mock?: boolean;
	detailFooter?: boolean;
	onMockUpdateReaction?: (reaction: string | null) => void;
}) => {
	const showReactionsCount = usePref('showReactionsCount');
	const disableReactionsViewer = usePref('disableReactionsViewer');
	const showClipButton = usePref('showClipButtonInNoteFooter');
	const defaultNoteVis = usePref('defaultNoteVisibility');
	const defaultLocalOnly = usePref('defaultNoteLocalOnly');
	const rememberVis = usePref('rememberNoteVisibility');
	const storedNoteVis = useStoreVal('visibility');
	const storedLocalOnly = useStoreVal('localOnly');

	const reactBtnRef = useRef<HTMLButtonElement | null>(null);
	const longPressTimerRef = useRef<number | null>(null);
	const startPosRef = useRef({ x: 0, y: 0 });
	const suppressClickRef = useRef(false);
	const [renoteBusy, setRenoteBusy] = useState(false);

	useEffect(() => {
		if (initialIsMyPureRenote && getPakkiMyRenoted(appearNote.id) !== false) {
			if (getPakkiMyRenoted(appearNote.id) === undefined) {
				setPakkiMyRenoted(appearNote.id, true);
			}
			setPakkiMyRenoteId(appearNote.id, rawNote.id);
		}
	}, [appearNote.id, initialIsMyPureRenote, rawNote.id]);

	const isRenoted = useSyncExternalStore(
		useCallback((cb) => subscribePakkiRenote(appearNote.id, cb), [appearNote.id]),
		() => getPakkiMyRenoted(appearNote.id) === true,
		() => false,
	);

	const me = getAccount();
	const canRenote = (
		(['public', 'home'].includes(appearNote.visibility) || (appearNote.visibility === 'followers' && appearNote.userId === me?.id))
		&& (!appearNote.channel || appearNote.channel.allowRenoteToExternal)
	);
	const canPickCustom = appearNote.reactionAcceptance !== 'likeOnly' && !disableReactionsViewer;

	const sendReaction = useCallback(async (reaction: string) => {
		if (mock) {
			onMockUpdateReaction?.(reaction);
			return;
		}
		if (!me) {
			await alertDialog(i18n.ts.signinRequired, 'info');
			return;
		}
		try {
			if (appearNote.myReaction != null) {
				await pakkiApi('notes/reactions/delete', { noteId: appearNote.id });
				applyNoteUpdatedEvent({ id: appearNote.id, type: 'unreacted', body: { reaction: appearNote.myReaction, userId: me.id } }, me.id);
			}
			await pakkiApi('notes/reactions/create', { noteId: appearNote.id, reaction });
			const custom = reaction[0] === ':' ? getCustomEmoji(getEmojiNameFromReaction(reaction)) : undefined;
			applyNoteUpdatedEvent({
				id: appearNote.id,
				type: 'reacted',
				body: { reaction, emoji: custom ? { name: custom.name, url: custom.url } : undefined, userId: me.id },
			}, me.id);
		} catch (err) {
			await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		}
	}, [appearNote.id, appearNote.myReaction, me, mock, onMockUpdateReaction]);

	const undoReaction = useCallback(async () => {
		const prev = appearNote.myReaction;
		if (!prev) return;
		if (mock) {
			onMockUpdateReaction?.(null);
			return;
		}
		if (!me) return;
		try {
			await pakkiApi('notes/reactions/delete', { noteId: appearNote.id });
			applyNoteUpdatedEvent({ id: appearNote.id, type: 'unreacted', body: { reaction: prev, userId: me.id } }, me.id);
		} catch (err) {
			await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		}
	}, [appearNote.id, appearNote.myReaction, me, mock, onMockUpdateReaction]);

	const clearLongPress = useCallback(() => {
		if (longPressTimerRef.current != null) {
			window.clearTimeout(longPressTimerRef.current);
			longPressTimerRef.current = null;
		}
	}, []);

	useEffect(() => clearLongPress, [clearLongPress]);

	const toggleRenote = useCallback(async () => {
		if (renoteBusy || !canRenote) return;
		if (!me && !mock) {
			await alertDialog(i18n.ts.signinRequired, 'info');
			return;
		}
		setRenoteBusy(true);
		try {
			let known = getPakkiMyRenoted(appearNote.id);
			if (known === undefined) {
				if (mock || appearNote.renoteCount <= 0) {
					known = false;
				} else {
					const st = await pakkiApi<{ myRenoteId?: string | null }>('notes/state', { noteId: appearNote.id }).catch(() => null);
					known = st?.myRenoteId != null;
					setPakkiMyRenoteId(appearNote.id, st?.myRenoteId ?? null);
				}
				setPakkiMyRenoted(appearNote.id, known);
			}
			const countsRenote = mock || (me != null && appearNote.userId !== me.id && !me.isBot);
			if (known) {
				if (!mock) {
					await pakkiApi('notes/unrenote', { noteId: appearNote.id });
					const tracked = getPakkiMyRenoteId(appearNote.id);
					if (tracked) {
						setPakkiMyRenoteId(appearNote.id, null);
						markNoteDeleted(tracked);
					}
					const isMyRenoteCard = rawNote.id !== appearNote.id && me != null && rawNote.userId === me.id;
					if (isMyRenoteCard && rawNote.id !== tracked) {
						markNoteDeleted(rawNote.id);
					}
					if (me) {
						markNoteUnrenoted(appearNote.id, me.id);
					}
				}
				if (countsRenote) {
					adjustNoteRenoteCount(appearNote.id, -1);
				}
				setPakkiMyRenoted(appearNote.id, false);
				showToast(i18n.ts.unrenote);
			} else {
				if (!mock) {
					const configuredVis = rememberVis ? storedNoteVis : defaultNoteVis;
					const effectiveLocalOnly = rememberVis ? storedLocalOnly : defaultLocalOnly;
					let vis = smallerRenoteVisibility(appearNote.visibility, configuredVis);
					if (appearNote.channel?.isSensitive) {
						vis = smallerRenoteVisibility(vis, 'home');
					}
					if (me?.isSilenced && vis === 'public') {
						vis = 'home';
					}
					const res = await pakkiApi<{ createdNote: Misskey.entities.Note }>('notes/create', {
						visibility: vis,
						localOnly: effectiveLocalOnly,
						renoteId: appearNote.id,
					});
					setPakkiMyRenoteId(appearNote.id, res.createdNote.id);
					const updatedAppear = countsRenote ? adjustNoteRenoteCount(appearNote.id, 1) : null;
					const dispatched = updatedAppear && res.createdNote.renote?.id === appearNote.id
						? {
							...res.createdNote,
							renote: {
								...res.createdNote.renote,
								renoteCount: updatedAppear.renoteCount,
							},
						}
						: res.createdNote;
					window.dispatchEvent(new CustomEvent('pakki:note-posted', { detail: dispatched }));
				} else if (countsRenote) {
					adjustNoteRenoteCount(appearNote.id, 1);
				}
				setPakkiMyRenoted(appearNote.id, true);
				showToast(i18n.ts.renoted);
			}
		} catch (err) {
			await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setRenoteBusy(false);
		}
	}, [
		appearNote.channel?.isSensitive,
		appearNote.id,
		appearNote.renoteCount,
		appearNote.userId,
		appearNote.visibility,
		canRenote,
		defaultLocalOnly,
		defaultNoteVis,
		me,
		mock,
		rawNote.id,
		rawNote.userId,
		rememberVis,
		renoteBusy,
		storedLocalOnly,
		storedNoteVis,
	]);

	const showMenu = useCallback((ev: React.MouseEvent<HTMLButtonElement>) => {
		ev.stopPropagation();
		const rect = ev.currentTarget.getBoundingClientRect();
		const noteUrl = `${localUrl}/notes/${appearNote.id}`;

		const buildItems = (isFavorited: boolean): ContextMenuItem[] => {
			const isPinned = Boolean(me?.pinnedNoteIds?.includes(appearNote.id));
			const isMyAppearNote = Boolean(me && me.id === appearNote.userId);
			const items: ContextMenuItem[] = [
				{
					text: i18n.ts.copyLink,
					icon: 'ti ti-link',
					action: () => {
						copyToClipboard(noteUrl);
					},
				},
				...(appearNote.text ? [{
					text: i18n.ts.copyContent,
					icon: 'ti ti-copy',
					action: () => {
						copyToClipboard(appearNote.text ?? '');
					},
				}] : []),
				...((appearNote.url || appearNote.uri) && appearNote.user.host ? [{
					text: i18n.ts.showOnRemote,
					icon: 'ti ti-external-link',
					action: () => {
						window.open(appearNote.url ?? appearNote.uri ?? noteUrl, '_blank', 'noopener,noreferrer');
					},
				}] : []),
				{
					text: i18n.ts.share,
					icon: 'ti ti-share',
					action: async () => {
						if (typeof window !== 'undefined' && typeof window.navigator?.share === 'function') {
							await window.navigator.share({ url: noteUrl, text: appearNote.text ?? undefined }).catch(() => {});
							return;
						}
						if (!mock) {
							openPostForm({ initialText: `\n${noteUrl}` });
						} else {
							copyToClipboard(noteUrl);
						}
					},
				},
			];
			if (me) {
				if (canPickCustom) {
					items.push({
						text: i18n.ts.reaction,
						icon: 'ti ti-mood-happy',
						action: () => {
							openReactionPicker(reactBtnRef.current, (emoji) => {
								void sendReaction(emoji);
							}, { mode: 'reaction' });
						},
					});
				}
				items.push(
					{
						text: i18n.ts.clip,
						icon: 'ti ti-paperclip',
						action: () => {
							if (!mock) openAddToClipModal(appearNote);
						},
					},
					{
						text: isFavorited ? i18n.ts.unfavorite : i18n.ts.favorite,
						icon: isFavorited ? 'ti ti-star-off' : 'ti ti-star',
						action: async () => {
							try {
								if (isFavorited) {
									await pakkiApi('notes/favorites/delete', { noteId: appearNote.id });
									favoritedNoteState.set(appearNote.id, false);
									showToast(i18n.ts.unfavorite);
								} else {
									await pakkiApi('notes/favorites/create', { noteId: appearNote.id });
									favoritedNoteState.set(appearNote.id, true);
									showToast(i18n.ts.favorite);
								}
							} catch (err) {
								await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
							}
						},
					},
				);
			}
			if (me && me.id === rawNote.userId) {
				if (isMyAppearNote) {
					items.push({
						text: isPinned ? i18n.ts.unpin : i18n.ts.pin,
						icon: isPinned ? 'ti ti-pinned-off' : 'ti ti-pin',
						action: async () => {
							try {
								const endpoint = isPinned ? 'i/unpin' : 'i/pin';
								const updated = await pakkiApi<Misskey.entities.MeDetailed>(endpoint, { noteId: appearNote.id });
								patchAccount(updated);
								showToast(isPinned ? i18n.ts.unpin : i18n.ts.pin);
							} catch (err) {
								await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
							}
						},
					});
				}
				items.push(
					{ type: 'divider' },
					{
						text: i18n.ts.delete,
						icon: 'ti ti-trash',
						danger: true,
						action: async () => {
							const preview = (rawNote.text ?? appearNote.text)?.slice(0, 32) || rawNote.id;
							const ok = await confirmDialog(i18n.tsx.deleteAreYouSure({ x: preview }));
							if (!ok) return;
							try {
								await pakkiApi('notes/delete', { noteId: rawNote.id });
								markNoteDeleted(rawNote.id);
							} catch (err) {
								await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
							}
						},
					},
				);
			} else if (me) {
				items.push(
					{ type: 'divider' },
					{
						text: i18n.ts.reportAbuse,
						icon: 'ti ti-exclamation-circle',
						danger: true,
						action: () => {
							if (mock) return;
							openReportAbuseModal({
								user: appearNote.user,
								initialComment: `${noteUrl}\n-----\n`,
							});
						},
					},
				);
			}
			return items;
		};

		const cachedFav = favoritedNoteState.get(appearNote.id);
		const initialItems = buildItems(cachedFav ?? false);
		openContextMenu(initialItems, rect.left, rect.bottom + 4);
		if (me && cachedFav === undefined && !mock) {
			void pakkiApi<{ isFavorited?: boolean }>('notes/state', { noteId: appearNote.id })
				.then((state) => {
					const isFav = Boolean(state?.isFavorited);
					favoritedNoteState.set(appearNote.id, isFav);
					const curMenu = getOverlaySnapshot().modals.contextMenu;
					if (isFav && curMenu && curMenu.items === initialItems) {
						openContextMenu(buildItems(isFav), rect.left, rect.bottom + 4);
					}
				})
				.catch(() => {});
		}
	}, [appearNote, canPickCustom, me, mock, rawNote.id, rawNote.text, rawNote.userId, sendReaction]);

	const myReaction = appearNote.myReaction;
	const reactState = myReaction == null ? 'idle' : isPakkiHeartReaction(myReaction) ? 'heart' : 'custom';
	const customEmojiUrl = myReaction && !isPakkiHeartReaction(myReaction)
		? appearNote.reactionEmojis?.[getEmojiNameFromReaction(myReaction)]
		: undefined;

	const footerButtonClass = detailFooter ? styles.detailFooterButton : styles.footerButton;

	return (
		<footer className={detailFooter ? styles.detailFooter : styles.footer}>
			<button
				type="button"
				aria-label={i18n.ts.reply}
				title={i18n.ts.reply}
				className={cx('_button', footerButtonClass)}
				onClick={(ev) => {
					ev.stopPropagation();
					if (mock) return;
					openPostForm({ reply: appearNote, channel: appearNote.channel });
				}}
			>
				<Icon name="arrow-back-up" />
				{appearNote.repliesCount > 0 && (
					<p className={styles.footerButtonCount}>{formatNumberCount(appearNote.repliesCount)}</p>
				)}
			</button>

			{canRenote ? (
				<button
					type="button"
					data-pakki-renote-button="true"
					data-pakki-renote-active={isRenoted ? 'true' : 'false'}
					aria-label={isRenoted ? i18n.ts.unrenote : i18n.ts.renote}
					aria-pressed={isRenoted}
					title={isRenoted ? i18n.ts.unrenote : i18n.ts.renote}
					disabled={renoteBusy}
					className={cx('_button', footerButtonClass, isRenoted && styles.pakkiRenoteActive)}
					onClick={(ev) => {
						ev.stopPropagation();
						void toggleRenote();
					}}
				>
					<Icon name="repeat" motion="pop" />
					{appearNote.renoteCount > 0 && (
						<p className={styles.footerButtonCount}>{formatNumberCount(appearNote.renoteCount)}</p>
					)}
				</button>
			) : (
				<button
					type="button"
					aria-label={i18n.ts.renote}
					className={cx('_button', footerButtonClass)}
					disabled
				>
					<Icon name="ban" />
				</button>
			)}

			<button
				type="button"
				data-pakki-quote-button="true"
				aria-label={i18n.ts.quote}
				title={i18n.ts.quote}
				disabled={!canRenote}
				className={cx('_button', footerButtonClass)}
				onClick={(ev) => {
					ev.stopPropagation();
					if (mock) return;
					openPostForm({ renote: appearNote });
				}}
			>
				<Icon name="quote" />
			</button>

			<button
				ref={reactBtnRef}
				type="button"
				data-pakki-react-button="true"
				data-pakki-react-state={reactState}
				aria-label={i18n.ts.reaction}
				aria-pressed={myReaction != null}
				title={i18n.ts.reaction}
				className={cx('_button', footerButtonClass, styles.pakkiReactButton, myReaction != null && styles.pakkiReactButtonActive)}
				onPointerDown={(ev) => {
					if (ev.pointerType === 'mouse' && ev.button !== 0) return;
					clearLongPress();
					suppressClickRef.current = false;
					startPosRef.current = { x: ev.clientX, y: ev.clientY };
					if (!canPickCustom) return;
					longPressTimerRef.current = window.setTimeout(() => {
						longPressTimerRef.current = null;
						suppressClickRef.current = true;
						openReactionPicker(reactBtnRef.current, (emoji) => {
							void sendReaction(emoji);
						});
					}, PAKKI_LONG_PRESS_MS);
				}}
				onPointerMove={(ev) => {
					if (longPressTimerRef.current == null) return;
					if (Math.hypot(ev.clientX - startPosRef.current.x, ev.clientY - startPosRef.current.y) > PAKKI_MOVE_CANCEL_PX) {
						clearLongPress();
					}
				}}
				onPointerUp={clearLongPress}
				onPointerCancel={clearLongPress}
				onPointerLeave={clearLongPress}
				onContextMenu={(ev) => {
					ev.preventDefault();
					ev.stopPropagation();
					if (canPickCustom) {
						clearLongPress();
						openReactionPicker(reactBtnRef.current, (emoji) => {
							void sendReaction(emoji);
						}, { mode: 'reaction' });
					}
				}}
				onClick={(ev) => {
					ev.stopPropagation();
					if (suppressClickRef.current) {
						suppressClickRef.current = false;
						return;
					}
					if (myReaction == null) {
						void sendReaction(PAKKI_DEFAULT_REACTION);
					} else {
						void undoReaction();
					}
				}}
			>
				{myReaction == null ? (
					<Icon name="heart" />
				) : isPakkiHeartReaction(myReaction) ? (
					<Icon name="heart" filled motion="pop" className={styles.pakkiHeartFilled} />
				) : (
					<span className={styles.pakkiCustomReactionWrap}>
						<ReactionIcon reaction={myReaction} emojiUrl={customEmojiUrl} />
					</span>
				)}
				{(appearNote.reactionAcceptance === 'likeOnly' || showReactionsCount || disableReactionsViewer) && appearNote.reactionCount > 0 && (
					<p className={styles.footerButtonCount}>{formatNumberCount(appearNote.reactionCount)}</p>
				)}
			</button>

			{showClipButton && (
				<button
					type="button"
					aria-label={i18n.ts.clip}
					title={i18n.ts.clip}
					className={cx('_button', footerButtonClass)}
					onClick={(ev) => {
						ev.stopPropagation();
						if (mock) return;
						openAddToClipModal(appearNote);
					}}
				>
					<Icon name="paperclip" />
				</button>
			)}

			<button
				type="button"
				aria-label={i18n.ts.more}
				aria-haspopup="menu"
				title={i18n.ts.more}
				className={cx('_button', footerButtonClass)}
				onClick={showMenu}
			>
				<Icon name="dots" />
			</button>
		</footer>
	);
});
