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
import { checkNoteWordMute, testNoteWordMute } from '@/utility/check-word-mute.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import * as sound from '@/utility/sound.js';
import * as os from '@/os.js';
import { reactionPicker } from '@/utility/reaction-picker.js';
import { extractUrlFromMfm } from '@/utility/extract-url-from-mfm.js';
import { getNoteClipMenu, getNoteMenu, getRenoteMenu, getAbuseNoteMenu, getCopyNoteLinkMenu } from '@/utility/get-note-menu.js';
import { mergeLiveNoteCapture, noteEvents, submitNoteReaction, useNoteCapture } from '@/composables/use-note-capture.js';
import { customEmojisMap } from '@/custom-emojis.js';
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
import type { WordMuteResult } from '@/utility/check-word-mute.js';
import type { ExtractInjectedType } from '@/types/misc.js';
import type { MenuItem } from '@/types/menu.js';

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

function hasPollChoicesDiverged(
	liveChoices: readonly NonNullable<Misskey.entities.Note['poll']>['choices'][number][],
	baseChoices: readonly NonNullable<Misskey.entities.Note['poll']>['choices'][number][],
): boolean {
	if (liveChoices.length !== baseChoices.length) return false;
	for (let i = 0; i < liveChoices.length; i++) {
		const live = liveChoices[i];
		const base = baseChoices[i];
		if (!live || !base) return false;
		if (live.votes !== base.votes || live.isVoted !== base.isVoted || live.text !== base.text) {
			return true;
		}
	}
	return false;
}

export type NoteViewState = {
	note: Misskey.entities.Note;
	capture: NoteCapture | null;
	hideByPlugin: boolean;
	dirtyView: boolean;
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
	flushedPollChoices?: NonNullable<Misskey.entities.Note['poll']>['choices'];
};

