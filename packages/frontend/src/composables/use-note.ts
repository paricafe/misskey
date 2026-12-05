/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref, computed, shallowReactive, inject, provide, onBeforeUnmount, watch, markRaw } from 'vue';
import type { Component, Ref } from 'vue';
import * as mfm from 'mfm-js';
import * as Misskey from 'misskey-js';
import { getEmojiNameFromReaction, isLocalCustomEmojiReaction } from '@@/js/emoji-name.js';
import { isLink } from '@@/js/is-link.js';
import { customEmojisMap } from '@/custom-emojis.js';
import { shouldCollapsed } from '@@/js/collapsed.js';
import { host, ui } from '@@/js/config.js';
import { getPakkiMyRenoteId, setPakkiMyRenoteId, setPakkiMyRenoted, smallerRenoteVisibility } from '@/composables/use-pakki-renote.js';
import { isPakkiUiMode } from '@/ui/ui-modes.js';
import { pleaseLogin } from '@/utility/please-login.js';
import type { OpenOnRemoteOptions } from '@/utility/please-login.js';
import { checkWordMute } from '@/utility/check-word-mute.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import * as sound from '@/utility/sound.js';
import * as os from '@/os.js';
import { reactionPicker } from '@/utility/reaction-picker.js';
import { extractUrlFromMfm } from '@/utility/extract-url-from-mfm.js';
import { getNoteClipMenu, getNoteMenu, getRenoteMenu, getAbuseNoteMenu, getCopyNoteLinkMenu } from '@/utility/get-note-menu.js';
import { noteEvents, useNoteCapture } from '@/composables/use-note-capture.js';
import { deepClone } from '@/utility/clone.js';
import { useTooltip } from '@/composables/use-tooltip.js';
import { claimAchievement } from '@/utility/achievements.js';
import { showMovedDialog } from '@/utility/show-moved-dialog.js';
import { getAppearNote } from '@/utility/get-appear-note.js';
import MkPakkiNoteActionDrawer from '@/components/MkPakkiNoteActionDrawer.vue';
import { canTriggerPakkiNoteContextMenu } from '@pakki/note/pakki-note-drawer-utils.js';

export type PakkiFloatingCardSpec = {
	component: Component;
	props: Record<string, unknown>;
};
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import { getPluginHandlers } from '@/plugin.js';
import { $i } from '@/i.js';
import { instance } from '@/instance.js';
import { miLocalStorage } from '@/local-storage.js';
import { i18n } from '@/i18n.js';
import { globalEvents, useGlobalEvent } from '@/events.js';
import MkUsersTooltip from '@/components/MkUsersTooltip.vue';
import MkReactionsViewerDetails from '@/components/MkReactionsViewer.details.vue';
import MkRippleEffect from '@/components/MkRippleEffect.vue';
import { notePage } from '@@/js/note.js';
import { DI } from '@/di.js';
import type { DI as DIType } from '@/di.js';
import type { NoteCapture } from '@/composables/use-note-capture.js';
import type { ExtractInjectedType } from '@/types/misc.js';
import type { MenuItem } from '@/types/menu.js';
import type { WordMuteResult } from '@/utility/check-word-mute.js';

export interface UseNoteProps {
	note: Misskey.entities.Note;
	pinned?: boolean;
	mock?: boolean;
	withHardMute?: boolean;
}

export interface UseNoteElements {
	rootEl?: Ref<HTMLElement | null>;
	pakkiDrawerOriginEl?: Ref<HTMLElement | null>;
	menuButton?: Ref<HTMLElement | null>;
	reactionPickerButton?: Ref<HTMLElement | null>;
	renoteButton?: Ref<HTMLElement | null>;
	renoteTime?: Ref<HTMLElement | null>;
	reactButton?: Ref<HTMLElement | null>;
	clipButton?: Ref<HTMLElement | null>;
	likeButton?: Ref<HTMLElement | null>;
}

