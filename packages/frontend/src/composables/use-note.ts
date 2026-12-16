/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref, computed, shallowReactive, inject, provide, onBeforeUnmount, watch } from 'vue';
import type { Ref } from 'vue';
import * as Misskey from 'misskey-js';
import { isLink } from '@@/js/is-link.js';
import { shouldCollapsed } from '@@/js/collapsed.js';
import { host } from '@@/js/config.js';
import { parseMfmCached } from '@@/js/mfm-renderer.js';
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
import { prefer } from '@/preferences.js';
import { getPluginHandlers } from '@/plugin.js';
import { $i } from '@/i.js';
import { instance } from '@/instance.js';
import { miLocalStorage } from '@/local-storage.js';
import { i18n } from '@/i18n.js';
import { globalEvents } from '@/events.js';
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

function sameStringArray(a: readonly string[] | null | undefined, b: readonly string[] | null | undefined): boolean {
	const lenA = a?.length ?? 0;
	const lenB = b?.length ?? 0;
	if (lenA !== lenB) return false;
	for (let i = 0; i < lenA; i++) {
		if (a![i] !== b![i]) return false;
	}
	return true;
}

function shallowCopyNote(target: Misskey.entities.Note): Misskey.entities.Note {
	const copy: Misskey.entities.Note = { ...target };
	if (copy.renote != null) {
		copy.renote = { ...copy.renote };
	}
	return copy;
}

export interface UseNoteProps {
	note: Misskey.entities.Note;
	pinned?: boolean;
	mock?: boolean;
	withHardMute?: boolean;
}

