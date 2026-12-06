/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';
import * as Misskey from 'misskey-js';
import { notePage } from '@@/js/note.js';
import { pakkiApi, subscribePakkiNote } from '../core/api-client.js';
import { markPakkiNoteDeleted, patchPakkiNote } from '../core/entity-store.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../core/host-context.js';
import { pakkiI18n } from '../core/runtime.js';
import { parseMfmCached } from '../mfm/mfm-context.js';
import type { PakkiMenuItemInput } from '../overlays/PakkiMenu.js';
import { pakkiAlert, pakkiConfirm, pakkiPopupMenu, pakkiToast } from '../overlays/PakkiOverlayHost.js';
import {
	extractPakkiPreviewUrls,
	shouldCollapsePakkiNote,
	usePakkiHeightCollapse,
	usePakkiNoteContext,
} from './note-context.js';
import {
	PAKKI_NOTE_MENU_CANCEL_MOVE_PX,
	PAKKI_NOTE_MENU_LONG_PRESS_MS,
	PAKKI_NOTE_MENU_PRESS_HINT_MS,
	acquirePakkiSelectionSuppression,
	canTriggerPakkiNoteContextMenu,
	canTriggerPakkiNoteLongPress,
	clearPakkiWindowSelection,
	installPakkiClickSwallower,
} from './pakki-note-drawer-utils.js';
import {
	PAKKI_DEFAULT_REACTION,
	applyPakkiThreadLineDomStyle,
	checkPakkiNoteWordMute,
	checkPakkiSensitiveSoftMute,
	focusNextPakkiNote,
	focusPrevPakkiNote,
	getPakkiAppearNote,
	getPakkiMyRenoteId,
	setPakkiMyRenoteId,
	setPakkiMyRenoted,
	smallerPakkiRenoteVisibility,
	usePakkiReactButton,
	usePakkiRenote,
} from './pakki-note-actions.js';

export type UsePakkiNoteControllerParams = {
	note: Misskey.entities.Note;
	pinned: boolean;
	mock: boolean;
	withHardMute: boolean;
	embeddedInThread: boolean;
	isFloatingDrawerCard?: boolean;
	forceNoteCapture?: boolean;
	onChildrenChanged?: (event: { action: 'added' | 'removed'; childId: string }) => void;
	onReaction?: (emoji: string) => void;
	onRemoveReaction?: (emoji: string) => void;
};

const NO_CAPTURED_REACTION = Symbol('noCapturedReaction');

function normalizeCapturedReactionName(raw: string): string {
	const withHost = raw.replace(/^:(\w+):$/, ':$1@.:');
	return withHost.includes('\u200d') ? withHost : withHost.replace(/\ufe0f/g, '');
}

type CapturedNotePatch = Partial<
	Pick<Misskey.entities.Note, 'cw' | 'text' | 'updatedAt' | 'tags' | 'emojis' | 'fileIds' | 'files'>
>;