export { checkNoteWordMute };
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
	if (!rawNote.isHidden && Misskey.note.isPureRenote(rawNote) && rawNote.renote != null) rawNote.renote = shallowReactive(rawNote.renote);
	else rawNote = shallowReactive(rawNote);

	const isRenote = !rawNote.isHidden && Misskey.note.isPureRenote(rawNote);
	const appearNote = getAppearNote(rawNote) ?? rawNote;
	let syncedEditedFromProps = false;
	let syncedPollFromProps = false;
	if (savedState) {
		const nextAppear = getAppearNote(props.note) ?? props.note;
		if (appearNote.renote !== nextAppear.renote) appearNote.renote = nextAppear.renote;
		if (appearNote.reply !== nextAppear.reply) appearNote.reply = nextAppear.reply;
		const fileIdsChanged = !sameStringArray(nextAppear.fileIds, appearNote.fileIds);
		const pollChanged = Boolean(nextAppear.poll) !== Boolean(appearNote.poll)
			|| (nextAppear.poll != null && appearNote.poll != null && (
				nextAppear.poll.multiple !== appearNote.poll.multiple
				|| (nextAppear.poll.expiresAt ?? null) !== (appearNote.poll.expiresAt ?? null)
				|| nextAppear.poll.choices.length !== appearNote.poll.choices.length
				|| nextAppear.poll.choices.some((c, idx) => {
					const prev = appearNote.poll!.choices[idx];
					return !prev || prev.text !== c.text || prev.votes !== c.votes || prev.isVoted !== c.isVoted;
				})
			));
		const contentChanged = nextAppear.id === appearNote.id && (
			nextAppear.updatedAt !== appearNote.updatedAt
			|| nextAppear.visibility !== appearNote.visibility
			|| nextAppear.text !== appearNote.text
			|| nextAppear.cw !== appearNote.cw
			|| fileIdsChanged
			|| pollChanged
		);
		const isNewerOrEqual = nextAppear.updatedAt != null && (
			appearNote.updatedAt == null || nextAppear.updatedAt >= appearNote.updatedAt
		);
		if (contentChanged && (isNewerOrEqual || (appearNote.updatedAt == null && nextAppear.updatedAt == null))) {
			appearNote.visibility = nextAppear.visibility;
			appearNote.text = nextAppear.text;
			appearNote.cw = nextAppear.cw;
			appearNote.updatedAt = nextAppear.updatedAt;
			appearNote.files = nextAppear.files;
			appearNote.fileIds = nextAppear.fileIds;
			appearNote.emojis = nextAppear.emojis;
			appearNote.mentions = nextAppear.mentions;
			appearNote.tags = nextAppear.tags;
			if (nextAppear.poll !== undefined) {
				appearNote.poll = nextAppear.poll;
				syncedPollFromProps = true;
			}
			syncedEditedFromProps = true;
		}
	}

	const hadSavedLiveCapture = savedState?.capture != null;
	if (!hadSavedLiveCapture && !props.mock) {
		const liveMerged = mergeLiveNoteCapture(appearNote);
		if (liveMerged !== appearNote) {
			if (liveMerged.renote !== appearNote.renote) appearNote.renote = liveMerged.renote;
			if (liveMerged.reply !== appearNote.reply) appearNote.reply = liveMerged.reply;
			appearNote.reactions = { ...liveMerged.reactions };
			appearNote.reactionCount = liveMerged.reactionCount;
			appearNote.reactionEmojis = { ...liveMerged.reactionEmojis };
			appearNote.myReaction = liveMerged.myReaction;
			appearNote.repliesCount = liveMerged.repliesCount;
			appearNote.renoteCount = liveMerged.renoteCount;
			if (liveMerged.updatedAt !== appearNote.updatedAt || liveMerged.text !== appearNote.text || liveMerged.cw !== appearNote.cw || liveMerged.visibility !== appearNote.visibility) {
				appearNote.visibility = liveMerged.visibility;
				appearNote.text = liveMerged.text;
				appearNote.cw = liveMerged.cw;
				appearNote.updatedAt = liveMerged.updatedAt;
				appearNote.files = liveMerged.files;
				appearNote.fileIds = liveMerged.fileIds;
				appearNote.emojis = liveMerged.emojis;
				appearNote.tags = liveMerged.tags;
				syncedEditedFromProps = true;
			}
			if (liveMerged.poll !== appearNote.poll) {
				appearNote.poll = liveMerged.poll;
				syncedPollFromProps = true;
			}
		}
	}
	const createCapture = () => useNoteCapture({
		note: appearNote,
		parentNote: rawNote,
		mock: props.mock,
		onChildrenChanged: options.onChildrenChanged,
		forceCapture: options.forceNoteCapture,
		retain: viewStateCache != null,
	});
	const capture = viewStateCache
		? viewStateCache.acquireCapture(rawNote.id, createCapture, appearNote.id)
		: createCapture();
	const { $note: $appearNote, subscribe: subscribeManuallyToNoteCapture } = capture;
	if (syncedPollFromProps && appearNote.poll) {
		$appearNote.pollChoices = appearNote.poll.choices.map(choice => ({ ...choice }));
	} else if (!hadSavedLiveCapture && savedState?.flushedPollChoices != null && appearNote.poll != null && savedState.flushedPollChoices.length === appearNote.poll.choices.length) {
		$appearNote.pollChoices = savedState.flushedPollChoices.map(choice => ({ ...choice }));
	}

	let dirtyView = savedState?.dirtyView ?? false;
	let autoResettingCw = false;
	let syncingContentGuards = false;
	const showContent = ref(savedState?.showContent ?? false);
	watch(showContent, () => {
		if (!autoResettingCw) dirtyView = true;
	}, { flush: 'sync' });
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
	const computeHardMute = () => (props.withHardMute && $i ? testNoteWordMute(appearNote, $i, $i.hardMutedWords) : false);
	const muted = ref(savedState && !syncedEditedFromProps && savedState.sensitiveMute === sensitiveMute.value ? savedState.muted : computeSoftMute());
	watch(muted, () => {
		if (!syncingContentGuards) dirtyView = true;
	}, { flush: 'sync' });
	if (inTimeline) {
		watch(sensitiveMute, () => {
			syncingContentGuards = true;
			muted.value = computeSoftMute();
			syncingContentGuards = false;
		}, { flush: 'sync' });
	}
	const hardMuted = ref(computeHardMute());
	const inReplyToCollapsed = ref(savedState?.inReplyToCollapsed ?? prefer.s.collapseNotesRepliedTo);
	const reapplyContentGuards = () => {
		syncingContentGuards = true;
		muted.value = computeSoftMute();
		syncingContentGuards = false;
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
	const showTicker = computed(() => Boolean((prefer.s.instanceTicker === 'always') || (prefer.s.instanceTicker === 'remote' && appearNote.user.instance)));
	const canRenote = computed(() => ['public', 'home'].includes(appearNote.visibility) || (appearNote.visibility === 'followers' && appearNote.userId === $i?.id));
	const canTranslate = computed(() => $i != null && $i.policies.canUseTranslator && instance.translatorAvailable);
	const renoteCollapsed = ref(
		savedState?.renoteCollapsed ?? (prefer.s.collapseEverything || (prefer.s.alwaysCollapseRenotes && isRenote) || (prefer.s.collapseRenotes && isRenote && (
			($i && ($i.id === rawNote.userId || $i.id === appearNote.userId)) ||
			($appearNote.myReaction != null)
		))),
	);
	watch([collapsed, renoteCollapsed, inReplyToCollapsed], () => {
		dirtyView = true;
	}, { flush: 'sync' });

	watch(() => props.note, (nextNote) => {
		if (nextNote.id !== rawNote.id) return;
		const nextAppear = getAppearNote(nextNote) ?? nextNote;
		if (nextAppear.id !== appearNote.id) return;
		if (!options.forceNoteCapture) {
			if (appearNote.renote !== nextAppear.renote) appearNote.renote = nextAppear.renote;
			if (appearNote.reply !== nextAppear.reply) appearNote.reply = nextAppear.reply;
		}
		const isOlderThanCurrent = appearNote.updatedAt != null
			&& (nextAppear.updatedAt == null || nextAppear.updatedAt < appearNote.updatedAt);
		if (!isOlderThanCurrent) {
			appearNote.visibility = nextAppear.visibility;
			appearNote.text = nextAppear.text;
			appearNote.cw = nextAppear.cw;
			appearNote.updatedAt = nextAppear.updatedAt;
			appearNote.files = nextAppear.files;
			appearNote.fileIds = nextAppear.fileIds;
			appearNote.emojis = nextAppear.emojis;
			appearNote.mentions = nextAppear.mentions;
			appearNote.tags = nextAppear.tags;
			if (!options.forceNoteCapture && nextAppear.poll !== undefined) {
				appearNote.poll = nextAppear.poll;
				if (nextAppear.poll) {
					$appearNote.pollChoices = nextAppear.poll.choices.map(choice => ({ ...choice }));
				}
			}
		}
		// The detail page replaces its timeline preview with the full notes/show response.
		if (options.forceNoteCapture) {
			appearNote.poll = nextAppear.poll;
			appearNote.renote = nextAppear.renote;
			appearNote.renoteId = nextAppear.renoteId;
			appearNote.reply = nextAppear.reply;
			appearNote.replyId = nextAppear.replyId;
			appearNote.user = nextAppear.user;
			appearNote.channel = nextAppear.channel;
			appearNote.channelId = nextAppear.channelId;
			appearNote.isHidden = nextAppear.isHidden;
			appearNote.visibility = nextAppear.visibility;
			appearNote.visibleUserIds = nextAppear.visibleUserIds;
			appearNote.localOnly = nextAppear.localOnly;
			appearNote.reactionAcceptance = nextAppear.reactionAcceptance;
			appearNote.clippedCount = nextAppear.clippedCount;
			appearNote.uri = nextAppear.uri;
			appearNote.url = nextAppear.url;
			capture.refresh(nextAppear);
			reapplyContentGuards();
		}
	});

	watch(
		() => [appearNote.text, appearNote.cw, appearNote.updatedAt, appearNote.fileIds?.join('\0') ?? '', appearNote.files?.some(f => f.isSensitive) ?? false] as const,
		([, nextCw], [, prevCw]) => {
			if (nextCw != null && nextCw !== prevCw) {
				autoResettingCw = true;
				showContent.value = false;
				autoResettingCw = false;
			}
			translation.value = null;
			translationVersion.value = null;
			reapplyContentGuards();
		},
	);

	if (viewStateCache) {
		const buildState = () => {
			const pollDiverged = appearNote.poll != null
				&& $appearNote.pollChoices.length === appearNote.poll.choices.length
				&& hasPollChoicesDiverged($appearNote.pollChoices, appearNote.poll.choices);
			const flushedPollChoices = pollDiverged
				? $appearNote.pollChoices.map(choice => ({ ...choice }))
				: savedState?.flushedPollChoices;
			if (flushedPollChoices != null) {
				dirtyView = true;
			}
			return {
				note: rawNote,
				capture,
				hideByPlugin: hideByPlugin.value,
				dirtyView,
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
				flushedPollChoices,
			};
		};
		viewStateCache.set(rawNote.id, buildState());
		onBeforeUnmount(() => {
			viewStateCache.releaseCapture(rawNote.id, buildState());
		});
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

		if ((appearNote.reactionAcceptance === 'likeOnly' || options.forceNoteCapture) && els.reactButton != null) {
			useTooltip(els.reactButton, async (showing) => {
				if (appearNote.reactionAcceptance !== 'likeOnly') return;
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

	function resolveReactionEmojiMeta(reaction: string): { name: string; url: string } | undefined {
		const trimmed = reaction.startsWith(':') && reaction.endsWith(':') ? reaction.slice(1, -1) : null;
		if (!trimmed) return undefined;
		const normalized = trimmed.endsWith('@.') ? trimmed : (trimmed.includes('@') ? trimmed : `${trimmed}@.`);
		const bare = normalized.endsWith('@.') ? normalized.slice(0, -2) : normalized;
		const url = $appearNote.reactionEmojis[normalized]
			?? $appearNote.reactionEmojis[bare]
			?? appearNote.emojis?.[normalized]
			?? appearNote.emojis?.[bare]
			?? customEmojisMap.get(bare)?.url;
		return url ? { name: bare, url } : undefined;
	}

	function submitCreateReaction(reaction: string): void {
		void submitNoteReaction(appearNote.id, $appearNote.myReaction, reaction, resolveReactionEmojiMeta(reaction));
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
		if (props.mock) return;
		const isLoggedIn = await pleaseLogin({ openOnRemote: pleaseLoginContext });
		if (!isLoggedIn) return;
		showMovedDialog();
		sound.playMisskeySfx('reaction');
		submitCreateReaction(reaction);
	}

	function undoReact(): void {
		if (props.mock) return;
		void submitNoteReaction(appearNote.id, $appearNote.myReaction, null);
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