export interface UseNoteElements {
	rootEl?: Ref<HTMLElement | null>;
	menuButton?: Ref<HTMLElement | null>;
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
	sensitiveMute: ReturnType<typeof checkBuiltinSoftMute>;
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
	const noteViewInterruptors = getPluginHandlers('note_view_interruptor');
	let rawNote = savedState?.note ?? (noteViewInterruptors.length === 0 ? shallowCopyNote(props.note) : deepClone(props.note));
	const hideByPlugin = ref(savedState?.hideByPlugin ?? false);
	const applyNoteViewInterruptors = (target: Misskey.entities.Note, cloneBeforeApply = true): Misskey.entities.Note | null => {
		const handlers = getPluginHandlers('note_view_interruptor');
		if (handlers.length === 0) return target;
		let result: Misskey.entities.Note | null = cloneBeforeApply ? deepClone(target) : target;
		for (const interruptor of handlers) {
			try {
				result = interruptor.handler(result!) as Misskey.entities.Note | null;
				if (result == null) break;
			} catch (err) {
				console.error(err);
			}
		}
		return result;
	};
	if (!savedState && noteViewInterruptors.length > 0) {
		const result = applyNoteViewInterruptors(rawNote, false);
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
		const fileIdsChanged = !sameStringArray(nextAppear.fileIds, appearNote.fileIds);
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
	const getTranslationVersion = () => `${appearNote.updatedAt ?? ''}\0${appearNote.text ?? ''}\0${appearNote.cw ?? ''}`;
	if (translation.value != null && translationVersion.value !== getTranslationVersion()) {
		translation.value = null;
		translationVersion.value = null;
	}
	const pollResults = savedState?.pollResults ?? new Map<string, Ref<boolean>>();
	provide(DI.notePollResults, pollResults);
	const mediaHidden = savedState?.mediaHidden ?? new Map<string, boolean>();
	provide(DI.noteMediaHidden, mediaHidden);

	const sensitiveMute = computed(() => checkBuiltinSoftMute(appearNote, inTimeline && !tl_withSensitive.value));
	const computeSoftMute = () => ($i ? checkNoteWordMute(appearNote, $i, $i.mutedWords) || sensitiveMute.value : false);
	const computeHardMute = () => (props.withHardMute && $i ? checkNoteWordMute(appearNote, $i, $i.hardMutedWords) : false);
	const muted = ref(savedState && !syncedEditedFromProps && savedState.sensitiveMute === sensitiveMute.value ? savedState.muted : computeSoftMute());
	if (inTimeline) {
		watch(sensitiveMute, () => {
			muted.value = computeSoftMute();
		}, { flush: 'sync' });
	}
	const hardMuted = ref(computeHardMute());
	const inReplyToCollapsed = ref(savedState?.inReplyToCollapsed ?? prefer.s.collapseNotesRepliedTo);
	const reapplyContentGuards = () => {
		muted.value = computeSoftMute();
		hardMuted.value = computeHardMute();
		const interruptors = getPluginHandlers('note_view_interruptor');
		if (interruptors.length > 0) {
			const result = applyNoteViewInterruptors(rawNote, true);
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

	const isMyRenote = $i != null && ($i.id === rawNote.userId);
	const parsed = computed(() => appearNote.text ? parseMfmCached(appearNote.text) : null);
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

	watch(() => [appearNote.text, appearNote.cw, appearNote.updatedAt, appearNote.fileIds?.join('\0') ?? '', appearNote.files?.some(f => f.isSensitive) ?? false], () => {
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
			sensitiveMute: sensitiveMute.value,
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

	const markDeleted = () => {
		isDeleted.value = true;
	};
	noteEvents.on(`deleted:${rawNote.id}`, markDeleted);
	if (appearNote.id !== rawNote.id) {
		noteEvents.on(`deleted:${appearNote.id}`, markDeleted);
	}
	onBeforeUnmount(() => {
		noteEvents.off(`deleted:${rawNote.id}`, markDeleted);
		if (appearNote.id !== rawNote.id) {
			noteEvents.off(`deleted:${appearNote.id}`, markDeleted);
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

	async function reply() {
		if (props.mock) return;
		const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext });
		if (!isLoggedIn) return;
		os.post({
			reply: appearNote,
			channel: appearNote.channel,
		}).then(() => {
			focus();
		});
	}

	let reactionPending = false;

	function resolveReactionEmojiMeta(reaction: string): { name: string; url: string } | undefined {
		const trimmed = reaction.startsWith(':') && reaction.endsWith(':') ? reaction.slice(1, -1) : null;
		if (!trimmed) return undefined;
		const normalized = trimmed.endsWith('@.') ? trimmed : (trimmed.includes('@') ? trimmed : `${trimmed}@.`);
		const bare = normalized.endsWith('@.') ? normalized.slice(0, -2) : normalized;
		const url = $appearNote.reactionEmojis[normalized]
			?? $appearNote.reactionEmojis[bare]
			?? appearNote.emojis?.[normalized]
			?? appearNote.emojis?.[bare];
		return url ? { name: normalized, url } : undefined;
	}

	function submitCreateReaction(reaction: string): void {
		if (reactionPending || !$i) return;
		const userId = $i.id;
		const previousReaction = $appearNote.myReaction;
		const previousEmoji = previousReaction ? resolveReactionEmojiMeta(previousReaction) : undefined;
		const nextEmoji = resolveReactionEmojiMeta(reaction);
		reactionPending = true;
		if (previousReaction) {
			noteEvents.emit(`unreacted:${appearNote.id}`, { userId, reaction: previousReaction });
		}
		noteEvents.emit(`reacted:${appearNote.id}`, { userId, reaction, emoji: nextEmoji });
		misskeyApi('notes/reactions/create', {
			noteId: appearNote.id,
			reaction,
		}).catch(() => {
			noteEvents.emit(`unreacted:${appearNote.id}`, { userId, reaction });
			if (previousReaction) {
				noteEvents.emit(`reacted:${appearNote.id}`, { userId, reaction: previousReaction, emoji: previousEmoji });
			}
		}).finally(() => {
			reactionPending = false;
		});
	}

	async function react(arg?: ((reaction: string) => void) | string): Promise<void> {
		if (reactionPending) return;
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
			submitCreateReaction(emoji);
			const rippleTarget = els.likeButton ?? els.reactButton;
			if (rippleTarget != null && rippleTarget.value != null && prefer.s.animation) {
				const rect = rippleTarget.value.getBoundingClientRect();
				const { dispose } = os.popup(MkRippleEffect, {
					x: rect.left + (rippleTarget.value.offsetWidth / 2),
					y: rect.top + (rippleTarget.value.offsetHeight / 2),
				}, {
					end: () => dispose(),
				});
			}
			return;
		}

		if (appearNote.reactionAcceptance === 'likeOnly' || prefer.s.disableReactionsViewer) {
			sound.playMisskeySfx('reaction');
			if (props.mock) return;
			submitCreateReaction('❤️');
			if (els.reactButton != null && els.reactButton.value != null && prefer.s.animation) {
				const rect = els.reactButton.value.getBoundingClientRect();
				const { dispose } = os.popup(MkRippleEffect, {
					x: rect.left + (els.reactButton.value.offsetWidth / 2),
					y: rect.top + (els.reactButton.value.offsetHeight / 2),
				}, {
					end: () => dispose(),
				});
			}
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
				submitCreateReaction(reaction);
				if (appearNote.text && appearNote.text.length > 100 && (Date.now() - new Date(appearNote.createdAt).getTime() < 1000 * 3)) {
					claimAchievement('reactWithoutRead');
				}
			}, () => { focus(); });
		}
	}

	async function reactViaMfmEmoji(reaction: string) {
		if (props.mock || reactionPending) return;
		const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext });
		if (!isLoggedIn) return;
		showMovedDialog();
		sound.playMisskeySfx('reaction');
		submitCreateReaction(reaction);
	}

	function undoReact(): void {
		const oldReaction = $appearNote.myReaction;
		if (!oldReaction || reactionPending || !$i) return;
		if (props.mock) return;
		const userId = $i.id;
		const oldEmoji = resolveReactionEmojiMeta(oldReaction);
		reactionPending = true;
		noteEvents.emit(`unreacted:${appearNote.id}`, { userId, reaction: oldReaction });
		misskeyApi('notes/reactions/delete', { noteId: appearNote.id }).catch(() => {
			noteEvents.emit(`reacted:${appearNote.id}`, { userId, reaction: oldReaction, emoji: oldEmoji });
		}).finally(() => {
			reactionPending = false;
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

	function onContextmenu(ev: PointerEvent): void {
		if (props.mock) return;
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
		if (props.mock || els.menuButton == null) return;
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
				misskeyApi('notes/delete', { noteId: rawNote.id }).then(() => { globalEvents.emit('noteDeleted', rawNote.id); });
			},
		});

		const menuItems: MenuItem[] = [{
			type: 'link',
			text: i18n.ts.renoteDetails,
			icon: 'ti ti-info-circle',
			to: notePage(rawNote),
		}];

		if (props.note.channelId != null && (inChannel == null || props.note.channelId !== inChannel.value)) {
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

	function focus() { els.rootEl?.value?.focus(); }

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
		reply,
		react,
		reactViaMfmEmoji,
		toggleReact,
		onContextmenu,
		showMenu,
		clip,
		showRenoteMenu,
		translate,
		focus,
		blur,
	};
}