export interface UseNoteOptions {
	inTimeline?: boolean;
	tl_withSensitive?: Ref<boolean>;
	inChannel?: ExtractInjectedType<typeof DIType['inChannel']>;
	currentClip?: Ref<Misskey.entities.Clip | null> | null;
	currentAntenna?: Ref<Misskey.entities.Antenna | null> | null;
	onChildrenChanged?: (event: { action: 'added' | 'removed'; childId: Misskey.entities.Note['id'] }) => void;
	forceNoteCapture?: boolean;
	isFloatingDrawerCard?: boolean;
	onCloseFloatingDrawer?: () => void;
	buildPakkiFloatingCard?: (closeDrawer: () => void) => PakkiFloatingCardSpec | null;
}

export type NoteViewState = {
	note: Misskey.entities.Note;
	capture: NoteCapture;
	hideByPlugin: boolean;
	showContent: boolean;
	collapsed: boolean;
	renoteCollapsed: boolean;
	inReplyToCollapsed: boolean;
	muted: WordMuteResult | 'sensitiveMute' | false;
	translation: Ref<Misskey.entities.NotesTranslateResponse | null>;
	translationVersion: Ref<string | null>;
	translating: Ref<boolean>;
	pollResults: Map<string, Ref<boolean>>;
	mediaHidden: Map<string, boolean>;
};

export function checkNoteWordMute(
	noteToCheck: Misskey.entities.Note,
	user: typeof $i,
	mutedWords: Array<string | string[]> | null,
): WordMuteResult {
	if (mutedWords != null) {
		const result = checkWordMute(noteToCheck, user, mutedWords);
		if (Array.isArray(result)) return result;

		const replyResult = noteToCheck.reply && checkWordMute(noteToCheck.reply, user, mutedWords);
		if (Array.isArray(replyResult)) return replyResult;

		const renoteResult = noteToCheck.renote && checkWordMute(noteToCheck.renote, user, mutedWords);
		if (Array.isArray(renoteResult)) return renoteResult;
	}

	return false;
}

export function checkBuiltinSoftMute(
	noteToCheck: Misskey.entities.Note,
	checkForSensitiveMedia: boolean,
): 'sensitiveMute' | false {
	if (checkForSensitiveMedia && noteToCheck.files?.some((v) => v.isSensitive)) {
		return 'sensitiveMute' as never;
	}

	return false;
}