export function usePakkiNoteController({
	note,
	pinned,
	mock,
	withHardMute,
	embeddedInThread,
	isFloatingDrawerCard = false,
	forceNoteCapture = false,
	onChildrenChanged,
	onReaction,
	onRemoveReaction,
}: UsePakkiNoteControllerParams) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const noteCtx = usePakkiNoteContext();

	const isPakkiUi = snapshot ? (snapshot.uiMode === 'pakki' || snapshot.uiMode === 'pakki-standalone') : true;
	const me = noteCtx?.currentUser ?? null;

	const rawNote = note;
	const isRenote = Misskey.note.isPureRenote(rawNote);
	const baseAppearNote = useMemo(() => getPakkiAppearNote(rawNote), [rawNote]);
	const [capturedPatch, setCapturedPatch] = useState<CapturedNotePatch | null>(null);
	const [pollChoices, setPollChoices] = useState<NonNullable<Misskey.entities.Note['poll']>['choices']>(
		() => baseAppearNote.poll?.choices ?? [],
	);
	const appearNote = useMemo<Misskey.entities.Note>(() => {
		const merged = capturedPatch ? { ...baseAppearNote, ...capturedPatch } : baseAppearNote;
		if (merged.poll && pollChoices !== merged.poll.choices) {
			return {
				...merged,
				poll: {
					...merged.poll,
					choices: pollChoices,
				},
			};
		}
		return merged;
	}, [baseAppearNote, capturedPatch, pollChoices]);
	const isMyRenote = me != null && me.id === rawNote.userId;

	const rootElRef = useRef<HTMLDivElement | null>(null);
	const articleElRef = useRef<HTMLElement | null>(null);
	const menuButtonRef = useRef<HTMLButtonElement | null>(null);
	const renoteButtonRef = useRef<HTMLButtonElement | null>(null);
	const renoteTimeRef = useRef<HTMLButtonElement | null>(null);
	const reactButtonRef = useRef<HTMLButtonElement | null>(null);
	const reactionPickerButtonRef = useRef<HTMLButtonElement | null>(null);
	const clipButtonRef = useRef<HTMLButtonElement | null>(null);
	const likeButtonRef = useRef<HTMLButtonElement | null>(null);
	const [drawerState, setDrawerState] = useState<{
		originEl: HTMLElement;
		items: readonly PakkiMenuItemInput[];
		anchorX?: number;
	} | null>(null);
	const longContentRef = useRef<HTMLDivElement | null>(null);
	const openGalleryRef = useRef<(() => void) | null>(null);
	const standaloneRootLineRef = useRef<HTMLDivElement | null>(null);

	const [isDeleted, setIsDeleted] = useState(false);
	const [showContent, setShowContent] = useState(false);
	const [translating, setTranslating] = useState(false);
	const [translation, setTranslation] = useState<Misskey.entities.NotesTranslateResponse | null>(null);
	const [inReplyToCollapsed, setInReplyToCollapsed] = useState(() => Boolean(noteCtx?.collapseNotesRepliedTo));
	const [renoteCollapsed, setRenoteCollapsed] = useState(() => Boolean(
		noteCtx?.collapseEverything
		|| (noteCtx?.alwaysCollapseRenotes && isRenote)
		|| (noteCtx?.collapseRenotes && isRenote && (
			(me != null && (me.id === rawNote.userId || me.id === appearNote.userId))
			|| appearNote.myReaction != null
		)),
	));

	const computeSoftMute = useCallback((target: Misskey.entities.Note = baseAppearNote) => {
		if (!me) return false as const;
		const wordMute = checkPakkiNoteWordMute(target, me, noteCtx?.mutedWords);
		if (wordMute) return wordMute;
		return checkPakkiSensitiveSoftMute(target, Boolean(noteCtx?.inTimeline && noteCtx?.timelineWithSensitive === false));
	}, [baseAppearNote, me, noteCtx?.inTimeline, noteCtx?.mutedWords, noteCtx?.timelineWithSensitive]);

	const hardMuted = useMemo(() => (
		withHardMute && me ? Boolean(checkPakkiNoteWordMute(appearNote, me, noteCtx?.hardMutedWords)) : false
	), [appearNote, me, noteCtx?.hardMutedWords, withHardMute]);

	const [muted, setMuted] = useState<Array<string | readonly string[]> | 'sensitiveMute' | false>(() => computeSoftMute(baseAppearNote));

	const [myReaction, setMyReaction] = useState<string | null | undefined>(() => appearNote.myReaction);
	const [reactions, setReactions] = useState<Record<string, number>>(() => ({ ...(appearNote.reactions ?? {}) }));
	const [reactionEmojis, setReactionEmojis] = useState<Record<string, string>>(() => ({ ...(appearNote.reactionEmojis ?? {}) }));
	const [repliesCount, setRepliesCount] = useState<number>(() => appearNote.repliesCount ?? 0);
	const [renoteCount, setRenoteCount] = useState<number>(() => appearNote.renoteCount ?? 0);
	const [reactionCount, setReactionCount] = useState<number>(() => (
		Object.values(appearNote.reactions ?? {}).reduce((sum, count) => sum + count, 0)
		|| appearNote.reactionCount
		|| 0
	));

	const [standaloneRootLine, setStandaloneRootLine] = useState<{ connected: boolean; scale: number }>({
		connected: false,
		scale: 0,
	});

	useEffect(() => {
		setIsDeleted(false);
		setShowContent(false);
		setTranslation(null);
		setTranslating(false);
		setCapturedPatch(null);
		setPollChoices(baseAppearNote.poll?.choices ?? []);
		setStandaloneRootLine({ connected: false, scale: 0 });
		setMuted(computeSoftMute());
		setMyReaction(baseAppearNote.myReaction);
		setReactions({ ...(baseAppearNote.reactions ?? {}) });
		setReactionEmojis({ ...(baseAppearNote.reactionEmojis ?? {}) });
		setRepliesCount(baseAppearNote.repliesCount ?? 0);
		setRenoteCount(baseAppearNote.renoteCount ?? 0);
		setReactionCount(
			Object.values(baseAppearNote.reactions ?? {}).reduce((sum, count) => sum + count, 0)
			|| baseAppearNote.reactionCount
			|| 0,
		);
	}, [
		baseAppearNote.id,
		baseAppearNote.myReaction,
		baseAppearNote.poll?.choices,
		baseAppearNote.reactionCount,
		baseAppearNote.reactionEmojis,
		baseAppearNote.reactions,
		baseAppearNote.renoteCount,
		baseAppearNote.repliesCount,
		baseAppearNote.text,
		baseAppearNote.cw,
		baseAppearNote.updatedAt,
		computeSoftMute,
	]);

	const onChildrenChangedRef = useRef(onChildrenChanged);
	onChildrenChangedRef.current = onChildrenChanged;

	useEffect(() => {
		if (mock || typeof window === 'undefined') return undefined;
		const realtimeEnabled = snapshot?.realtimeMode ?? true;
		const ageMs = Date.now() - new Date(baseAppearNote.createdAt).getTime();
		const withinFreshWindow = !Number.isFinite(ageMs) || ageMs < 5 * 60 * 1000;
		if (!forceNoteCapture && (!realtimeEnabled || !withinFreshWindow)) {
			return undefined;
		}
		const targetNoteId = baseAppearNote.id;
		const reactionUserMap = new Map<string, string | typeof NO_CAPTURED_REACTION>();
		let latestPollVotedKey: string | null = null;
		const subscribedIds = new Set<string>([targetNoteId]);
		if (isRenote && rawNote.id !== targetNoteId) {
			subscribedIds.add(rawNote.id);
		}
		const unsubs: Array<() => void> = [];

		const handleCapturedUpdate = (type: string, body: unknown) => {
			const payload = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
			switch (type) {
				case 'reacted': {
					const userId = typeof payload.userId === 'string' ? payload.userId : '';
					const rawReaction = typeof payload.reaction === 'string' ? payload.reaction : '';
					if (!rawReaction) return;
					const normalized = normalizeCapturedReactionName(rawReaction);
					if (userId && reactionUserMap.get(userId) === normalized) return;
					if (userId) reactionUserMap.set(userId, normalized);
					const emojiMeta = payload.emoji as { name?: string; url?: string } | null | undefined;
					if (emojiMeta?.name && emojiMeta.url) {
						setReactionEmojis((prev) => (prev[emojiMeta.name!] === emojiMeta.url
							? prev
							: { ...prev, [emojiMeta.name!]: emojiMeta.url! }));
					}
					setReactions((prev) => ({
						...prev,
						[normalized]: (prev[normalized] ?? 0) + 1,
					}));
					setReactionCount((c) => c + 1);
					if (me?.id && userId === me.id) {
						setMyReaction(normalized);
					}
					patchPakkiNote(targetNoteId, (prev) => {
						const nextReactions = { ...prev.reactions, [normalized]: (prev.reactions[normalized] ?? 0) + 1 };
						return {
							...prev,
							reactions: nextReactions,
							reactionCount: (prev.reactionCount ?? 0) + 1,
							myReaction: me?.id && userId === me.id ? normalized : prev.myReaction,
							reactionEmojis: emojiMeta?.name && emojiMeta.url
								? { ...prev.reactionEmojis, [emojiMeta.name]: emojiMeta.url }
								: prev.reactionEmojis,
						};
					});
					break;
				}
				case 'unreacted': {
					const userId = typeof payload.userId === 'string' ? payload.userId : '';
					const rawReaction = typeof payload.reaction === 'string' ? payload.reaction : '';
					if (!rawReaction) return;
					const normalized = normalizeCapturedReactionName(rawReaction);
					if (userId && reactionUserMap.get(userId) === NO_CAPTURED_REACTION) return;
					if (userId) reactionUserMap.set(userId, NO_CAPTURED_REACTION);
					setReactions((prev) => {
						const currentCount = prev[normalized] ?? 0;
						const next = { ...prev };
						if (currentCount <= 1) {
							delete next[normalized];
						} else {
							next[normalized] = currentCount - 1;
						}
						return next;
					});
					setReactionCount((c) => Math.max(0, c - 1));
					if (me?.id && userId === me.id) {
						setMyReaction(null);
					}
					patchPakkiNote(targetNoteId, (prev) => {
						const currentCount = prev.reactions[normalized] ?? 0;
						const nextReactions = { ...prev.reactions };
						if (currentCount <= 1) {
							delete nextReactions[normalized];
						} else {
							nextReactions[normalized] = currentCount - 1;
						}
						return {
							...prev,
							reactions: nextReactions,
							reactionCount: Math.max(0, (prev.reactionCount ?? 0) - 1),
							myReaction: me?.id && userId === me.id ? null : prev.myReaction,
						};
					});
					break;
				}
				case 'pollVoted': {
					const userId = typeof payload.userId === 'string' ? payload.userId : '';
					const choiceIdx = typeof payload.choice === 'number' ? payload.choice : -1;
					if (choiceIdx < 0) return;
					const key = `${userId}:${choiceIdx}`;
					if (key === latestPollVotedKey) return;
					latestPollVotedKey = key;
					setPollChoices((prev) => {
						const existing = prev[choiceIdx];
						if (!existing) return prev;
						const next = [...prev];
						next[choiceIdx] = {
							...existing,
							votes: existing.votes + 1,
							...(me?.id && userId === me.id ? { isVoted: true } : {}),
						};
						return next;
					});
					break;
				}
				case 'repliesCountChanged': {
					const delta = payload.delta === -1 ? -1 : payload.delta === 1 ? 1 : 0;
					if (delta !== 0) {
						setRepliesCount((c) => Math.max(0, c + delta));
					}
					break;
				}
				case 'renoteCountChanged': {
					const delta = payload.delta === -1 ? -1 : payload.delta === 1 ? 1 : 0;
					if (delta !== 0) {
						setRenoteCount((c) => Math.max(0, c + delta));
					}
					break;
				}
				case 'childrenChanged': {
					const action = payload.action;
					const childId = payload.childId;
					if ((action === 'added' || action === 'removed') && typeof childId === 'string') {
						onChildrenChangedRef.current?.({ action, childId });
					}
					break;
				}
				case 'updated': {
					const patch: CapturedNotePatch = {
						cw: (payload.cw as string | null | undefined) ?? null,
						text: (payload.text as string | null | undefined) ?? null,
						updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : undefined,
						tags: Array.isArray(payload.tags) ? (payload.tags as string[]) : undefined,
						emojis: (payload.emojis as Record<string, string> | undefined) ?? undefined,
						fileIds: Array.isArray(payload.fileIds) ? (payload.fileIds as string[]) : undefined,
						files: Array.isArray(payload.files) ? (payload.files as Misskey.entities.DriveFile[]) : undefined,
					};
					setCapturedPatch(patch);
					setTranslation(null);
					setMuted(computeSoftMute({ ...baseAppearNote, ...patch }));
					patchPakkiNote(targetNoteId, patch);
					break;
				}
				case 'deleted': {
					markPakkiNoteDeleted(targetNoteId);
					setIsDeleted(true);
					noteCtx?.onNoteDeleted?.(targetNoteId);
					break;
				}
			}
		};

		for (const id of subscribedIds) {
			if (id === rawNote.id && id !== targetNoteId) {
				unsubs.push(subscribePakkiNote(id, (type) => {
					if (type === 'deleted') {
						markPakkiNoteDeleted(id);
						setIsDeleted(true);
						noteCtx?.onNoteDeleted?.(id);
					}
				}));
			} else {
				unsubs.push(subscribePakkiNote(id, handleCapturedUpdate));
			}
		}

		return () => {
			for (const unsub of unsubs) unsub();
		};
	}, [
		baseAppearNote.createdAt,
		baseAppearNote.id,
		forceNoteCapture,
		isRenote,
		me?.id,
		mock,
		noteCtx,
		rawNote.id,
		snapshot?.realtimeMode,
	]);

	const urls = useMemo(() => (
		extractPakkiPreviewUrls(appearNote.text).filter((url) => appearNote.renote?.url !== url && appearNote.renote?.uri !== url)
	), [appearNote.renote?.uri, appearNote.renote?.url, appearNote.text]);

	const parsedMfm = useMemo(() => (
		appearNote.text ? parseMfmCached(appearNote.text, false) : null
	), [appearNote.text]);

	const isLong = useMemo(() => shouldCollapsePakkiNote(appearNote, urls), [appearNote, urls]);

	const {
		collapsed,
		setCollapsed,
		isAnimating: longCollapseAnimating,
	} = usePakkiHeightCollapse({
		elRef: longContentRef,
		initialCollapsed: appearNote.cw == null && isLong,
		resetKey: appearNote.id,
	});

	const disableReactionsViewer = Boolean(noteCtx?.disableReactionsViewer);
	const enableTranslateButton = Boolean(noteCtx?.enableTranslateButton);
	const canTranslate = Boolean(me && noteCtx?.canTranslate);
	const isEnabledUrlPreview = (noteCtx?.enableUrlPreview ?? true) && !noteCtx?.disableUrlPreview;
	const canRenote = ['public', 'home'].includes(appearNote.visibility)
		|| (appearNote.visibility === 'followers' && appearNote.userId === me?.id);
	const canPakkiRenote = canRenote && (!appearNote.channel || Boolean(appearNote.channel.allowRenoteToExternal));

	const navigatePath = useCallback((path: string, ev?: ReactMouseEvent<HTMLElement>) => {
		ev?.stopPropagation();
		if (ev && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0) {
			ev.preventDefault();
		} else if (ev) {
			return;
		}
		if (noteCtx?.onNavigate) {
			noteCtx.onNavigate(path);
		} else if (bridge) {
			bridge.actions.navigate(path);
		}
	}, [bridge, noteCtx]);

	const applyLocalReactionSet = useCallback((reaction: string) => {
		setReactions((prev) => {
			const next = { ...prev };
			if (myReaction != null && next[myReaction] != null) {
				next[myReaction] = Math.max(0, next[myReaction] - 1);
				if (next[myReaction] === 0) delete next[myReaction];
			}
			next[reaction] = (next[reaction] ?? 0) + 1;
			return next;
		});
		if (myReaction != null) {
			onRemoveReaction?.(myReaction);
		} else {
			setReactionCount((c) => c + 1);
		}
		onReaction?.(reaction);
		setMyReaction(reaction);
	}, [myReaction, onReaction, onRemoveReaction]);

	const applyLocalReactionUndo = useCallback(() => {
		if (myReaction == null) return;
		const old = myReaction;
		setReactions((prev) => {
			const next = { ...prev };
			if (next[old] != null) {
				next[old] = Math.max(0, next[old] - 1);
				if (next[old] === 0) delete next[old];
			}
			return next;
		});
		setReactionCount((c) => Math.max(0, c - 1));
		setMyReaction(null);
		onRemoveReaction?.(old);
	}, [myReaction, onRemoveReaction]);

	const handleViewerReactionToggled = useCallback((emoji: string, delta: number) => {
		if (delta < 0) {
			setReactions((prev) => {
				const next = { ...prev };
				if (next[emoji] != null) {
					next[emoji] = Math.max(0, next[emoji] + delta);
					if (next[emoji] === 0) delete next[emoji];
				}
				return next;
			});
			setReactionCount((c) => Math.max(0, c + delta));
			if (myReaction === emoji) setMyReaction(null);
			onRemoveReaction?.(emoji);
		} else if (delta > 0) {
			applyLocalReactionSet(emoji);
		}
	}, [applyLocalReactionSet, myReaction, onRemoveReaction]);

	const pakkiRenote = usePakkiRenote({
		noteId: appearNote.id,
		getRenoteCount: () => renoteCount,
		canRenote: () => canPakkiRenote,
		initialIsMyPureRenote: isPakkiUi && isRenote && isMyRenote,
		checkServerRenoteState: async () => {
			if (mock || !me) return false;
			if (noteCtx?.checkMyRenoteState) {
				return await noteCtx.checkMyRenoteState(appearNote.id);
			}
			try {
				const state = await pakkiApi<{ myRenoteId?: string | null }>('notes/state', { noteId: appearNote.id });
				return state.myRenoteId != null;
			} catch {
				return false;
			}
		},
		onCreateRenote: async () => {
			if (mock) {
				setRenoteCount((c) => c + 1);
				return true;
			}
			if (noteCtx?.onRequireLogin && !(await noteCtx.onRequireLogin(appearNote.id))) {
				return false;
			}
			if (renoteButtonRef.current) noteCtx?.onPlayRipple?.(renoteButtonRef.current);
			if (noteCtx?.onCreateRenote) {
				const ok = await noteCtx.onCreateRenote(appearNote);
				if (ok) setRenoteCount((c) => c + 1);
				return ok;
			}
			try {
				const visibility = smallerPakkiRenoteVisibility(
					appearNote.visibility,
					noteCtx?.defaultNoteVisibility ?? 'public',
				);
				const finalVis = appearNote.channel?.isSensitive
					? smallerPakkiRenoteVisibility(visibility, 'home')
					: visibility;
				const res = await pakkiApi<{ createdNote: Misskey.entities.Note }>('notes/create', {
					localOnly: noteCtx?.defaultNoteLocalOnly ?? false,
					visibility: finalVis,
					renoteId: appearNote.id,
				});
				setPakkiMyRenoteId(appearNote.id, res.createdNote.id);
				setRenoteCount((c) => c + 1);
				pakkiToast(pakkiI18n.ts.renoted);
				return true;
			} catch (err) {
				void pakkiAlert({
					type: 'error',
					text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
				});
				return false;
			}
		},
		onDeleteRenote: async () => {
			if (mock) {
				setRenoteCount((c) => Math.max(0, c - 1));
				return true;
			}
			if (noteCtx?.onRequireLogin && !(await noteCtx.onRequireLogin(appearNote.id))) {
				return false;
			}
			if (noteCtx?.onDeleteRenote) {
				const ok = await noteCtx.onDeleteRenote(appearNote, rawNote);
				if (ok) setRenoteCount((c) => Math.max(0, c - 1));
				return ok;
			}
			try {
				await pakkiApi('notes/unrenote', { noteId: appearNote.id });
				setRenoteCount((c) => Math.max(0, c - 1));
				const trackedRenoteId = getPakkiMyRenoteId(appearNote.id);
				if (trackedRenoteId) {
					setPakkiMyRenoteId(appearNote.id, null);
					noteCtx?.onNoteDeleted?.(trackedRenoteId);
				}
				if (isRenote && isMyRenote) {
					setIsDeleted(true);
					noteCtx?.onNoteDeleted?.(rawNote.id);
				}
				pakkiToast(pakkiI18n.ts.unrenote);
				return true;
			} catch (err) {
				void pakkiAlert({
					type: 'error',
					text: err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened,
				});
				return false;
			}
		},
	});

	const submitReaction = useCallback(async (emoji: string) => {
		if (!mock && noteCtx?.onRequireLogin && !(await noteCtx.onRequireLogin(appearNote.id))) {
			return;
		}
		if (!mock && noteCtx?.confirmOnReact) {
			const { canceled } = await pakkiConfirm({
				type: 'question',
				text: pakkiI18n.tsx.reactAreYouSure({ emoji: emoji.replace('@.', '') }),
			});
			if (canceled) return;
		}
		noteCtx?.onReactFeedback?.(true);
		const targetBtn = likeButtonRef.current ?? reactButtonRef.current;
		if (targetBtn) noteCtx?.onPlayRipple?.(targetBtn);

		if (mock) {
			applyLocalReactionSet(emoji);
			return;
		}
		if (noteCtx?.onToggleReaction) {
			await noteCtx.onToggleReaction(appearNote.id, emoji, myReaction);
			applyLocalReactionSet(emoji);
			return;
		}
		if (myReaction != null && myReaction !== emoji) {
			await pakkiApi('notes/reactions/delete', { noteId: appearNote.id });
		}
		await pakkiApi('notes/reactions/create', { noteId: appearNote.id, reaction: emoji });
		applyLocalReactionSet(emoji);
	}, [appearNote.id, applyLocalReactionSet, mock, myReaction, noteCtx]);

	const undoReaction = useCallback(async () => {
		if (myReaction == null) return;
		if (mock) {
			applyLocalReactionUndo();
			return;
		}
		if (noteCtx?.onToggleReaction) {
			await noteCtx.onToggleReaction(appearNote.id, myReaction, myReaction);
			applyLocalReactionUndo();
			return;
		}
		await pakkiApi('notes/reactions/delete', { noteId: appearNote.id });
		applyLocalReactionUndo();
	}, [appearNote.id, applyLocalReactionUndo, mock, myReaction, noteCtx]);

	const openReactionPicker = useCallback((anchorOverrideEl?: HTMLElement | null) => {
		if (appearNote.reactionAcceptance === 'likeOnly' || disableReactionsViewer) {
			void submitReaction(PAKKI_DEFAULT_REACTION);
			return;
		}
		rootElRef.current?.blur();
		if (noteCtx?.onOpenReactionPicker) {
			const anchorEl = anchorOverrideEl ?? reactionPickerButtonRef.current ?? reactButtonRef.current;
			noteCtx.onOpenReactionPicker(anchorEl, rawNote, (emoji) => {
				void submitReaction(emoji);
			});
			return;
		}
		void submitReaction(PAKKI_DEFAULT_REACTION);
	}, [appearNote.reactionAcceptance, disableReactionsViewer, noteCtx, rawNote, submitReaction]);

	const handleOpenReactionPickerFromFooter = useCallback((anchorEl?: HTMLElement | null) => {
		openReactionPicker(anchorEl ?? reactionPickerButtonRef.current);
	}, [openReactionPicker]);

	const reactBtnHandlers = usePakkiReactButton({
		getMyReaction: () => myReaction,
		canPickCustom: () => appearNote.reactionAcceptance !== 'likeOnly' && !disableReactionsViewer,
		onQuickHeart: () => { void submitReaction(PAKKI_DEFAULT_REACTION); },
		onUndo: () => { void undoReaction(); },
		onOpenPicker: openReactionPicker,
	});

	const handleToggleReact = useCallback(() => {
		if (myReaction == null) {
			openReactionPicker();
		} else {
			void undoReaction();
		}
	}, [myReaction, openReactionPicker, undoReaction]);

	const handleReply = useCallback(() => {
		if (mock) return;
		noteCtx?.onReply?.(appearNote);
	}, [appearNote, mock, noteCtx]);

	const handleQuote = useCallback(() => {
		if (mock) return;
		noteCtx?.onQuote?.(appearNote);
	}, [appearNote, mock, noteCtx]);

	const handleTranslate = useCallback(async () => {
		if (mock || !canTranslate || translating || translation != null) return;
		setCollapsed(false);
		setTranslating(true);
		try {
			const targetLang = noteCtx?.lang ?? 'en-US';
			const result = noteCtx?.onTranslateNote
				? await noteCtx.onTranslateNote(appearNote.id, targetLang)
				: await pakkiApi<Misskey.entities.NotesTranslateResponse>('notes/translate', {
					noteId: appearNote.id,
					targetLang,
				});
			setTranslation(result);
		} catch {
			void pakkiAlert({
				type: 'error',
				text: pakkiI18n.ts.somethingHappened,
			});
		} finally {
			setTranslating(false);
		}
	}, [appearNote.id, canTranslate, mock, noteCtx, setCollapsed, translating, translation]);

	const buildFallbackDrawerItems = useCallback((): PakkiMenuItemInput[] => {
		const path = notePage(appearNote);
		const items: PakkiMenuItemInput[] = [{
			type: 'link',
			text: pakkiI18n.ts.info,
			icon: 'ti ti-info-circle',
			to: path,
		}, {
			text: pakkiI18n.ts.copy,
			icon: 'ti ti-link',
			action: () => {
				if (typeof window !== 'undefined' && window.navigator?.clipboard?.writeText) {
					void window.navigator.clipboard.writeText(path).catch(() => {});
				}
				pakkiToast(pakkiI18n.ts.copiedToClipboard);
			},
		}];
		if (canTranslate) {
			items.push({
				text: pakkiI18n.ts.translate,
				icon: 'ti ti-language',
				action: () => { void handleTranslate(); },
			});
		}
		return items;
	}, [appearNote, canTranslate, handleTranslate]);

	const closeNoteDrawer = useCallback(() => {
		setDrawerState(null);
	}, []);

	const openPakkiNoteDrawer = useCallback((originOverrideEl?: HTMLElement | null, anchorX?: number) => {
		if (mock) return;
		const helpers = {
			translate: () => { void handleTranslate(); },
			currentClip: noteCtx?.currentClip ?? null,
		};
		const originEl = originOverrideEl ?? (embeddedInThread ? articleElRef.current : rootElRef.current);
		if (originEl && noteCtx?.onOpenNoteDrawer) {
			noteCtx.onOpenNoteDrawer(originEl, rawNote, helpers, anchorX);
			return;
		}
		if (originEl) {
			const items = noteCtx?.getNoteMenuItems
				? noteCtx.getNoteMenuItems(rawNote, helpers)
				: buildFallbackDrawerItems();
			setDrawerState({ originEl, items, anchorX });
			return;
		}
		noteCtx?.onOpenNoteMenu?.(reactionPickerButtonRef.current ?? menuButtonRef.current, rawNote, helpers);
	}, [buildFallbackDrawerItems, embeddedInThread, handleTranslate, mock, noteCtx, rawNote]);

	const handleShowMenu = useCallback(() => {
		if (mock) return;
		if (isPakkiUi) {
			openPakkiNoteDrawer();
			return;
		}
		noteCtx?.onOpenNoteMenu?.(menuButtonRef.current, rawNote, {
			translate: () => { void handleTranslate(); },
			currentClip: noteCtx?.currentClip ?? null,
		});
	}, [handleTranslate, isPakkiUi, mock, noteCtx, openPakkiNoteDrawer, rawNote]);

	const handleClip = useCallback(() => {
		if (mock) return;
		noteCtx?.onOpenClipMenu?.(clipButtonRef.current, rawNote, noteCtx?.currentClip ?? null);
	}, [mock, noteCtx, rawNote]);

	const handleShowRenoteMenu = useCallback(() => {
		if (mock && !noteCtx?.onOpenRenoteMenu) return;
		if (noteCtx?.onOpenRenoteMenu) {
			noteCtx.onOpenRenoteMenu(renoteTimeRef.current, rawNote, appearNote);
			return;
		}
		const items: PakkiMenuItemInput[] = [{
			type: 'link',
			text: pakkiI18n.ts.renoteDetails,
			icon: 'ti ti-info-circle',
			to: notePage(rawNote),
		}, {
			text: pakkiI18n.ts.copyLinkRenote,
			icon: 'ti ti-link',
			action: () => {
				if (typeof window !== 'undefined' && window.navigator?.clipboard?.writeText) {
					void window.navigator.clipboard.writeText(notePage(rawNote)).catch(() => {});
				}
				pakkiToast(pakkiI18n.ts.copiedToClipboard);
			},
		}];
		if (isMyRenote) {
			items.push({ type: 'divider' });
			items.push({
				text: pakkiI18n.ts.unrenote,
				icon: 'ti ti-trash',
				danger: true,
				action: async () => {
					await pakkiApi('notes/delete', { noteId: rawNote.id });
					setPakkiMyRenoted(appearNote.id, false);
					setPakkiMyRenoteId(appearNote.id, null);
					setIsDeleted(true);
					noteCtx?.onNoteDeleted?.(rawNote.id);
				},
			});
		}
		void pakkiPopupMenu(items, renoteTimeRef.current);
	}, [appearNote, isMyRenote, mock, noteCtx, rawNote]);

	const handleContextMenu = useCallback((ev: ReactMouseEvent<HTMLElement>) => {
		if (mock || isFloatingDrawerCard) return;
		if (isPakkiUi) {
			if (!canTriggerPakkiNoteContextMenu(ev.target)) return;
			ev.preventDefault();
			ev.stopPropagation();
			openPakkiNoteDrawer(undefined, ev.clientX);
			return;
		}
		if (ev.target instanceof Element && ev.target.closest('a, [href]') != null) return;
		if (typeof window !== 'undefined' && window.getSelection()?.toString() !== '') return;
		ev.stopPropagation();
		if (noteCtx?.useReactionPickerForContextMenu) {
			ev.preventDefault();
			openReactionPicker();
			return;
		}
		noteCtx?.onOpenNoteContextMenu?.(ev, rawNote, {
			translate: () => { void handleTranslate(); },
			currentClip: noteCtx?.currentClip ?? null,
		});
	}, [handleTranslate, isPakkiUi, mock, noteCtx, openPakkiNoteDrawer, openReactionPicker, rawNote]);

	useEffect(() => {
		if (!isPakkiUi || mock || isFloatingDrawerCard || typeof window === 'undefined') return undefined;
		const targetEl = embeddedInThread ? articleElRef.current : rootElRef.current;
		if (!targetEl) return undefined;

		let hintTimer: number | null = null;
		let triggerTimer: number | null = null;
		let contextBlockTimer: number | null = null;
		let activePointerId: number | null = null;
		let startX = 0;
		let startY = 0;
		let blockTouchContextMenu = false;
		let releaseSelectSuppress: (() => void) | null = null;

		const releaseSuppression = () => {
			releaseSelectSuppress?.();
			releaseSelectSuppress = null;
		};

		const clearTimers = () => {
			if (hintTimer != null) {
				window.clearTimeout(hintTimer);
				hintTimer = null;
			}
			if (triggerTimer != null) {
				window.clearTimeout(triggerTimer);
				triggerTimer = null;
			}
			activePointerId = null;
			releaseSuppression();
			delete targetEl.dataset.pakkiPressHolding;
		};

		const onWindowTouchContextBlock = (ev: MouseEvent) => {
			if (!blockTouchContextMenu) return;
			ev.preventDefault();
			ev.stopPropagation();
			ev.stopImmediatePropagation?.();
		};

		const clearContextBlocker = () => {
			blockTouchContextMenu = false;
			window.removeEventListener('contextmenu', onWindowTouchContextBlock, true);
			if (contextBlockTimer != null) {
				window.clearTimeout(contextBlockTimer);
				contextBlockTimer = null;
			}
		};

		const beginPendingSuppression = () => {
			clearContextBlocker();
			blockTouchContextMenu = true;
			window.addEventListener('contextmenu', onWindowTouchContextBlock, true);
			releaseSuppression();
			releaseSelectSuppress = acquirePakkiSelectionSuppression();
		};

		const onPointerDown = (ev: PointerEvent) => {
			if (ev.pointerType === 'mouse' || ev.isPrimary === false) return;
			if (!canTriggerPakkiNoteLongPress(ev.target, ev.clientX, ev.clientY)) return;
			clearTimers();
			beginPendingSuppression();
			activePointerId = ev.pointerId;
			startX = ev.clientX;
			startY = ev.clientY;
			hintTimer = window.setTimeout(() => {
				hintTimer = null;
				if (activePointerId === ev.pointerId) {
					targetEl.dataset.pakkiPressHolding = 'true';
				}
			}, PAKKI_NOTE_MENU_PRESS_HINT_MS);
			triggerTimer = window.setTimeout(() => {
				triggerTimer = null;
				hintTimer = null;
				activePointerId = null;
				releaseSuppression();
				clearPakkiWindowSelection();
				const prevTransition = targetEl.style.transition;
				targetEl.style.transition = 'none';
				delete targetEl.dataset.pakkiPressHolding;
				void targetEl.offsetWidth;
				clearContextBlocker();
				blockTouchContextMenu = true;
				window.addEventListener('contextmenu', onWindowTouchContextBlock, true);
				contextBlockTimer = window.setTimeout(clearContextBlocker, 650);
				installPakkiClickSwallower({
					durationMs: 500,
					ignoreSelector: '[data-pakki-drawer-panel="true"]',
					events: ['pointerup', 'mouseup', 'touchend', 'selectstart', 'click', 'contextmenu'],
				});
				openPakkiNoteDrawer(targetEl);
				window.requestAnimationFrame(() => {
					targetEl.style.transition = prevTransition;
				});
			}, PAKKI_NOTE_MENU_LONG_PRESS_MS);
		};

		const onTouchStart = (ev: TouchEvent) => {
			if (activePointerId != null || ev.touches.length !== 1) return;
			const touch = ev.touches[0];
			if (!touch) return;
			if (canTriggerPakkiNoteLongPress(ev.target, touch.clientX, touch.clientY)) {
				releaseSuppression();
				releaseSelectSuppress = acquirePakkiSelectionSuppression();
			}
		};

		const onPointerMove = (ev: PointerEvent) => {
			if (activePointerId == null || ev.pointerId !== activePointerId) return;
			if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > PAKKI_NOTE_MENU_CANCEL_MOVE_PX) {
				clearTimers();
				clearContextBlocker();
			}
		};

		const onPointerEnd = (ev: PointerEvent) => {
			if (activePointerId == null || ev.pointerId !== activePointerId) return;
			clearTimers();
			clearContextBlocker();
		};

		const onScrollCancel = () => {
			if (activePointerId != null) {
				clearTimers();
				clearContextBlocker();
			}
		};

		const onContextMenuTarget = (ev: MouseEvent) => {
			if (blockTouchContextMenu) {
				ev.preventDefault();
				ev.stopPropagation();
				return;
			}
			if (ev.defaultPrevented || !canTriggerPakkiNoteContextMenu(ev.target)) return;
			ev.preventDefault();
			ev.stopPropagation();
			openPakkiNoteDrawer(targetEl, ev.clientX);
		};

		targetEl.addEventListener('pointerdown', onPointerDown, { passive: true });
		targetEl.addEventListener('touchstart', onTouchStart, { passive: true });
		targetEl.addEventListener('pointermove', onPointerMove, { passive: true });
		targetEl.addEventListener('pointerup', onPointerEnd, { passive: true });
		targetEl.addEventListener('pointercancel', onPointerEnd, { passive: true });
		targetEl.addEventListener('contextmenu', onContextMenuTarget);
		window.addEventListener('scroll', onScrollCancel, { capture: true, passive: true });

		return () => {
			clearTimers();
			clearContextBlocker();
			targetEl.removeEventListener('pointerdown', onPointerDown);
			targetEl.removeEventListener('touchstart', onTouchStart);
			targetEl.removeEventListener('pointermove', onPointerMove);
			targetEl.removeEventListener('pointerup', onPointerEnd);
			targetEl.removeEventListener('pointercancel', onPointerEnd);
			targetEl.removeEventListener('contextmenu', onContextMenuTarget);
			window.removeEventListener('scroll', onScrollCancel, true);
		};
	}, [embeddedInThread, isFloatingDrawerCard, isPakkiUi, mock, openPakkiNoteDrawer]);

	const handleNoteClickToOpen = useCallback((ev: ReactMouseEvent<HTMLDivElement>) => {
		if (mock || !noteCtx?.noteClickToOpen) return;
		ev.stopPropagation();
		if (ev.target instanceof Element && ev.target.closest('a, button, [role="button"], input, textarea, summary, label') != null) {
			return;
		}
		const selection = typeof window !== 'undefined' ? window.document.getSelection() : null;
		if (!selection || selection.toString().length === 0) {
			if (noteCtx.onNoteClick) {
				noteCtx.onNoteClick(appearNote, ev);
			} else {
				navigatePath(`/notes/${appearNote.id}`);
			}
		}
	}, [appearNote, mock, navigatePath, noteCtx]);

	const handleKeyDown = useCallback((ev: ReactKeyboardEvent<HTMLDivElement>) => {
		const target = ev.target instanceof Element ? ev.target : null;
		if (target && target.closest('input, textarea, select, [contenteditable="true"]') != null) {
			return;
		}
		const key = ev.key.toLowerCase();
		if (key === 'r') {
			if (!renoteCollapsed) handleReply();
		} else if (key === 'e' || key === 'a' || ev.key === '+') {
			if (!renoteCollapsed) openReactionPicker();
		} else if (key === 'q') {
			if (!renoteCollapsed && canPakkiRenote) handleQuote();
		} else if (key === 'm') {
			if (!renoteCollapsed) handleShowMenu();
		} else if (key === 'c') {
			if (!renoteCollapsed && noteCtx?.showClipButtonInNoteFooter) handleClip();
		} else if (key === 'o') {
			if (!renoteCollapsed) openGalleryRef.current?.();
		} else if (key === 'v' || ev.key === 'Enter') {
			if (renoteCollapsed) {
				setRenoteCollapsed(false);
			} else if (appearNote.cw != null) {
				setShowContent((v) => !v);
			} else if (isLong) {
				setCollapsed(!collapsed);
			}
		} else if (ev.key === 'Escape') {
			rootElRef.current?.blur();
		} else if (ev.key === 'ArrowUp' || key === 'k' || (ev.key === 'Tab' && ev.shiftKey)) {
			ev.preventDefault();
			focusPrevPakkiNote(rootElRef.current);
		} else if (ev.key === 'ArrowDown' || key === 'j' || (ev.key === 'Tab' && !ev.shiftKey)) {
			ev.preventDefault();
			focusNextPakkiNote(rootElRef.current);
		}
	}, [appearNote.cw, canPakkiRenote, collapsed, handleClip, handleQuote, handleReply, handleShowMenu, isLong, noteCtx?.showClipButtonInNoteFooter, openReactionPicker, renoteCollapsed, setCollapsed]);

	const onStandaloneFoldLine = useCallback((payload: { connected: boolean; scale: number }) => {
		const lineEl = standaloneRootLineRef.current;
		if (lineEl) {
			applyPakkiThreadLineDomStyle(lineEl, payload.scale);
			if (payload.scale <= 0.001 || payload.scale >= 0.999) {
				setStandaloneRootLine(payload);
			}
			return;
		}
		setStandaloneRootLine(payload);
	}, []);

	const isPakkiThreadMode = (
		!embeddedInThread
		&& isPakkiUi
		&& Boolean(appearNote.replyId)
		&& !renoteCollapsed
		&& !inReplyToCollapsed
		&& !isRenote
		&& !pinned
	);

	return {
		noteCtx,
		isPakkiUi,
		rawNote,
		isRenote,
		appearNote,
		rootElRef,
		articleElRef,
		menuButtonRef,
		renoteButtonRef,
		renoteTimeRef,
		reactButtonRef,
		reactionPickerButtonRef,
		clipButtonRef,
		likeButtonRef,
		drawerOpen: drawerState != null,
		drawerOriginEl: drawerState?.originEl ?? null,
		drawerItems: drawerState?.items ?? null,
		drawerAnchorX: drawerState?.anchorX,
		closeNoteDrawer,
		handleOpenReactionPickerFromFooter,
		longContentRef,
		openGalleryRef,
		standaloneRootLineRef,
		isDeleted,
		showContent,
		setShowContent,
		translating,
		translation,
		setTranslation,
		inReplyToCollapsed,
		setInReplyToCollapsed,
		renoteCollapsed,
		setRenoteCollapsed,
		hardMuted,
		muted,
		setMuted,
		myReaction,
		reactions,
		reactionEmojis,
		repliesCount,
		renoteCount,
		reactionCount,
		standaloneRootLine,
		urls,
		parsedMfm,
		isLong,
		collapsed,
		setCollapsed,
		longCollapseAnimating,
		disableReactionsViewer,
		enableTranslateButton,
		canTranslate,
		isEnabledUrlPreview,
		canRenote,
		canPakkiRenote,
		isPakkiThreadMode,
		pakkiRenote,
		reactBtnHandlers,
		navigatePath,
		handleViewerReactionToggled,
		submitReaction,
		handleToggleReact,
		handleReply,
		handleQuote,
		handleTranslate,
		handleShowMenu,
		handleClip,
		handleShowRenoteMenu,
		handleContextMenu,
		handleNoteClickToOpen,
		handleKeyDown,
		onStandaloneFoldLine,
	};
}
