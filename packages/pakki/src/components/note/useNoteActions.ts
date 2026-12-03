/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
	usePakkiCopy,
	usePakkiOverlay,
	usePakkiPreferences,
	usePakkiRouter,
	usePakkiSession,
} from '../../core/context.js';
import { normalizeReactionKey } from '../../core/emojis.js';
import { getNotePermalink } from './note-format.js';
import type { PakkiMenuItem } from '../../core/overlay.js';
import type { PakkiVisibility } from '../../core/preferences.js';
import type { entities } from 'misskey-js';
import type { PointerEvent as ReactPointerEvent } from 'react';

const LONG_PRESS_MS = 450;

function smallerRenoteVisibility(
	targetVisibility: entities.Note['visibility'],
	preferred: PakkiVisibility,
): 'public' | 'home' | 'followers' {
	const order: Record<'public' | 'home' | 'followers', number> = {
		public: 0,
		home: 1,
		followers: 2,
	};
	const a = targetVisibility in order ? (targetVisibility as 'public' | 'home' | 'followers') : 'home';
	const b = preferred in order ? (preferred as 'public' | 'home' | 'followers') : 'home';
	return order[a] >= order[b] ? a : b;
}

export function useNoteActions(
	sourceNote: entities.Note,
	opts?: { onRemoved?: (noteId: string) => void },
) {
	const { store: session, state: sessionState } = usePakkiSession();
	const { state: prefs } = usePakkiPreferences();
	const { store: overlay } = usePakkiOverlay();
	const { store: router } = usePakkiRouter();
	const { t } = usePakkiCopy();

	const isPureRenote = Misskey.note.isPureRenote(sourceNote);
	const initialDisplayNote = isPureRenote && sourceNote.renote ? sourceNote.renote : sourceNote;

	const [note, setNote] = useState<entities.Note>(initialDisplayNote);
	const [isDeleted, setIsDeleted] = useState(initialDisplayNote.deletedAt != null);
	const [renotedByMe, setRenotedByMe] = useState<boolean>(
		Boolean(isPureRenote && sessionState.account && sourceNote.userId === sessionState.account.id),
	);
	const [isFavorited, setIsFavorited] = useState<boolean | null>(null);
	const [stateLoaded, setStateLoaded] = useState(false);

	const longPressTimerRef = useRef<number | null>(null);
	const longPressTriggeredRef = useRef(false);
	const noteRef = useRef(note);
	noteRef.current = note;

	useEffect(() => {
		const nextTarget = Misskey.note.isPureRenote(sourceNote) && sourceNote.renote ? sourceNote.renote : sourceNote;
		setNote(nextTarget);
		setIsDeleted(nextTarget.deletedAt != null);
		setRenotedByMe(Boolean(
			Misskey.note.isPureRenote(sourceNote) && sessionState.account && sourceNote.userId === sessionState.account.id,
		));
		setStateLoaded(false);
	}, [sourceNote, sessionState.account?.id]);

	useEffect(() => {
		const unsubNote = session.subscribeNote(note.id);
		const unsubBroadcast = session.broadcasts.onNoteUpdated((ev) => {
			if (ev.id !== note.id) return;
			const myId = sessionState.account?.id;

			if (ev.type === 'deleted') {
				setIsDeleted(true);
				return;
			}
			if (ev.type === 'updated') {
				setNote((prev) => ({
					...prev,
					text: ev.body.text,
					cw: ev.body.cw,
					updatedAt: ev.body.updatedAt,
					tags: ev.body.tags ?? prev.tags,
					reactionEmojis: ev.body.emojis ?? prev.reactionEmojis,
					files: ev.body.files ?? prev.files,
					fileIds: ev.body.fileIds ?? prev.fileIds,
				}));
				return;
			}
			if (ev.type === 'reacted') {
				setNote((prev) => {
					const reactions = { ...(prev.reactions ?? {}) };
					reactions[ev.body.reaction] = (reactions[ev.body.reaction] ?? 0) + 1;
					const reactionEmojis = ev.body.emoji
						? { ...(prev.reactionEmojis ?? {}), [ev.body.emoji.name]: ev.body.emoji.url }
						: prev.reactionEmojis;
					return {
						...prev,
						reactions,
						reactionEmojis,
						myReaction: myId && ev.body.userId === myId ? ev.body.reaction : prev.myReaction,
					};
				});
				return;
			}
			if (ev.type === 'unreacted') {
				setNote((prev) => {
					const reactions = { ...(prev.reactions ?? {}) };
					const nextCount = (reactions[ev.body.reaction] ?? 1) - 1;
					if (nextCount <= 0) {
						delete reactions[ev.body.reaction];
					} else {
						reactions[ev.body.reaction] = nextCount;
					}
					const sameMine = prev.myReaction != null
						&& normalizeReactionKey(prev.myReaction) === normalizeReactionKey(ev.body.reaction);
					return {
						...prev,
						reactions,
						myReaction: myId && ev.body.userId === myId && sameMine ? undefined : prev.myReaction,
					};
				});
				return;
			}
			if (ev.type === 'repliesCountChanged') {
				setNote((prev) => ({ ...prev, repliesCount: Math.max(0, prev.repliesCount + ev.body.delta) }));
				return;
			}
			if (ev.type === 'renoteCountChanged') {
				setNote((prev) => ({ ...prev, renoteCount: Math.max(0, prev.renoteCount + ev.body.delta) }));
				return;
			}
			if (ev.type === 'pollVoted') {
				setNote((prev) => {
					if (!prev.poll) return prev;
					return {
						...prev,
						poll: {
							...prev.poll,
							choices: prev.poll.choices.map((c, idx) => (idx === ev.body.choice
								? {
									...c,
									votes: c.votes + 1,
									isVoted: myId != null && ev.body.userId === myId ? true : c.isVoted,
								}
								: c)),
						},
					};
				});
			}
		});
		return () => {
			unsubBroadcast();
			unsubNote();
		};
	}, [note.id, session, sessionState.account?.id]);

	const ensureNoteState = useCallback(async () => {
		if (stateLoaded || !sessionState.account) return;
		try {
			const res = await session.getClient().request('notes/state', { noteId: noteRef.current.id });
			setIsFavorited(res.isFavorited);
			setStateLoaded(true);
		} catch {
			setStateLoaded(true);
		}
	}, [session, sessionState.account, stateLoaded]);

	const toggleReaction = useCallback(async (rawReaction: string) => {
		if (!sessionState.account) {
			overlay.openSignInDialog();
			return;
		}
		const prevNote = noteRef.current;
		const existingKey = prevNote.myReaction ? normalizeReactionKey(prevNote.myReaction) : null;
		const targetKey = normalizeReactionKey(rawReaction);

		if (existingKey && existingKey === targetKey) {
			const prevReactions = { ...(prevNote.reactions ?? {}) };
			const matchingKey = Object.keys(prevReactions).find((k) => normalizeReactionKey(k) === existingKey) ?? prevNote.myReaction!;
			const nextCount = (prevReactions[matchingKey] ?? 1) - 1;
			if (nextCount <= 0) delete prevReactions[matchingKey];
			else prevReactions[matchingKey] = nextCount;
			setNote((cur) => ({ ...cur, reactions: prevReactions, myReaction: undefined }));
			try {
				await session.getClient().request('notes/reactions/delete', { noteId: prevNote.id });
			} catch (err) {
				setNote(prevNote);
				overlay.toast(err instanceof Error ? err.message : 'Failed to remove reaction', 'error');
			}
			return;
		}

		try {
			if (existingKey) {
				await session.getClient().request('notes/reactions/delete', { noteId: prevNote.id });
			}
			await session.getClient().request('notes/reactions/create', {
				noteId: prevNote.id,
				reaction: rawReaction,
			});
			setNote((cur) => {
				const nextReactions = { ...(cur.reactions ?? {}) };
				if (existingKey) {
					const oldKey = Object.keys(nextReactions).find((k) => normalizeReactionKey(k) === existingKey);
					if (oldKey) {
						const dec = (nextReactions[oldKey] ?? 1) - 1;
						if (dec <= 0) delete nextReactions[oldKey];
						else nextReactions[oldKey] = dec;
					}
				}
				nextReactions[targetKey] = (nextReactions[targetKey] ?? 0) + 1;
				return {
					...cur,
					reactions: nextReactions,
					myReaction: targetKey,
				};
			});
		} catch (err) {
			setNote(prevNote);
			overlay.toast(err instanceof Error ? err.message : 'Failed to react', 'error');
		}
	}, [overlay, session, sessionState.account]);

	const openReactionPicker = useCallback(() => {
		if (!sessionState.account) {
			overlay.openSignInDialog();
			return;
		}
		overlay.openReactionPicker((reaction) => {
			void toggleReaction(reaction);
		});
	}, [overlay, sessionState.account, toggleReaction]);

	const toggleQuickRenote = useCallback(async () => {
		if (!sessionState.account) {
			overlay.openSignInDialog();
			return;
		}
		const target = noteRef.current;
		if (renotedByMe) {
			setRenotedByMe(false);
			setNote((cur) => ({ ...cur, renoteCount: Math.max(0, cur.renoteCount - 1) }));
			try {
				await session.getClient().request('notes/unrenote', { noteId: target.id });
			} catch (err) {
				setRenotedByMe(true);
				setNote((cur) => ({ ...cur, renoteCount: cur.renoteCount + 1 }));
				overlay.toast(err instanceof Error ? err.message : 'Failed to unrenote', 'error');
			}
			return;
		}

		const visibility = smallerRenoteVisibility(target.visibility, prefs.defaultVisibility);
		setRenotedByMe(true);
		setNote((cur) => ({ ...cur, renoteCount: cur.renoteCount + 1 }));
		try {
			await session.getClient().request('notes/create', {
				renoteId: target.id,
				visibility,
			});
		} catch (err) {
			setRenotedByMe(false);
			setNote((cur) => ({ ...cur, renoteCount: Math.max(0, cur.renoteCount - 1) }));
			overlay.toast(err instanceof Error ? err.message : 'Failed to renote', 'error');
		}
	}, [overlay, prefs.defaultVisibility, renotedByMe, session, sessionState.account]);

	const openReplyComposer = useCallback(() => {
		if (!sessionState.account) {
			overlay.openSignInDialog();
			return;
		}
		overlay.openComposer({ reply: noteRef.current });
	}, [overlay, sessionState.account]);

	const openQuoteComposer = useCallback(() => {
		if (!sessionState.account) {
			overlay.openSignInDialog();
			return;
		}
		overlay.openComposer({ renote: noteRef.current });
	}, [overlay, sessionState.account]);

	const copyLink = useCallback(() => {
		const link = getNotePermalink(noteRef.current.id);
		if (typeof window !== 'undefined' && window.navigator.clipboard?.writeText) {
			void window.navigator.clipboard.writeText(link).then(() => {
				overlay.toast(t('linkCopied'), 'success');
			}).catch(() => {});
		}
	}, [overlay, t]);

	const toggleFavorite = useCallback(async () => {
		if (!sessionState.account) {
			overlay.openSignInDialog();
			return;
		}
		const next = !isFavorited;
		setIsFavorited(next);
		try {
			await session.getClient().request(next ? 'notes/favorites/create' : 'notes/favorites/delete', {
				noteId: noteRef.current.id,
			});
		} catch (err) {
			setIsFavorited(!next);
			overlay.toast(err instanceof Error ? err.message : 'Failed', 'error');
		}
	}, [isFavorited, overlay, session, sessionState.account]);

	const openMoreMenu = useCallback(async (anchor: HTMLElement) => {
		const rect = anchor.getBoundingClientRect();
		await ensureNoteState();
		const target = noteRef.current;
		const me = sessionState.account;
		const isMine = Boolean(me && me.id === target.userId);
		const isPinned = Boolean(me?.pinnedNoteIds.includes(target.id));

		const items: PakkiMenuItem[] = [
			{
				id: 'detail',
				label: t('openDetail'),
				icon: 'ti-arrow-up-right',
				onSelect: () => router.navigate(`/notes/${target.id}`, 'push'),
			},
			{
				id: 'quote',
				label: t('quote'),
				icon: 'ti-quote',
				onSelect: openQuoteComposer,
			},
			{
				id: 'copy',
				label: t('copyLink'),
				icon: 'ti-link',
				onSelect: copyLink,
			},
		];

		if (me) {
			items.push({
				id: 'fav',
				label: isFavorited ? t('favoriteRemove') : t('favoriteAdd'),
				icon: 'ti-bookmark',
				onSelect: () => {
					void toggleFavorite();
				},
			});
			items.push({
				id: 'clip',
				label: t('addToClip'),
				icon: 'ti-paperclip',
				onSelect: async () => {
					try {
						const clips = await session.getClient().request('clips/list', {});
						if (clips.length === 0) return;
						overlay.openMenu(rect, clips.map((clip) => ({
							id: clip.id,
							label: clip.name,
							icon: 'ti-paperclip',
							onSelect: () => {
								void session.getClient().request('clips/add-note', {
									clipId: clip.id,
									noteId: target.id,
								})
									.then(() => overlay.toast(clip.name, 'success'))
									.catch((err) => overlay.toast(err instanceof Error ? err.message : 'Action failed', 'error'));
							},
						})));
					} catch (err) {
						overlay.toast(err instanceof Error ? err.message : 'Action failed', 'error');
					}
				},
			});
		}

		if (isMine) {
			if (me?.policies.canEditNote) {
				items.push({
					id: 'edit',
					label: t('editNote'),
					icon: 'ti-edit',
					onSelect: () => overlay.openComposer({ editingNote: target }),
				});
			}
			items.push({
				id: 'pin',
				label: isPinned ? t('unpinNote') : t('pinNote'),
				icon: 'ti-pinned',
				onSelect: () => {
					void session.getClient().request(isPinned ? 'i/unpin' : 'i/pin', { noteId: target.id })
						.then(() => session.refresh());
				},
			});
			items.push({
				id: 'delete',
				label: t('deleteNote'),
				icon: 'ti-trash',
				danger: true,
				onSelect: async () => {
					const ok = await overlay.confirm({ message: t('deleteNoteConfirm') });
					if (!ok) return;
					await session.getClient().request('notes/delete', { noteId: target.id });
					setIsDeleted(true);
					opts?.onRemoved?.(target.id);
				},
			});
		}

		overlay.openMenu(rect, items);
	}, [copyLink, ensureNoteState, isFavorited, openQuoteComposer, opts, overlay, router, session, sessionState.account, t, toggleFavorite]);

	const clearLongPress = () => {
		if (longPressTimerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(longPressTimerRef.current);
			longPressTimerRef.current = null;
		}
	};

	const onReactPointerDown = (ev: ReactPointerEvent<HTMLButtonElement>) => {
		if (ev.button !== 0 || typeof window === 'undefined') return;
		longPressTriggeredRef.current = false;
		clearLongPress();
		longPressTimerRef.current = window.setTimeout(() => {
			longPressTimerRef.current = null;
			longPressTriggeredRef.current = true;
			openReactionPicker();
		}, LONG_PRESS_MS);
	};

	const onReactPointerUp = () => {
		clearLongPress();
	};

	const onReactClick = () => {
		if (longPressTriggeredRef.current) {
			longPressTriggeredRef.current = false;
			return;
		}
		if (noteRef.current.myReaction) {
			void toggleReaction(noteRef.current.myReaction);
		} else {
			void toggleReaction('❤️');
		}
	};

	return {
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
	};
}