export function useNote(
	props: UseNoteProps,
	els: UseNoteElements = {},
	options: UseNoteOptions = {},
) {
	const inTimeline = options.inTimeline ?? false;
	const tl_withSensitive = options.tl_withSensitive ?? ref(true);
	const inChannel = options.inChannel ?? null;
	const currentClip = options.currentClip ?? null;
	const currentAntenna = options.currentAntenna ?? null;

	const providedCache = inject(DI.noteViewStateCache, null);
	const viewStateCache = options.onChildrenChanged ? null : providedCache;
	const savedState = viewStateCache?.get(props.note.id);
	let rawNote = savedState?.note ?? deepClone(props.note);
	const hideByPlugin = ref(savedState?.hideByPlugin ?? false);
	const applyNoteViewInterruptors = (target: Misskey.entities.Note): Misskey.entities.Note | null => {
		const noteViewInterruptors = getPluginHandlers('note_view_interruptor');
		if (noteViewInterruptors.length === 0) return target;
		let result: Misskey.entities.Note | null = deepClone(target);
		for (const interruptor of noteViewInterruptors) {
			try {
				result = interruptor.handler(result!) as Misskey.entities.Note | null;
				if (result == null) break;
			} catch (err) {
				console.error(err);
			}
		}
		return result;
	};
	if (!savedState) {
		const result = applyNoteViewInterruptors(rawNote);
		if (result == null) {
			hideByPlugin.value = true;
		} else {
			rawNote = result;
		}
	}
	if (Misskey.note.isPureRenote(rawNote) && rawNote.renote != null) rawNote.renote = shallowReactive(rawNote.renote);
	else rawNote = shallowReactive(rawNote);

	const isRenote = Misskey.note.isPureRenote(rawNote);
	const appearNote = getAppearNote(rawNote) ?? rawNote;
	let syncedEditedFromProps = false;
	if (savedState) {
		const nextAppear = getAppearNote(props.note) ?? props.note;
		const fileIdsChanged = JSON.stringify(nextAppear.fileIds ?? []) !== JSON.stringify(appearNote.fileIds ?? []);
		const contentChanged = nextAppear.id === appearNote.id && (
			nextAppear.updatedAt !== appearNote.updatedAt
			|| nextAppear.text !== appearNote.text
			|| nextAppear.cw !== appearNote.cw
			|| fileIdsChanged
		);
		const isNewerOrEqual = nextAppear.updatedAt != null && (
			appearNote.updatedAt == null || nextAppear.updatedAt >= appearNote.updatedAt
		);
		if (contentChanged && (isNewerOrEqual || (appearNote.updatedAt == null && nextAppear.updatedAt == null))) {
			appearNote.text = nextAppear.text;
			appearNote.cw = nextAppear.cw;
			appearNote.updatedAt = nextAppear.updatedAt;
			appearNote.files = nextAppear.files;
			appearNote.fileIds = nextAppear.fileIds;
			appearNote.emojis = nextAppear.emojis;
			appearNote.mentions = nextAppear.mentions;
			appearNote.tags = nextAppear.tags;
			syncedEditedFromProps = true;
		}
	}

	const capture = savedState?.capture ?? useNoteCapture({
		note: appearNote,
		parentNote: rawNote,
		mock: props.mock,
		onChildrenChanged: options.onChildrenChanged,
		forceCapture: options.forceNoteCapture,
		retain: viewStateCache != null,
	});
	const { $note: $appearNote, subscribe: subscribeManuallyToNoteCapture } = capture;

	const showContent = ref(savedState?.showContent ?? false);
	const isDeleted = ref(false);
	const translating = savedState?.translating ?? ref(false);
	const translation = savedState?.translation ?? ref<Misskey.entities.NotesTranslateResponse | null>(null);
	const translationVersion = savedState?.translationVersion ?? ref<string | null>(null);
	const getTranslationVersion = () => JSON.stringify([appearNote.updatedAt ?? null, appearNote.text ?? null, appearNote.cw ?? null]);
	if (translation.value != null && translationVersion.value !== getTranslationVersion()) {
		translation.value = null;
		translationVersion.value = null;
	}
	const pollResults = savedState?.pollResults ?? new Map<string, Ref<boolean>>();
	provide(DI.notePollResults, pollResults);
	const mediaHidden = savedState?.mediaHidden ?? new Map<string, boolean>();
	provide(DI.noteMediaHidden, mediaHidden);

	const computeSoftMute = () => ($i ? checkNoteWordMute(appearNote, $i, $i.mutedWords) || checkBuiltinSoftMute(appearNote, inTimeline && !tl_withSensitive.value) : false);
	const computeHardMute = () => (props.withHardMute && $i ? checkNoteWordMute(appearNote, $i, $i.hardMutedWords) : false);
	const muted = ref(savedState && !syncedEditedFromProps ? savedState.muted : computeSoftMute());
	const hardMuted = ref(computeHardMute());
	const inReplyToCollapsed = ref(savedState?.inReplyToCollapsed ?? prefer.s.collapseNotesRepliedTo);
	const reapplyContentGuards = () => {
		muted.value = computeSoftMute();
		hardMuted.value = computeHardMute();
		const interruptors = getPluginHandlers('note_view_interruptor');
		if (interruptors.length > 0) {
			const result = applyNoteViewInterruptors(rawNote);
			if (result == null) {
				hideByPlugin.value = true;
			} else {
				hideByPlugin.value = false;
				const nextAppear = getAppearNote(result) ?? result;
				if (nextAppear.text !== appearNote.text) appearNote.text = nextAppear.text;
				if (nextAppear.cw !== appearNote.cw) appearNote.cw = nextAppear.cw;
			}
		}
	};
	if (syncedEditedFromProps) reapplyContentGuards();

	const isPakkiUi = isPakkiUiMode(ui);
	const isMyRenote = $i != null && ($i.id === rawNote.userId);
	const parsed = computed(() => appearNote.text ? mfm.parse(appearNote.text) : null);
	const urls = computed(() => parsed.value ? extractUrlFromMfm(parsed.value).filter((url) => appearNote.renote?.url !== url && appearNote.renote?.uri !== url) : null);
	const isLong = computed(() => shouldCollapsed(appearNote, urls.value ?? []));
	const collapsed = ref(savedState?.collapsed ?? (appearNote.cw == null && isLong.value));
	const showTicker = (prefer.s.instanceTicker === 'always') || (prefer.s.instanceTicker === 'remote' && appearNote.user.instance);
	const canRenote = ['public', 'home'].includes(appearNote.visibility) || (appearNote.visibility === 'followers' && appearNote.userId === $i?.id);
	const canTranslate = computed(() => $i != null && $i.policies.canUseTranslator && instance.translatorAvailable);
	const renoteCollapsed = ref(
		savedState?.renoteCollapsed ?? (prefer.s.collapseEverything || (prefer.s.alwaysCollapseRenotes && isRenote) || (prefer.s.collapseRenotes && isRenote && (
			($i && ($i.id === rawNote.userId || $i.id === appearNote.userId)) ||
			($appearNote.myReaction != null)
		))),
	);

	watch(() => props.note, (nextNote) => {
		if (nextNote.id !== rawNote.id) return;
		const nextAppear = getAppearNote(nextNote) ?? nextNote;
		if (nextAppear.id !== appearNote.id) return;
		appearNote.text = nextAppear.text;
		appearNote.cw = nextAppear.cw;
		appearNote.updatedAt = nextAppear.updatedAt;
		appearNote.files = nextAppear.files;
		appearNote.fileIds = nextAppear.fileIds;
		appearNote.emojis = nextAppear.emojis;
		appearNote.mentions = nextAppear.mentions;
		appearNote.tags = nextAppear.tags;
	});

	watch(() => [appearNote.text, appearNote.cw, appearNote.updatedAt, JSON.stringify(appearNote.fileIds ?? []), appearNote.files?.some(f => f.isSensitive) ?? false], () => {
		translation.value = null;
		translationVersion.value = null;
		reapplyContentGuards();
	});

	if (viewStateCache) {
		const save = () => viewStateCache.set(rawNote.id, {
			note: rawNote,
			capture,
			hideByPlugin: hideByPlugin.value,
			showContent: showContent.value,
			collapsed: collapsed.value,
			renoteCollapsed: renoteCollapsed.value,
			inReplyToCollapsed: inReplyToCollapsed.value,
			muted: muted.value,
			translation,
			translationVersion,
			translating,
			pollResults,
			mediaHidden,
		});
		save();
		onBeforeUnmount(save);
	}

	const pleaseLoginContext: OpenOnRemoteOptions = {
		type: 'lookup',
		url: `https://${host}/notes/${appearNote.id}`,
	};

	useGlobalEvent('noteDeleted', (noteId) => {
		if (noteId === rawNote.id || noteId === appearNote.id) {
			isDeleted.value = true;
		}
	});

	if (!props.mock) {
		if (els.renoteButton != null) {
			useTooltip(els.renoteButton, async (showing) => {
				const renotes = await misskeyApi('notes/renotes', {
					noteId: appearNote.id,
					limit: 11,
				});
				const users = renotes.map(x => x.user);
				if (users.length < 1 || els.renoteButton!.value == null) return;
				const { dispose } = os.popup(MkUsersTooltip, {
					showing,
					users,
					count: $appearNote.renoteCount,
					anchorElement: els.renoteButton!.value,
				}, {
					closed: () => dispose(),
				});
			});
		}

		if (appearNote.reactionAcceptance === 'likeOnly' && els.reactButton != null) {
			useTooltip(els.reactButton, async (showing) => {
				const reactions = await misskeyApi('notes/reactions', {
					noteId: appearNote.id,
					limit: 10,
				});
				const users = reactions.map(x => x.user);
				if (users.length < 1 || els.reactButton!.value == null) return;
				const { dispose } = os.popup(MkReactionsViewerDetails, {
					showing,
					reaction: '❤️',
					users,
					count: $appearNote.reactionCount,
					anchorElement: els.reactButton!.value,
				}, {
					closed: () => dispose(),
				});
			});
		}
	}

	async function renote() {
		if (props.mock) return;
		const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext });
		if (!isLoggedIn) return;
		showMovedDialog();
		if (els.renoteButton == null) return;
		const { menu } = getRenoteMenu({
			note: rawNote,
			renoteButton: els.renoteButton,
			mock: props.mock,
		});
		os.popupMenu(menu, els.renoteButton.value);
		subscribeManuallyToNoteCapture();
	}

	async function quote(): Promise<void> {
		if (props.mock) return;
		const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext });
		if (!isLoggedIn) return;
		showMovedDialog();
		if (options.isFloatingDrawerCard) {
			options.onCloseFloatingDrawer?.();
		}
		os.post({
			renote: appearNote,
		}).then(() => {
			focus();
		});
	}

	async function checkMyRenoteState(): Promise<boolean> {
		if (props.mock || $i == null) return false;
		try {
			const state = await misskeyApi('notes/state', {
				noteId: appearNote.id,
			});
			return state.myRenoteId != null;
		} catch {
			return false;
		}
	}

	function emitRipple(target: HTMLElement | null | undefined): void {
		if (!target || !prefer.s.animation) return;
		const rect = target.getBoundingClientRect();
		const { dispose } = os.popup(MkRippleEffect, {
			x: rect.left + (target.offsetWidth / 2),
			y: rect.top + (target.offsetHeight / 2),
		}, {
			end: () => dispose(),
		});
	}

	function withRenoteCountFallback(noteId: string, delta: 1 | -1) {
		if (!store.s.realtimeMode) {
			return {
				confirm: () => {
					noteEvents.emit(`renoteCountChanged:${noteId}`, { delta });
				},
				cancel: () => {},
			};
		}
		let receivedFromStream = false;
		const handler = () => {
			receivedFromStream = true;
		};
		noteEvents.once(`renoteCountChanged:${noteId}`, handler);
		let timer: number | undefined;
		return {
			confirm: () => {
				if (receivedFromStream) return;
				timer = window.setTimeout(() => {
					noteEvents.off(`renoteCountChanged:${noteId}`, handler);
					if (!receivedFromStream) {
						noteEvents.emit(`renoteCountChanged:${noteId}`, { delta });
					}
				}, 350);
			},
			cancel: () => {
				noteEvents.off(`renoteCountChanged:${noteId}`, handler);
				if (timer !== undefined) window.clearTimeout(timer);
			},
		};
	}

	async function createDirectRenote(): Promise<boolean> {
		if (props.mock) return false;
		const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext });
		if (!isLoggedIn) return false;
		showMovedDialog();
		subscribeManuallyToNoteCapture();
		emitRipple(els.renoteButton?.value);

		const configuredVisibility = prefer.s.rememberNoteVisibility ? store.s.visibility : prefer.s.defaultNoteVisibility;
		const localOnly = prefer.s.rememberNoteVisibility ? store.s.localOnly : prefer.s.defaultNoteLocalOnly;

		let visibility = smallerRenoteVisibility(appearNote.visibility, configuredVisibility);
		if (appearNote.channel?.isSensitive) {
			visibility = smallerRenoteVisibility(visibility, 'home');
		}

		const countFallback = withRenoteCountFallback(appearNote.id, 1);

		try {
			const res = await misskeyApi('notes/create', {
				localOnly,
				visibility,
				renoteId: appearNote.id,
			});
			setPakkiMyRenoteId(appearNote.id, res.createdNote.id);
			countFallback.confirm();
			os.toast(i18n.ts.renoted);
			globalEvents.emit('notePosted', res.createdNote);
			return true;
		} catch (err) {
			countFallback.cancel();
			os.alert({
				type: 'error',
				text: err instanceof Error ? err.message : i18n.ts.somethingHappened,
			});
			return false;
		}
	}

	async function deleteDirectRenote(): Promise<boolean> {
		if (props.mock) return false;
		const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext });
		if (!isLoggedIn) return false;
		subscribeManuallyToNoteCapture();

		const countFallback = withRenoteCountFallback(appearNote.id, -1);

		try {
			await misskeyApi('notes/unrenote', {
				noteId: appearNote.id,
			});
			countFallback.confirm();
			if ($i) {
				globalEvents.emit('noteUnrenoted', {
					noteId: appearNote.id,
					userId: $i.id,
				});
			}
			const trackedRenoteId = getPakkiMyRenoteId(appearNote.id);
			if (trackedRenoteId) {
				setPakkiMyRenoteId(appearNote.id, null);
				globalEvents.emit('noteDeleted', trackedRenoteId);
			}
			if (isRenote && isMyRenote) {
				globalEvents.emit('noteDeleted', rawNote.id);
			}
			os.toast(i18n.ts.unrenote);
			return true;
		} catch (err) {
			countFallback.cancel();
			os.alert({
				type: 'error',
				text: err instanceof Error ? err.message : i18n.ts.somethingHappened,
			});
			return false;
		}
	}

	async function reply() {
		if (props.mock) return;
		const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext });
		if (!isLoggedIn) return;
		if (options.isFloatingDrawerCard) {
			options.onCloseFloatingDrawer?.();
		}
		os.post({
			reply: appearNote,
			channel: appearNote.channel,
		}).then(() => {
			focus();
		});
	}

	async function react(arg?: ((reaction: string) => void) | string): Promise<void> {
		const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext });
		if (!isLoggedIn) return;
		showMovedDialog();

		if (typeof arg === 'string') {
			const emoji = arg;
			if (prefer.s.confirmOnReact) {
				const confirm = await os.confirm({
					type: 'question',
					text: i18n.tsx.reactAreYouSure({ emoji: emoji.replace('@.', '') }),
				});
				if (confirm.canceled) return;
			}
			sound.playMisskeySfx('reaction');
			if (props.mock) return;
			misskeyApi('notes/reactions/create', {
				noteId: appearNote.id,
				reaction: emoji,
			}).then(() => {
				noteEvents.emit(`reacted:${appearNote.id}`, { userId: $i!.id, reaction: emoji });
			}).catch(() => {});
			emitRipple(els.likeButton?.value ?? els.reactButton?.value);
			return;
		}

		if (appearNote.reactionAcceptance === 'likeOnly' || prefer.s.disableReactionsViewer) {
			sound.playMisskeySfx('reaction');
			if (props.mock) return;
			misskeyApi('notes/reactions/create', {
				noteId: appearNote.id,
				reaction: '❤️',
			}).then(() => {
				noteEvents.emit(`reacted:${appearNote.id}`, { userId: $i!.id, reaction: '❤️' });
			});
			emitRipple(els.reactButton?.value);
		} else {
			blur();
			reactionPicker.show(els.reactButton?.value ?? null, rawNote, async (reaction) => {
				if (prefer.s.confirmOnReact) {
					const confirm = await os.confirm({
						type: 'question',
						text: i18n.tsx.reactAreYouSure({ emoji: reaction.replace('@.', '') }),
					});
					if (confirm.canceled) return;
				}
				sound.playMisskeySfx('reaction');
				if (props.mock) {
					if (typeof arg === 'function') arg(reaction);
					return;
				}
				misskeyApi('notes/reactions/create', {
					noteId: appearNote.id,
					reaction: reaction,
				}).then(() => {
					noteEvents.emit(`reacted:${appearNote.id}`, { userId: $i!.id, reaction: reaction });
				});
				if (appearNote.text && appearNote.text.length > 100 && (Date.now() - new Date(appearNote.createdAt).getTime() < 1000 * 3)) {
					claimAchievement('reactWithoutRead');
				}
			}, () => { focus(); });
		}
	}

	async function reactViaMfmEmoji(reaction: string) {
		if (props.mock) return;
		const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext });
		if (!isLoggedIn) return;
		showMovedDialog();
		sound.playMisskeySfx('reaction');
		misskeyApi('notes/reactions/create', {
			noteId: appearNote.id,
			reaction: reaction,
		}).then(() => {
			noteEvents.emit(`reacted:${appearNote.id}`, {
				userId: $i!.id,
				reaction: reaction,
			});
		});
	}

	async function reactWithPicker(customMockCallback?: (reaction: string) => void, anchorEl?: HTMLElement | null): Promise<void> {
		const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext });
		if (!isLoggedIn) return;
		showMovedDialog();
		if (appearNote.reactionAcceptance === 'likeOnly' || prefer.s.disableReactionsViewer) {
			return react('❤️');
		}
		blur();
		reactionPicker.show(anchorEl ?? els.reactionPickerButton?.value ?? els.reactButton?.value ?? null, rawNote, async (reaction) => {
			if (props.mock) {
				customMockCallback?.(reaction);
				return;
			}
			const normalizeCmp = (val: string) => {
				const base = val.replace(/@\./g, '');
				return base.match('\u200d') ? base : base.replace(/\ufe0f/g, '');
			};
			const oldReaction = $appearNote.myReaction;
			if (oldReaction != null && normalizeCmp(oldReaction) === normalizeCmp(reaction)) {
				return;
			}
			if (prefer.s.confirmOnReact) {
				const confirm = await os.confirm({
					type: 'question',
					text: i18n.tsx.reactAreYouSure({ emoji: reaction.replace('@.', '') }),
				});
				if (confirm.canceled) return;
			}
			sound.playMisskeySfx('reaction');
			const emoji = isLocalCustomEmojiReaction(reaction)
				? customEmojisMap.get(getEmojiNameFromReaction(reaction))
				: undefined;
			if (oldReaction != null) {
				await misskeyApi('notes/reactions/delete', { noteId: appearNote.id });
				noteEvents.emit(`unreacted:${appearNote.id}`, { userId: $i!.id, reaction: oldReaction });
			}
			await misskeyApi('notes/reactions/create', {
				noteId: appearNote.id,
				reaction,
			});
			noteEvents.emit(`reacted:${appearNote.id}`, { userId: $i!.id, reaction, emoji });
			if (appearNote.text && appearNote.text.length > 100 && (Date.now() - new Date(appearNote.createdAt).getTime() < 1000 * 3)) {
				claimAchievement('reactWithoutRead');
			}
		}, () => { focus(); });
	}

	function undoReact(): void {
		const oldReaction = $appearNote.myReaction;
		if (!oldReaction) return;
		if (props.mock) return;
		misskeyApi('notes/reactions/delete', { noteId: appearNote.id }).then(() => {
			noteEvents.emit(`unreacted:${appearNote.id}`, { userId: $i!.id, reaction: oldReaction });
		});
	}

	function toggleReact(customMockCallback?: (reaction: string) => void) {
		if ($appearNote.myReaction == null) {
			react(customMockCallback);
		} else {
			if (props.mock && customMockCallback) {
				customMockCallback($appearNote.myReaction);
			} else {
				undoReact();
			}
		}
	}

	function openPakkiNoteDrawer(originOverrideEl?: HTMLElement | null, anchorX?: number): void {
		if (props.mock) return;
		const originEl = originOverrideEl ?? els.pakkiDrawerOriginEl?.value ?? els.rootEl?.value ?? null;
		const { menu, cleanup } = getNoteMenu({
			note: rawNote,
			translating,
			translation,
			translationVersion,
			getTranslationVersion,
			currentClip: currentClip?.value,
			currentAntenna: currentAntenna?.value ?? undefined,
		});
		if (!originEl) {
			const fallbackAnchor = els.menuButton?.value ?? els.reactionPickerButton?.value ?? els.reactButton?.value ?? null;
			os.popupMenu(menu, fallbackAnchor).then(focus).finally(cleanup);
			return;
		}
		let closeDrawerFn = () => {};
		const floatingCard = options.buildPakkiFloatingCard?.(() => closeDrawerFn()) ?? undefined;
		const { dispose } = os.popup(MkPakkiNoteActionDrawer, {
			originEl: markRaw(originEl),
			items: markRaw(menu),
			anchorX,
			floatingCard: floatingCard ? markRaw(floatingCard) : undefined,
		}, {
			closed: () => {
				dispose();
				cleanup();
				focus();
			},
		});
		closeDrawerFn = dispose;
	}

	function onContextmenu(ev: PointerEvent): void {
		if (props.mock || ev.defaultPrevented || options.isFloatingDrawerCard) return;
		if (isPakkiUiMode(ui)) {
			if (!canTriggerPakkiNoteContextMenu(ev.target)) return;
			ev.preventDefault();
			ev.stopPropagation();
			openPakkiNoteDrawer(undefined, ev.clientX);
			return;
		}
		if (ev.target && isLink(ev.target as HTMLElement)) return;
		if (window.getSelection()?.toString() !== '') return;

		if (prefer.s.useReactionPickerForContextMenu) {
			ev.preventDefault();
			react();
		} else {
			const { menu, cleanup } = getNoteMenu({
				note: rawNote,
				translating,
				translation,
				translationVersion,
				getTranslationVersion,
				currentClip: currentClip?.value,
				currentAntenna: currentAntenna?.value ?? undefined,
			});
			os.contextMenu(menu, ev).then(focus).finally(cleanup);
		}
	}

	function showMenu(): void {
		if (props.mock) return;
		if (isPakkiUiMode(ui)) {
			openPakkiNoteDrawer();
			return;
		}
		if (els.menuButton == null) return;
		const { menu, cleanup } = getNoteMenu({
			note: rawNote,
			translating,
			translation,
			translationVersion,
			getTranslationVersion,
			currentClip: currentClip?.value,
			currentAntenna: currentAntenna?.value ?? undefined,
		});
		os.popupMenu(menu, els.menuButton.value).then(focus).finally(cleanup);
	}

	async function clip(): Promise<void> {
		if (props.mock) return;
		os.popupMenu(await getNoteClipMenu({
			note: rawNote,
			currentClip: currentClip?.value,
		}), els.clipButton?.value).then(focus);
	}

	async function showRenoteMenu() {
		if (props.mock) return;
		const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext });
		if (!isLoggedIn) return;

		const getUnrenote = () => ({
			text: i18n.ts.unrenote,
			icon: 'ti ti-trash',
			danger: true,
			action: () => {
				misskeyApi('notes/delete', { noteId: rawNote.id }).then(() => {
					if (isRenote && isMyRenote) {
						setPakkiMyRenoted(appearNote.id, false);
						setPakkiMyRenoteId(appearNote.id, null);
						if ($i) {
							globalEvents.emit('noteUnrenoted', {
								noteId: appearNote.id,
								userId: $i.id,
							});
						}
					}
					globalEvents.emit('noteDeleted', rawNote.id);
				});
			},
		});

		const menuItems: MenuItem[] = [{
			type: 'link',
			text: i18n.ts.renoteDetails,
			icon: 'ti ti-info-circle',
			to: notePage(rawNote),
		}];

		if (!isPakkiUi && props.note.channelId != null && (inChannel == null || props.note.channelId !== inChannel.value)) {
			menuItems.push({
				type: 'link',
				text: i18n.ts.viewRenotedChannel,
				icon: 'ti ti-device-tv',
				to: `/channels/${props.note.channelId}`,
			});
		}

		menuItems.push(getCopyNoteLinkMenu(rawNote, i18n.ts.copyLinkRenote));
		menuItems.push({ type: 'divider' });

		if (isMyRenote) {
			menuItems.push(getUnrenote());
			os.popupMenu(menuItems, els.renoteTime?.value);
		} else {
			menuItems.push(getAbuseNoteMenu(rawNote, i18n.ts.reportAbuseRenote));
			if ($i?.isModerator || $i?.isAdmin) {
				menuItems.push(getUnrenote());
			}

			os.popupMenu(menuItems, els.renoteTime?.value);
		}
	}

	async function translate(): Promise<void> {
		if (props.mock || !canTranslate.value || translating.value || translation.value != null) return;
		collapsed.value = false;
		translating.value = true;
		const requestVersion = getTranslationVersion();
		try {
			const result = await misskeyApi('notes/translate', {
				noteId: appearNote.id,
				targetLang: miLocalStorage.getItem('lang') ?? navigator.language,
			});
			if (getTranslationVersion() === requestVersion) {
				translation.value = result;
				translationVersion.value = requestVersion;
			}
		} catch {
			os.alert({
				type: 'error',
				text: i18n.ts.somethingHappened,
			});
		} finally {
			translating.value = false;
		}
	}

	function focus() { els.rootEl?.value?.focus({ preventScroll: true }); }

	function blur() { els.rootEl?.value?.blur(); }

	return {
		note: rawNote,
		appearNote,
		$appearNote,
		hideByPlugin,
		isRenote,
		showContent,
		isDeleted,
		translating,
		translation,
		muted,
		hardMuted,
		collapsed,
		renoteCollapsed,
		inReplyToCollapsed,

		isMyRenote,
		parsed,
		urls,
		isLong,
		showTicker,
		canRenote,
		canTranslate,

		renote,
		quote,
		checkMyRenoteState,
		createDirectRenote,
		deleteDirectRenote,
		reply,
		react,
		reactViaMfmEmoji,
		reactWithPicker,
		undoReact,
		toggleReact,
		onContextmenu,
		showMenu,
		openPakkiNoteDrawer,
		clip,
		showRenoteMenu,
		translate,
		focus,
		blur,
	};
}
