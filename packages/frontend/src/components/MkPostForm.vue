<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div
	:class="[$style.root]"
	@dragover.stop="onDragover"
	@dragenter="onDragenter"
	@dragleave="onDragleave"
	@drop.stop="onDrop"
>
	<header :class="$style.header">
		<div :class="$style.headerLeft">
			<button v-if="!fixed" :class="$style.cancel" class="_button" @click="cancel"><i class="ti ti-x"></i></button>
			<button ref="accountMenuEl" v-click-anime v-tooltip="i18n.ts.account" class="_button" :disabled="updateMode" @click="openAccountMenu">
				<img :class="$style.avatar" :src="(postAccount ?? $i).avatarUrl" style="border-radius: 100%;"/>
			</button>
		</div>
		<div :class="$style.headerRight">
			<template v-if="!(targetChannel != null && fixed)">
				<span v-if="targetChannel != null" :class="[$style.headerRightItem, $style.visibility]" style="cursor: default;">
					<span :style="{ color: targetChannel.color }"><i class="ti ti-device-tv"></i></span>
					<span :class="$style.headerRightButtonText">{{ targetChannel.name }}</span>
				</span>
			</template>
			<button ref="visibilityButton" v-tooltip="i18n.ts.visibility" :class="['_button', $style.headerRightItem, $style.visibility]" :disabled="!canChangeVisibility" @click="setVisibility">
				<span v-if="visibility === 'public'"><i class="ti ti-world"></i></span>
				<span v-if="visibility === 'home'"><i class="ti ti-home"></i></span>
				<span v-if="visibility === 'followers'"><i class="ti ti-lock"></i></span>
				<span v-if="visibility === 'specified'"><i class="ti ti-mail"></i></span>
				<span :class="$style.headerRightButtonText">{{ i18n.ts._visibility[visibility] }}</span>
			</button>
			<button v-if="visibility !== 'specified'" v-tooltip="i18n.ts._visibility.disableFederation" class="_button" :class="[$style.headerRightItem, { [$style.danger]: localOnly }]" :disabled="updateMode || (targetChannel != null && !targetChannel.federationEnabled)" @click="toggleLocalOnly">
				<span v-if="!localOnly"><i class="ti ti-rocket"></i></span>
				<span v-else><i class="ti ti-rocket-off"></i></span>
			</button>
			<button ref="otherSettingsButton" v-tooltip="i18n.ts.other" class="_button" :class="$style.headerRightItem" @click="showOtherSettings"><i class="ti ti-dots"></i></button>
			<button ref="submitButtonEl" v-click-anime class="_button" :class="$style.submit" :disabled="!canPost" data-testid="post-form-submit" @click="post">
				<div :class="$style.submitInner">
					<template v-if="posted"></template>
					<template v-else-if="posting"><MkEllipsis/></template>
					<template v-else>{{ submitText }}</template>
					<i style="margin-left: 6px;" :class="submitIcon"></i>
				</div>
			</button>
		</div>
	</header>
	<MkNoteSimple v-if="replyTargetNote" :class="$style.targetNote" :note="replyTargetNote"/>
	<MkNoteSimple v-if="renoteTargetNote" :class="$style.targetNote" :note="renoteTargetNote"/>
	<div v-if="quoteId" :class="$style.withQuote"><i class="ti ti-quote"></i> {{ i18n.ts.quoteAttached }}<button v-if="!updateMode" @click="quoteId = null; renoteTargetNote = null;"><i class="ti ti-x"></i></button></div>
	<div v-if="visibility === 'specified'" :class="$style.toSpecified">
		<span style="margin-right: 8px;">{{ i18n.ts.recipient }}</span>
		<div :class="$style.visibleUsers">
			<span v-for="u in visibleUsers" :key="u.id" :class="$style.visibleUser">
				<MkAcct :user="u"/>
				<button class="_button" style="padding: 4px 8px;" :disabled="updateMode" @click="removeVisibleUser(u.id)"><i class="ti ti-x"></i></button>
			</span>
			<button class="_buttonPrimary" style="padding: 4px; border-radius: 8px;" :disabled="updateMode" @click="addVisibleUser"><i class="ti ti-plus ti-fw"></i></button>
		</div>
	</div>
	<MkInfo v-if="!store.r.tips.value.postForm" :class="$style.showHowToUse" closable @close="closeTip('postForm')">
		<button class="_textButton" @click="showTour">{{ i18n.ts._postForm.showHowToUse }}</button>
	</MkInfo>
	<MkInfo v-if="scheduledAt != null" :class="$style.scheduledAt">
		<I18n :src="i18n.ts.scheduleToPostOnX" tag="span">
			<template #x>
				<MkTime :time="scheduledAt" :mode="'detail'" style="font-weight: bold;"/>
			</template>
		</I18n> - <button class="_textButton" @click="cancelSchedule()">{{ i18n.ts.cancel }}</button>
	</MkInfo>
	<MkInfo v-if="hasNotSpecifiedMentions && !updateMode" warn :class="$style.hasNotSpecifiedMentions">{{ i18n.ts.notSpecifiedMentionWarning }} - <button class="_textButton" @click="addMissingMention()">{{ i18n.ts.add }}</button></MkInfo>
	<div v-show="useCw" :class="$style.cwOuter">
		<textarea ref="cwInputEl" v-model="cw" :class="$style.cw" :placeholder="i18n.ts.annotation" :disabled="posting || posted" @keydown="onKeydown" @keyup="onKeyup" @compositionend="onCompositionEnd"></textarea>
		<div v-if="maxCwTextLength - cwTextLength < 20" :class="['_acrylic', $style.cwTextCount, { [$style.cwTextOver]: cwTextLength > maxCwTextLength }]">{{ maxCwTextLength - cwTextLength }}</div>
	</div>
	<div :class="[$style.textOuter, { [$style.withCw]: useCw }]">
		<div v-if="targetChannel" :class="$style.colorBar" :style="{ background: targetChannel.color }"></div>
		<MkPostFormEmojiEditor
			v-if="renderEmojiInPostForm"
			ref="emojiEditorEl"
			v-model="text"
			:class="[$style.text]"
			:disabled="posting || posted"
			:readonly="textAreaReadOnly"
			:placeholder="placeholder"
			data-testid="post-form-text"
			@keydown="onKeydown"
			@keyup="onKeyup"
			@paste="onPaste"
			@compositionupdate="onCompositionUpdate"
			@compositionend="onCompositionEnd"
		/>
		<textarea
			v-else
			ref="textareaEl"
			v-model="text"
			:class="[$style.text]"
			:disabled="posting || posted"
			:readonly="textAreaReadOnly"
			:placeholder="placeholder"
			data-testid="post-form-text"
			@keydown="onKeydown"
			@keyup="onKeyup"
			@paste="onPaste"
			@compositionupdate="onCompositionUpdate"
			@compositionend="onCompositionEnd"
		></textarea>
		<div v-if="maxTextLength - textLength < 100" :class="['_acrylic', $style.textCount, { [$style.textOver]: textLength > maxTextLength }]">{{ maxTextLength - textLength }}</div>
	</div>
	<input v-show="!updateMode && withHashtags" ref="hashtagsInputEl" v-model="hashtags" :class="$style.hashtags" :placeholder="i18n.ts.hashtags" list="hashtags">
	<XPostFormAttaches v-model="files" :deferPersistence="updateMode" @detach="detachFile" @changeSensitive="updateFileSensitive" @changeName="updateFileName" @changeComment="updateFileComment"/>
	<div v-if="uploader.items.value.length > 0" style="padding: 12px;">
		<MkTip k="postFormUploader">
			{{ i18n.ts._postForm.uploaderTip }}
		</MkTip>
		<MkUploaderItems :items="uploader.items.value" @showMenu="(item, ev) => showPerUploadItemMenu(item, ev)" @showMenuViaContextmenu="(item, ev) => showPerUploadItemMenuViaContextmenu(item, ev)"/>
	</div>
	<MkPollEditor v-if="poll && (!updateMode || initialNote?.poll != null)" v-model="poll" @destroyed="!updateMode && (poll = null)"/>
	<MkNotePreview v-if="showPreview" :class="$style.preview" :text="text" :files="files" :poll="poll ?? undefined" :useCw="useCw" :cw="cw" :user="postAccount ?? $i"/>
	<div v-if="showingOptions" style="padding: 8px 16px;">
	</div>
	<footer ref="footerEl" :class="$style.footer">
		<div :class="$style.footerLeft">
			<button v-tooltip="i18n.ts.attachFile + ' (' + i18n.ts.upload + ')'" class="_button" :class="$style.footerButton" @click="chooseFileFromPc"><i class="ti ti-photo-plus"></i></button>
			<button v-tooltip="i18n.ts.attachFile + ' (' + i18n.ts.fromDrive + ')'" class="_button" :class="$style.footerButton" @click="chooseFileFromDrive"><i class="ti ti-cloud-download"></i></button>
			<button v-tooltip="i18n.ts.poll" class="_button" :class="[$style.footerButton, { [$style.footerButtonActive]: poll }]" :disabled="updateMode" @click="togglePoll"><i class="ti ti-chart-arrows"></i></button>
			<button v-tooltip="i18n.ts.useCw" class="_button" :class="[$style.footerButton, { [$style.footerButtonActive]: useCw }]" @click="useCw = !useCw"><i class="ti ti-eye-off"></i></button>
			<button v-tooltip="i18n.ts.hashtags" class="_button" :class="[$style.footerButton, { [$style.footerButtonActive]: withHashtags }]" :disabled="updateMode" @click="withHashtags = !withHashtags"><i class="ti ti-hash"></i></button>
			<button v-tooltip="i18n.ts.mention" class="_button" :class="$style.footerButton" @click="insertMention"><i class="ti ti-at"></i></button>
			<button v-tooltip="i18n.ts.emoji" :class="['_button', $style.footerButton]" @click="insertEmoji"><i class="ti ti-mood-happy"></i></button>
			<button v-if="showAddMfmFunction" v-tooltip="i18n.ts.addMfmFunction" :class="['_button', $style.footerButton]" @click="insertMfmFunction"><i class="ti ti-palette"></i></button>
			<button v-if="enableMFMCheatsheet" v-tooltip="'MFM Cheatsheet'" class="_button" :class="$style.footerButton" @click="MFMWindow"><i class="ti ti-note"></i></button>
			<button v-if="postFormActions.length > 0" v-tooltip="i18n.ts.plugins" class="_button" :class="$style.footerButton" @click="showActions"><i class="ti ti-plug"></i></button>
		</div>
		<div :class="$style.footerRight">
			<button v-tooltip="i18n.ts.previewNoteText" class="_button" :class="[$style.footerButton, { [$style.previewButtonActive]: showPreview }]" @click="showPreview = !showPreview"><i class="ti ti-eye"></i></button>
			<button v-if="showTextManageButton && enableUndoClearPostForm" v-tooltip="currentHistoryIndex >= 0 ? i18n.ts.undoPostForm : i18n.ts.clearPostForm" class="_button" :class="$style.footerButton" @click="handleTextManageClick"><i :class="textManageButtonIcon"></i></button>
		</div>
	</footer>
	<datalist id="hashtags">
		<option v-for="hashtag in recentHashtags" :key="hashtag" :value="hashtag"></option>
	</datalist>
</div>
</template>

<script lang="ts" setup>
import { watch, nextTick, onMounted, defineAsyncComponent, provide, shallowRef, ref, computed, useTemplateRef, onUnmounted, onBeforeUnmount } from 'vue';
import * as mfm from 'mfm-js';
import * as Misskey from 'misskey-js';
import insertTextAtCursor from 'insert-text-at-cursor';
import { toASCII } from 'punycode.js';
import autosize from 'autosize';
import { host, url } from '@@/js/config.js';
import MkUploaderItems from './MkUploaderItems.vue';
import type { ShallowRef } from 'vue';
import type { PostFormProps } from '@/types/post-form.js';
import type { MenuItem } from '@/types/menu.js';
import type { PollEditorModelValue } from '@/components/MkPollEditor.vue';
import type { UploaderItem } from '@/composables/use-uploader.js';
import MkNotePreview from '@/components/MkNotePreview.vue';
import MkPostFormEmojiEditor from '@/components/MkPostFormEmojiEditor.vue';
import type { PostFormEmojiEditorHandle } from '@/components/MkPostFormEmojiEditor.vue';
import XPostFormAttaches from '@/components/MkPostFormAttaches.vue';
import XTextCounter from '@/components/MkPostForm.TextCounter.vue';
import MkPollEditor from '@/components/MkPollEditor.vue';
import MkNoteSimple from '@/components/MkNoteSimple.vue';
import { erase, unique } from '@/utility/array.js';
import { extractMentions } from '@/utility/extract-mentions.js';
import { formatDateTimeString, formatTimeString } from '@/utility/format-time-string.js';
import { Autocomplete } from '@/utility/autocomplete.js';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { chooseDriveFile } from '@/utility/drive.js';
import { store } from '@/store.js';
import MkInfo from '@/components/MkInfo.vue';
import { i18n } from '@/i18n.js';
import { instance } from '@/instance.js';
import { ensureSignin, notesCount, incNotesCount } from '@/i.js';
import { getAccounts, getAccountMenu } from '@/accounts.js';
import { deepClone } from '@/utility/clone.js';
import MkRippleEffect from '@/components/MkRippleEffect.vue';
import { miLocalStorage } from '@/local-storage.js';
import { claimAchievement } from '@/utility/achievements.js';
import { emojiPicker } from '@/utility/emoji-picker.js';
import { mfmFunctionPicker } from '@/utility/mfm-function-picker.js';
import { prefer } from '@/preferences.js';
import { getPluginHandlers, waitPluginsReady } from '@/plugin.js';
import { DI } from '@/di.js';
import { globalEvents } from '@/events.js';
import { checkDragDataType, getDragData } from '@/drag-and-drop.js';
import { noteEvents } from '@/composables/use-note-capture.js';
import { useUploader } from '@/composables/use-uploader.js';
import { startTour } from '@/utility/tour.js';
import { closeTip } from '@/tips.js';
import { createSubmissionIdempotencyTracker, isIdempotencyKeyTerminalError } from '@@/js/network.js';

const $i = ensureSignin();
const submissionIdempotency = createSubmissionIdempotencyTracker();

const props = withDefaults(defineProps<PostFormProps & {
	fixed?: boolean;
	autofocus?: boolean;
	freezeAfterPosted?: boolean;
	mock?: boolean;
	updateMode?: boolean;
}>(), {
	initialVisibleUsers: () => [],
	autofocus: true,
	mock: false,
	initialLocalOnly: undefined,
});

provide(DI.mock, props.mock);

const emit = defineEmits<{
	(ev: 'posted'): void;
	(ev: 'cancel'): void;
	(ev: 'esc'): void;

	(ev: 'fileChangeSensitive', fileId: string, to: boolean): void;
}>();

const textareaEl = useTemplateRef('textareaEl');
const emojiEditorEl = useTemplateRef<PostFormEmojiEditorHandle>('emojiEditorEl');
const cwInputEl = useTemplateRef('cwInputEl');
const hashtagsInputEl = useTemplateRef('hashtagsInputEl');
const visibilityButton = useTemplateRef('visibilityButton');
const otherSettingsButton = useTemplateRef('otherSettingsButton');
const accountMenuEl = useTemplateRef('accountMenuEl');
const footerEl = useTemplateRef('footerEl');
const submitButtonEl = useTemplateRef('submitButtonEl');

const posting = ref(false);
const posted = ref(false);
const text = ref(props.initialText ?? '');
const files = ref((props.initialFiles ?? []).map(f => ({ ...f })));
const pendingFileComments = new Map<string, string | null>();
const pendingFileSensitives = new Map<string, boolean>();
const poll = ref<PollEditorModelValue | null>(null);
const useCw = ref<boolean>(!!props.initialCw);
const showPreview = ref(store.s.showPreview);
watch(showPreview, () => store.set('showPreview', showPreview.value));
const showAddMfmFunction = ref(prefer.s.enableQuickAddMfmFunction);
watch(showAddMfmFunction, () => prefer.commit('enableQuickAddMfmFunction', showAddMfmFunction.value));
const cw = ref<string | null>(props.initialCw ?? null);
const localOnly = ref(props.initialLocalOnly ?? (prefer.s.rememberNoteVisibility ? store.s.localOnly : prefer.s.defaultNoteLocalOnly));
const visibility = ref(props.initialVisibility ?? (prefer.s.rememberNoteVisibility ? store.s.visibility : prefer.s.defaultNoteVisibility));
const visibleUsers = ref<Misskey.entities.UserLite[]>([]);
if (props.initialVisibleUsers) {
	props.initialVisibleUsers.forEach(u => pushVisibleUser(u));
}
const reactionAcceptance = ref(store.s.reactionAcceptance);
const scheduledAt = ref<number | null>(null);
const draghover = ref(false);
const quoteId = ref<string | null>(null);
const hasNotSpecifiedMentions = ref(false);
const recentHashtags = ref(JSON.parse(miLocalStorage.getItem('hashtags') ?? '[]'));
const imeText = ref('');
const showingOptions = ref(false);
const textAreaReadOnly = ref(false);
const justEndedComposition = ref(false);
const renoteTargetNote: ShallowRef<PostFormProps['renote'] | null> = shallowRef(props.renote);
const replyTargetNote: ShallowRef<PostFormProps['reply'] | null> = shallowRef(props.reply);
const targetChannel = shallowRef(
	props.reply && (props.reply.visibility === 'followers' || props.reply.visibility === 'specified')
		? null
		: props.channel,
);

const serverDraftId = ref<string | null>(null);
const postFormActions = computed(() => getPluginHandlers('post_form_action'));

const enableMFMCheatsheet = ref(prefer.s.enableMFMCheatsheet);
const enableUndoClearPostForm = ref(prefer.s.enableUndoClearPostForm);
const renderEmojiInPostForm = prefer.r.renderEmojiInPostForm;

let textAutocomplete: Autocomplete | null = null;
let cwAutocomplete: Autocomplete | null = null;
let hashtagAutocomplete: Autocomplete | null = null;
let mounted = false;

function getTextInputTarget() {
	return renderEmojiInPostForm.value ? emojiEditorEl.value : textareaEl.value;
}

function getTextTourElement(): HTMLElement | null {
	return renderEmojiInPostForm.value ? (emojiEditorEl.value?.element ?? null) : textareaEl.value;
}

function getTextSelection(): { start: number; end: number } {
	if (renderEmojiInPostForm.value) {
		return {
			start: emojiEditorEl.value?.selectionStart ?? 0,
			end: emojiEditorEl.value?.selectionEnd ?? text.value.length,
		};
	}
	return {
		start: textareaEl.value?.selectionStart ?? 0,
		end: textareaEl.value?.selectionEnd ?? text.value.length,
	};
}

function updateTextAutosize(): void {
	if (!renderEmojiInPostForm.value && textareaEl.value) {
		autosize.update(textareaEl.value);
	}
}

function insertIntoTextEditor(inserted: string): void {
	if (renderEmojiInPostForm.value) {
		emojiEditorEl.value?.insertText(inserted);
	} else if (textareaEl.value) {
		insertTextAtCursor(textareaEl.value, inserted);
	}
}

function focusTextEditor(start?: number, end?: number): void {
	const target = getTextInputTarget();
	if (!target) return;
	target.focus();
	if (start != null && end != null) {
		target.setSelectionRange(start, end);
	}
}

function attachTextEditorIntegrations(): void {
	if (textAutocomplete) {
		textAutocomplete.detach();
		textAutocomplete = null;
	}
	if (renderEmojiInPostForm.value) {
		const editor = emojiEditorEl.value;
		const element = editor?.element;
		if (editor && element) {
			textAutocomplete = new Autocomplete({
				element,
				get value() {
					return editor.value;
				},
				get selectionStart() {
					return editor.selectionStart;
				},
				focus: () => editor.focus(),
				setSelectionRange: (start: number, end: number) => editor.setSelectionRange(start, end),
				getCaretClientRect: () => editor.getCaretClientRect(),
			}, text);
		}
	} else if (textareaEl.value) {
		textAutocomplete = new Autocomplete(textareaEl.value, text);
		autosize(textareaEl.value);
	}
}

const uploader = useUploader({
	multiple: true,
});

onUnmounted(() => {
	uploader.dispose();
});

uploader.events.on('itemUploaded', ctx => {
	files.value.push(ctx.item.uploaded!);
	uploader.removeItem(ctx.item);
});

const draftKey = computed((): string => {
	let key = targetChannel.value ? `channel:${targetChannel.value.id}` : '';

	if (renoteTargetNote.value) {
		key += `renote:${renoteTargetNote.value.id}`;
	} else if (replyTargetNote.value) {
		key += `reply:${replyTargetNote.value.id}`;
	} else {
		key += `note:${$i.id}`;
	}

	return key;
});

const placeholder = computed((): string => {
	if (renoteTargetNote.value) {
		return i18n.ts._postForm.quotePlaceholder;
	} else if (replyTargetNote.value) {
		return i18n.ts._postForm.replyPlaceholder;
	} else if (targetChannel.value) {
		return i18n.ts._postForm.channelPlaceholder;
	} else {
		const xs = [
			i18n.ts._postForm._placeholders.a,
			i18n.ts._postForm._placeholders.b,
			i18n.ts._postForm._placeholders.c,
			i18n.ts._postForm._placeholders.d,
			i18n.ts._postForm._placeholders.e,
			i18n.ts._postForm._placeholders.f,
		];
		return xs[Math.floor(Math.random() * xs.length)];
	}
});

const submitText = computed((): string => {
	if (props.updateMode) return i18n.ts.save;
	return scheduledAt.value != null
		? i18n.ts.schedule
		: renoteTargetNote.value
			? i18n.ts.quote
			: replyTargetNote.value
				? i18n.ts.reply
				: i18n.ts.note;
});

const submitIcon = computed((): string => {
	if (posted.value || props.updateMode) return 'ti ti-check';
	return scheduledAt.value != null ? 'ti ti-calendar-time' : replyTargetNote.value ? 'ti ti-arrow-back-up' : renoteTargetNote.value ? 'ti ti-quote' : 'ti ti-send';
});

const textLength = computed((): number => {
	return (text.value + imeText.value).length;
});

const maxTextLength = computed((): number => {
	return instance ? instance.maxNoteTextLength : 1000;
});

const cwTextLength = computed((): number => {
	return cw.value?.length ?? 0;
});

const maxCwTextLength = 100;

const allowedEditVisibilities = computed((): ReadonlyArray<typeof Misskey.noteVisibilities[number]> | null => {
	if (!props.updateMode || !props.initialNote) return null;
	const base = props.initialNote.visibility;
	if (base === 'specified' || base === 'followers') return [base];
	if (targetChannel.value != null || props.initialNote.channelId != null) {
		return base === 'public' ? ['public', 'home'] : [base];
	}
	return base === 'home' ? ['home', 'followers'] : ['public', 'home', 'followers'];
});

const canChangeVisibility = computed((): boolean => {
	if (props.updateMode) {
		return (allowedEditVisibilities.value?.length ?? 0) > 1;
	}
	return !(targetChannel.value != null && !targetChannel.value.broadcastToPublicTimeline);
});

function resolveEditedPollState(
	currentPoll: PollEditorModelValue | null,
	initialPoll: Misskey.entities.Note['poll'] | undefined,
): {
	changed: boolean;
	resetVotes: boolean;
	payload?: {
		choices: string[];
		multiple: boolean;
		expiresAt: number | null;
		expiredAfter?: number;
	};
} {
	if (!currentPoll || !initialPoll) return { changed: false, resetVotes: false };
	const initialChoices = initialPoll.choices.map(c => c.text);
	const choicesChanged = initialChoices.length !== currentPoll.choices.length
		|| initialChoices.some((c, idx) => c !== currentPoll.choices[idx]);
	const multipleChanged = initialPoll.multiple !== currentPoll.multiple;
	const initialRawExpiresAt = initialPoll.expiresAt ? new Date(initialPoll.expiresAt).getTime() : null;
	let initialEditorExpiresAt: number | null = null;
	if (initialRawExpiresAt != null && Number.isFinite(initialRawExpiresAt)) {
		const d = new Date(initialRawExpiresAt);
		initialEditorExpiresAt = new Date(`${formatDateTimeString(d, 'yyyy-MM-dd')} ${formatDateTimeString(d, 'HH:mm')}`).getTime();
	}
	const usingAfter = typeof currentPoll.expiredAfter === 'number' && Number.isFinite(currentPoll.expiredAfter);
	const deadlineUnchanged = !usingAfter && (
		currentPoll.expiresAt === initialRawExpiresAt
		|| (initialRawExpiresAt != null && currentPoll.expiresAt === initialEditorExpiresAt)
	);
	const resetVotes = choicesChanged || multipleChanged;
	const changed = resetVotes || !deadlineUnchanged;
	if (!changed) return { changed: false, resetVotes: false };
	const effectiveExpiresAt = usingAfter
		? null
		: (deadlineUnchanged ? initialRawExpiresAt : (currentPoll.expiresAt ?? null));
	return {
		changed: true,
		resetVotes,
		payload: {
			choices: [...currentPoll.choices],
			multiple: currentPoll.multiple,
			expiresAt: effectiveExpiresAt,
			...(usingAfter ? { expiredAfter: currentPoll.expiredAfter! } : {}),
		},
	};
}

const canPost = computed((): boolean => {
	const hasBodyContent = props.updateMode
		? (
			(text.value + imeText.value).trim().length >= 1 ||
			1 <= files.value.length ||
			1 <= uploader.items.value.length ||
			Boolean(props.initialNote?.poll != null || poll.value != null)
		)
		: (
			1 <= textLength.value ||
			1 <= files.value.length ||
			1 <= uploader.items.value.length ||
			poll.value != null ||
			renoteTargetNote.value != null ||
			quoteId.value != null
		);
	const isPollValid = !poll.value || (
		poll.value.choices.length >= 2 && (
			!props.updateMode || (
				poll.value.choices.length <= 10
				&& poll.value.choices.every(c => c.trim().length > 0 && c.length <= 50)
				&& new Set(poll.value.choices).size === poll.value.choices.length
				&& (poll.value.expiredAfter == null || poll.value.expiredAfter >= 1)
			)
		)
	);
	return !props.mock && (!props.updateMode || props.initialNote != null) && !posting.value && !posted.value && !uploader.uploading.value && (uploader.items.value.length === 0 || uploader.readyForUpload.value) &&
		hasBodyContent &&
		(textLength.value <= maxTextLength.value) &&
		(
			useCw.value ?
				(
					cw.value != null && cw.value.trim() !== '' &&
					cwTextLength.value <= maxCwTextLength
				) : true
		) &&
		(files.value.length <= 16) &&
		isPollValid;
});

const canSaveAsServerDraft = computed((): boolean => {
	return canPost.value && (textLength.value > 0 || files.value.length > 0 || poll.value != null);
});

const withHashtags = props.updateMode ? ref(false) : store.model('postFormWithHashtags');
const hashtags = props.updateMode ? ref('') : store.model('postFormHashtags');

const textHistory = ref<string[]>([]);
const currentHistoryIndex = ref(-1);
const showTextManageButton = computed(() => text.value !== '' || currentHistoryIndex.value >= 0);
const textManageButtonIcon = computed(() => {
	if (currentHistoryIndex.value >= 0) return 'ti ti-arrow-back-up';
	return text.value !== '' ? 'ti ti-trash' : '';
});
let lastSaveTime = 0;
const SAVE_INTERVAL = 300;

function clearText() {
	if (text.value !== '') {
		saveToHistory();
		text.value = '';
		nextTick(() => updateTextAutosize());
	}
}

function saveToHistory() {
	const now = Date.now();
	if (
		(now - lastSaveTime > SAVE_INTERVAL) &&
    (textHistory.value[currentHistoryIndex.value] !== text.value) &&
    (text.value.length > 0)
	) {
		textHistory.value = textHistory.value.slice(0, currentHistoryIndex.value + 1);
		textHistory.value.push(text.value);
		currentHistoryIndex.value = textHistory.value.length - 1;
		lastSaveTime = now;

		if (textHistory.value.length > 50) {
			textHistory.value = textHistory.value.slice(-50);
			currentHistoryIndex.value = textHistory.value.length - 1;
		}
	}
}

function undoTextChange() {
	if (currentHistoryIndex.value >= 0) {
		text.value = textHistory.value[currentHistoryIndex.value];
		currentHistoryIndex.value--;
		nextTick(() => updateTextAutosize());
	}
}

function handleTextManageClick() {
	if (currentHistoryIndex.value >= 0) {
		undoTextChange();
	} else {
		clearText();
	}
}

watch(text, () => {
	checkMissingMention();
}, { immediate: true });

watch(cw, () => {
	nextTick(() => cwInputEl.value && autosize.update(cwInputEl.value));
});

watch(visibility, () => {
	checkMissingMention();
}, { immediate: true });

watch(visibleUsers, () => {
	checkMissingMention();
}, {
	deep: true,
});

if (props.mention) {
	text.value = props.mention.host ? `@${props.mention.username}@${toASCII(props.mention.host)}` : `@${props.mention.username}`;
	text.value += ' ';
}

if (replyTargetNote.value && (replyTargetNote.value.user.username !== $i.username || (replyTargetNote.value.user.host != null && replyTargetNote.value.user.host !== host))) {
	text.value = `@${replyTargetNote.value.user.username}${replyTargetNote.value.user.host != null ? '@' + toASCII(replyTargetNote.value.user.host) : ''} `;
}

if (replyTargetNote.value && replyTargetNote.value.text != null) {
	const ast = mfm.parse(replyTargetNote.value.text);
	const otherHost = replyTargetNote.value.user.host;

	for (const x of extractMentions(ast)) {
		const mention = x.host ?
			`@${x.username}@${toASCII(x.host)}` :
			(otherHost == null || otherHost === host) ?
				`@${x.username}` :
				`@${x.username}@${toASCII(otherHost)}`;

		if ($i.username === x.username && (x.host == null || x.host === host)) continue;

		if (text.value.includes(`${mention} `)) continue;

		text.value += `${mention} `;
	}
}

if ($i.isSilenced && visibility.value === 'public') {
	visibility.value = 'home';
}

if (targetChannel.value) {
	visibility.value = (targetChannel.value.broadcastToPublicTimeline && !$i.isSilenced) ? 'public' : 'home';
	localOnly.value = !targetChannel.value.federationEnabled;
}

if (replyTargetNote.value && ['home', 'followers', 'specified'].includes(replyTargetNote.value.visibility)) {
	if (replyTargetNote.value.visibility === 'home' && visibility.value === 'followers') {
		visibility.value = 'followers';
	} else if (['home', 'followers'].includes(replyTargetNote.value.visibility) && visibility.value === 'specified') {
		visibility.value = 'specified';
	} else {
		visibility.value = replyTargetNote.value.visibility;
	}

	if (visibility.value === 'specified') {
		if (replyTargetNote.value.visibleUserIds) {
			misskeyApi('users/show', {
				userIds: replyTargetNote.value.visibleUserIds.filter(uid => uid !== $i.id && uid !== replyTargetNote.value?.userId),
			}).then(users => {
				users.forEach(u => pushVisibleUser(u));
			});
		}

		if (replyTargetNote.value.userId !== $i.id) {
			pushVisibleUser(replyTargetNote.value.user);
		}
	}
}

if (props.specified) {
	visibility.value = 'specified';
	pushVisibleUser(props.specified);
}

if (prefer.s.keepCw && replyTargetNote.value && replyTargetNote.value.cw) {
	useCw.value = true;
	cw.value = replyTargetNote.value.cw;
}

function watchForDraft() {
	watch(text, () => scheduleSaveDraft());
	watch(useCw, () => scheduleSaveDraft());
	watch(cw, () => scheduleSaveDraft());
	watch(poll, () => scheduleSaveDraft());
	watch(files, () => scheduleSaveDraft(), { deep: true });
	watch(visibility, () => scheduleSaveDraft());
	watch(localOnly, () => scheduleSaveDraft());
	watch(quoteId, () => scheduleSaveDraft());
	watch(reactionAcceptance, () => scheduleSaveDraft());
	watch(scheduledAt, () => scheduleSaveDraft());
}

function MFMWindow() {
	const { dispose } = os.popup(
		defineAsyncComponent(() => import('@/components/MkMfmWindow.vue')),
		{},
		{
			closed: () => dispose(),
		});
}

function checkMissingMention() {
	if (visibility.value === 'specified') {
		const ast = mfm.parse(text.value);

		for (const x of extractMentions(ast)) {
			if (!visibleUsers.value.some(u => (u.username === x.username) && ((u.host === x.host) || (x.host === host && u.host == null)))) {
				hasNotSpecifiedMentions.value = true;
				return;
			}
		}
	}
	hasNotSpecifiedMentions.value = false;
}

function addMissingMention() {
	const ast = mfm.parse(text.value);

	for (const x of extractMentions(ast)) {
		if (!visibleUsers.value.some(u => (u.username === x.username) && (u.host === x.host))) {
			misskeyApi('users/show', { username: x.username, host: x.host }).then(user => {
				pushVisibleUser(user);
			});
		}
	}
}

function togglePoll() {
	if (poll.value) {
		poll.value = null;
	} else {
		poll.value = {
			choices: ['', ''],
			multiple: false,
			expiresAt: null,
			expiredAfter: null,
		};
	}
}

function addTag(tag: string) {
	if (getTextInputTarget() == null) return;
	insertIntoTextEditor(` #${tag} `);
}

function focus() {
	focusTextEditor(text.value.length, text.value.length);
}

function chooseFileFromPc(ev: PointerEvent) {
	if (props.mock) return;

	os.chooseFileFromPc({ multiple: true }).then(files => {
		if (files.length === 0) return;
		uploader.addFiles(files);
	});
}

function chooseFileFromDrive(ev: PointerEvent) {
	if (props.mock) return;

	chooseDriveFile({ multiple: true }).then(driveFiles => {
		files.value.push(...driveFiles);
	});
}

function detachFile(id: Misskey.entities.DriveFile['id']) {
	files.value = files.value.filter(x => x.id !== id);
	pendingFileComments.delete(id);
	pendingFileSensitives.delete(id);
}

function updateFileSensitive(file: Misskey.entities.DriveFile, isSensitive: boolean) {
	if (props.mock) {
		emit('fileChangeSensitive', file.id, isSensitive);
	}
	if (props.updateMode) {
		pendingFileSensitives.set(file.id, isSensitive);
	}
	files.value = files.value.map(x => (x.id === file.id ? { ...x, isSensitive } : x));
}

function updateFileName(file: Misskey.entities.DriveFile, name: Misskey.entities.DriveFile['name']) {
	files.value = files.value.map(x => (x.id === file.id ? { ...x, name } : x));
}

function updateFileComment(file: Misskey.entities.DriveFile, comment: string | null) {
	if (props.updateMode) {
		pendingFileComments.set(file.id, comment);
	}
	files.value = files.value.map(x => (x.id === file.id ? { ...x, comment } : x));
}

function setVisibility() {
	if (!canChangeVisibility.value) return;

	const { dispose } = os.popup(defineAsyncComponent(() => import('@/components/MkVisibilityPicker.vue')), {
		currentVisibility: visibility.value,
		isSilenced: $i.isSilenced,
		anchorElement: visibilityButton.value,
		disablePublic: targetChannel.value != null && !targetChannel.value.broadcastToPublicTimeline,
		channelOnly: targetChannel.value != null || Boolean(props.updateMode && props.initialNote?.channelId),
		...(allowedEditVisibilities.value ? { allowedVisibilities: allowedEditVisibilities.value } : {}),
		...(replyTargetNote.value ? { isReplyVisibilitySpecified: replyTargetNote.value.visibility === 'specified' } : {}),
	}, {
		changeVisibility: v => {
			if (allowedEditVisibilities.value && !allowedEditVisibilities.value.includes(v)) return;
			if (targetChannel.value || (props.updateMode && props.initialNote?.channelId)) {
				if (v !== 'public' && v !== 'home') return;
				visibility.value = targetChannel.value && !targetChannel.value.broadcastToPublicTimeline ? 'home' : v;
				return;
			}
			visibility.value = v;
			if (!props.updateMode && prefer.s.rememberNoteVisibility) {
				store.set('visibility', visibility.value);
			}
		},
		closed: () => dispose(),
	});
}

async function toggleLocalOnly() {
	if (props.updateMode) return;
	if (targetChannel.value && !targetChannel.value.federationEnabled) {
		localOnly.value = true;
		return;
	}

	const neverShowInfo = miLocalStorage.getItem('neverShowLocalOnlyInfo');

	if (!localOnly.value && neverShowInfo !== 'true') {
		const confirm = await os.actions({
			type: 'question',
			title: i18n.ts.disableFederationConfirm,
			text: i18n.ts.disableFederationConfirmWarn,
			actions: [
				{
					value: 'yes' as const,
					text: i18n.ts.disableFederationOk,
					primary: true,
				},
				{
					value: 'neverShow' as const,
					text: `${i18n.ts.disableFederationOk} (${i18n.ts.neverShow})`,
					danger: true,
				},
				{
					value: 'no' as const,
					text: i18n.ts.cancel,
				},
			],
		});
		if (confirm.canceled) return;
		if (confirm.result === 'no') return;

		if (confirm.result === 'neverShow') {
			miLocalStorage.setItem('neverShowLocalOnlyInfo', 'true');
		}
	}

	localOnly.value = !localOnly.value;
	if (prefer.s.rememberNoteVisibility && targetChannel.value == null) {
		store.set('localOnly', localOnly.value);
	}
}

async function toggleReactionAcceptance() {
	const select = await os.select({
		title: i18n.ts.reactionAcceptance,
		items: [
			{ value: null, label: i18n.ts.all },
			{ value: 'likeOnlyForRemote' as const, label: i18n.ts.likeOnlyForRemote },
			{ value: 'nonSensitiveOnly' as const, label: i18n.ts.nonSensitiveOnly },
			{ value: 'nonSensitiveOnlyForLocalLikeOnlyForRemote' as const, label: i18n.ts.nonSensitiveOnlyForLocalLikeOnlyForRemote },
			{ value: 'likeOnly' as const, label: i18n.ts.likeOnly },
		],
		default: reactionAcceptance.value,
	});
	if (select.canceled) return;
	reactionAcceptance.value = select.result;
}

function showOtherSettings() {
	let reactionAcceptanceIcon = 'ti ti-icons';
	let reactionAcceptanceCaption = '';

	switch (reactionAcceptance.value) {
		case 'likeOnly':
			reactionAcceptanceIcon = 'ti ti-heart _love';
			reactionAcceptanceCaption = i18n.ts.likeOnly;
			break;

		case 'likeOnlyForRemote':
			reactionAcceptanceIcon = 'ti ti-heart-plus';
			reactionAcceptanceCaption = i18n.ts.likeOnlyForRemote;
			break;

		case 'nonSensitiveOnly':
			reactionAcceptanceCaption = i18n.ts.nonSensitiveOnly;
			break;

		case 'nonSensitiveOnlyForLocalLikeOnlyForRemote':
			reactionAcceptanceCaption = i18n.ts.nonSensitiveOnlyForLocalLikeOnlyForRemote;
			break;

		default:
			reactionAcceptanceCaption = i18n.ts.all;
			break;
	}

	const menuItems = [{
		type: 'component',
		component: XTextCounter,
		props: {
			textLength: textLength,
		},
	}, ...(!props.updateMode ? [{ type: 'divider' as const }, {
		icon: reactionAcceptanceIcon,
		text: i18n.ts.reactionAcceptance,
		caption: reactionAcceptanceCaption,
		action: () => {
			toggleReactionAcceptance();
		},
	}, { type: 'divider' as const }, {
		type: 'button' as const,
		text: i18n.ts._drafts.saveToDraft,
		icon: 'ti ti-cloud-upload',
		action: async () => {
			if (!canSaveAsServerDraft.value) {
				return os.alert({
					type: 'error',
					text: i18n.ts._drafts.cannotCreateDraft,
				});
			}
			saveServerDraft();
		},
	}] : []), ...(!props.updateMode && $i.policies.scheduledNoteLimit > 0 ? [{
		icon: 'ti ti-calendar-time',
		text: i18n.ts.schedulePost + '...',
		action: () => {
			schedule();
		},
	}] : []), { type: 'divider' }, {
		type: 'switch',
		icon: 'ti ti-eye',
		text: i18n.ts.preview,
		ref: showPreview,
	}, {
		icon: 'ti ti-trash',
		text: i18n.ts.reset,
		danger: true,
		action: async () => {
			if (props.mock) return;
			const { canceled } = await os.confirm({
				type: 'question',
				text: i18n.ts.resetAreYouSure,
			});
			if (canceled) return;
			clear({ resetHashtags: true });
		},
	}] satisfies MenuItem[];

	os.popupMenu(menuItems, otherSettingsButton.value);
}

function pushVisibleUser(user: Misskey.entities.UserLite) {
	if (!visibleUsers.value.some(u => u.username === user.username && u.host === user.host)) {
		visibleUsers.value.push(user);
	}
}

function addVisibleUser() {
	os.selectUser().then(user => {
		pushVisibleUser(user);

		if (!text.value.toLowerCase().includes(`@${user.username.toLowerCase()}`)) {
			text.value = `@${Misskey.acct.toString(user)} ${text.value}`;
		}
	});
}

function removeVisibleUser(id: string) {
	visibleUsers.value = visibleUsers.value.filter(u => u.id !== id);
}

function clear(options: { resetHashtags?: boolean } = {}) {
	submissionIdempotency.reset();
	pendingFileComments.clear();
	pendingFileSensitives.clear();
	text.value = '';
	cw.value = null;
	files.value = [];
	poll.value = null;
	quoteId.value = null;

	scheduledAt.value = null;
	if (options.resetHashtags) {
		hashtags.value = '';
		withHashtags.value = false;
	}

	nextTick(() => updateTextAutosize());
	uploader.reset();
}

function onKeydown(ev: KeyboardEvent) {
	if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey) && canPost.value) post();

	if (enableUndoClearPostForm.value && !ev.ctrlKey && !ev.metaKey && !ev.altKey &&
        !justEndedComposition.value && !ev.isComposing &&
        !['Shift', 'Alt', 'Control', 'Meta', 'CapsLock', 'Tab'].includes(ev.key)) {
		saveToHistory();
	}

	if (ev.key === 'Escape' && !justEndedComposition.value && !ev.isComposing) emit('esc');

	nextTick(() => updateTextAutosize());
}

function onKeyup(ev: KeyboardEvent) {
	justEndedComposition.value = false;
}

function onCompositionUpdate(ev: CompositionEvent) {
	imeText.value = ev.data;

	nextTick(() => updateTextAutosize());
}

function onCompositionEnd(ev: CompositionEvent) {
	imeText.value = '';
	justEndedComposition.value = true;
}

const pastedFileName = 'yyyy-MM-dd HH-mm-ss [{{number}}]';

async function onPaste(ev: ClipboardEvent) {
	if (props.mock) return;
	if (ev.clipboardData == null) return;
	if (getTextInputTarget() == null) return;

	let pastedFiles: File[] = [];
	for (const { item, i } of Array.from(ev.clipboardData.items, (data, x) => ({ item: data, i: x }))) {
		if (item.kind === 'file') {
			const file = item.getAsFile();
			if (!file) continue;
			const lio = file.name.lastIndexOf('.');
			const ext = lio >= 0 ? file.name.slice(lio) : '';
			const formattedName = `${formatTimeString(new Date(file.lastModified), pastedFileName).replace(/{{number}}/g, `${i + 1}`)}${ext}`;
			const renamedFile = new File([file], formattedName, { type: file.type });
			pastedFiles.push(renamedFile);
		}
	}
	if (pastedFiles.length > 0) {
		ev.preventDefault();
		uploader.addFiles(pastedFiles);
		return;
	}

	const paste = ev.clipboardData.getData('text');

	if (!props.updateMode && !renoteTargetNote.value && !quoteId.value && paste.startsWith(url + '/notes/')) {
		ev.preventDefault();

		const { canceled } = await os.confirm({
			type: 'info',
			text: i18n.ts.quoteQuestion,
		});

		if (canceled) {
			insertIntoTextEditor(paste);
			return;
		}

		quoteId.value = paste.substring(url.length).match(/^\/notes\/(.+?)\/?$/)?.[1] ?? null;
	}

	if (paste.length > 1000) {
		ev.preventDefault();

		const { canceled } = await os.confirm({
			type: 'info',
			text: i18n.ts.attachAsFileQuestion,
		});

		if (canceled) {
			insertIntoTextEditor(paste);
			return;
		}

		const fileName = formatTimeString(new Date(), pastedFileName).replace(/{{number}}/g, '0');
		const file = new File([paste], `${fileName}.txt`, { type: 'text/plain' });
		uploader.addFiles([file]);
	}

	nextTick(() => updateTextAutosize());
}

function onDragover(ev: DragEvent) {
	if (ev.dataTransfer == null) return;
	if (ev.dataTransfer.items[0] == null) return;

	const isFile = ev.dataTransfer.items[0].kind === 'file';
	if (isFile || checkDragDataType(ev, ['driveFiles'])) {
		ev.preventDefault();
		draghover.value = true;
		switch (ev.dataTransfer.effectAllowed) {
			case 'all':
			case 'uninitialized':
			case 'copy':
			case 'copyLink':
			case 'copyMove':
				ev.dataTransfer.dropEffect = 'copy';
				break;
			case 'linkMove':
			case 'move':
				ev.dataTransfer.dropEffect = 'move';
				break;
			default:
				ev.dataTransfer.dropEffect = 'none';
				break;
		}
	}
}

function onDragenter() {
	draghover.value = true;
}

function onDragleave() {
	draghover.value = false;
}

function onDrop(ev: DragEvent): void {
	draghover.value = false;

	if (ev.dataTransfer && ev.dataTransfer.files.length > 0) {
		ev.preventDefault();
		uploader.addFiles(Array.from(ev.dataTransfer.files));
		return;
	}

	{
		const droppedData = getDragData(ev, 'driveFiles');
		if (droppedData != null) {
			files.value.push(...droppedData);
			ev.preventDefault();
		}
	}
}

type StoredDrafts = {
	[key: string]: {
		updatedAt: string;
		data: {
			text: string;
			useCw: boolean;
			cw: string | null;
			visibility: 'public' | 'home' | 'followers' | 'specified';
			localOnly: boolean;
			files: Misskey.entities.DriveFile[];
			poll: PollEditorModelValue | null;
			visibleUserIds?: string[];
			quoteId: string | null;
			reactionAcceptance: 'likeOnly' | 'likeOnlyForRemote' | 'nonSensitiveOnly' | 'nonSensitiveOnlyForLocalLikeOnlyForRemote' | null;
			scheduledAt: number | null;
		};
	};
};

const DRAFT_SAVE_DEBOUNCE_MS = 300;
let draftSaveTimer: number | null = null;

function cancelScheduledDraftSave() {
	if (draftSaveTimer != null) {
		window.clearTimeout(draftSaveTimer);
		draftSaveTimer = null;
	}
}

function scheduleSaveDraft() {
	submissionIdempotency.reset();
	if (props.instant || props.mock || props.updateMode) return;
	cancelScheduledDraftSave();
	draftSaveTimer = window.setTimeout(() => {
		draftSaveTimer = null;
		saveDraft();
	}, DRAFT_SAVE_DEBOUNCE_MS);
}

function flushDraftSave() {
	if (draftSaveTimer == null) return;
	cancelScheduledDraftSave();
	saveDraft();
}

function saveDraft() {
	if (props.instant || props.mock || props.updateMode) return;

	const draftsData = JSON.parse(miLocalStorage.getItem('drafts') ?? '{}') as StoredDrafts;

	draftsData[draftKey.value] = {
		updatedAt: new Date().toISOString(),
		data: {
			text: text.value,
			useCw: useCw.value,
			cw: cw.value,
			visibility: visibility.value,
			localOnly: localOnly.value,
			files: files.value,
			poll: poll.value,
			...( visibleUsers.value.length > 0 ? { visibleUserIds: visibleUsers.value.map(x => x.id) } : {}),
			quoteId: quoteId.value,
			reactionAcceptance: reactionAcceptance.value,
			scheduledAt: scheduledAt.value,
		},
	};

	miLocalStorage.setItem('drafts', JSON.stringify(draftsData));
}

function deleteDraft() {
	cancelScheduledDraftSave();
	if (props.updateMode) return;

	const draftsData = JSON.parse(miLocalStorage.getItem('drafts') ?? '{}') as StoredDrafts;

	delete draftsData[draftKey.value];

	miLocalStorage.setItem('drafts', JSON.stringify(draftsData));
}

async function saveServerDraft(options: {
	isActuallyScheduled?: boolean;
} = {}) {
	return await os.apiWithDialog(serverDraftId.value == null ? 'notes/drafts/create' : 'notes/drafts/update', {
		...(serverDraftId.value == null ? {} : { draftId: serverDraftId.value }),
		text: text.value,
		cw: useCw.value ? cw.value || null : null,
		visibility: visibility.value,
		localOnly: localOnly.value,
		hashtag: hashtags.value,
		fileIds: files.value.map(f => f.id),
		poll: poll.value,
		visibleUserIds: visibleUsers.value.map(x => x.id),
		renoteId: renoteTargetNote.value ? renoteTargetNote.value.id : quoteId.value ? quoteId.value : null,
		replyId: replyTargetNote.value ? replyTargetNote.value.id : null,
		channelId: targetChannel.value ? targetChannel.value.id : null,
		reactionAcceptance: reactionAcceptance.value,
		scheduledAt: scheduledAt.value,
		isActuallyScheduled: options.isActuallyScheduled ?? false,
	});
}

function isAnnoying(text: string): boolean {
	return text.includes('$[x2') ||
		text.includes('$[x3') ||
		text.includes('$[x4') ||
		text.includes('$[scale') ||
		text.includes('$[position');
}

async function uploadFiles() {
	await uploader.upload();

	for (const uploadedItem of uploader.items.value.filter(x => x.uploaded != null)) {
		files.value.push(uploadedItem.uploaded!);
		uploader.removeItem(uploadedItem);
	}
}

async function post(ev?: PointerEvent) {
	if (ev != null) {
		const el = (ev.currentTarget ?? ev.target) as HTMLElement | null;

		if (el && prefer.s.animation) {
			const rect = el.getBoundingClientRect();
			const x = rect.left + (el.offsetWidth / 2);
			const y = rect.top + (el.offsetHeight / 2);
			const { dispose } = os.popup(MkRippleEffect, { x, y }, {
				end: () => dispose(),
			});
		}
	}

	if (scheduledAt.value != null) {
		if (uploader.items.value.some(x => x.uploaded == null)) {
			await uploadFiles();

			if (uploader.items.value.some(x => x.uploaded == null)) {
				return;
			}
		}

		await postAsScheduled();
		clear();
		emit('posted');
		return;
	}

	if (props.mock) return;

	if (props.updateMode && props.initialNote && visibility.value !== props.initialNote.visibility && !localOnly.value) {
		const { canceled } = await os.confirm({
			type: 'warning',
			text: i18n.ts.narrowVisibilityConfirmWarn,
		});
		if (canceled) return;
	}

	if (props.updateMode && props.initialNote?.poll) {
		const editedPollCheck = resolveEditedPollState(poll.value, props.initialNote.poll);
		const existingTotalVotes = props.initialNote.poll.choices.reduce((acc, c) => acc + (c.votes ?? 0), 0);
		if (editedPollCheck.resetVotes && existingTotalVotes > 0) {
			const { canceled } = await os.confirm({
				type: 'warning',
				text: i18n.ts.editPollResetVotesConfirmWarn,
			});
			if (canceled) return;
		}
	}

	if (!props.updateMode && visibility.value === 'public' && (
		(useCw.value && cw.value != null && cw.value.trim() !== '' && isAnnoying(cw.value)) ||
		((!useCw.value || cw.value == null || cw.value.trim() === '') && text.value != null && text.value.trim() !== '' && isAnnoying(text.value))
	)) {
		const { canceled, result } = await os.actions({
			type: 'warning',
			text: i18n.ts.thisPostMayBeAnnoying,
			actions: [{
				value: 'home',
				text: i18n.ts.thisPostMayBeAnnoyingHome,
				primary: true,
			}, {
				value: 'cancel',
				text: i18n.ts.thisPostMayBeAnnoyingCancel,
			}, {
				value: 'ignore',
				text: i18n.ts.thisPostMayBeAnnoyingIgnore,
			}],
		});

		if (canceled) return;
		if (result === 'cancel') return;
		if (result === 'home') {
			visibility.value = 'home';
		}
	}

	if (uploader.items.value.some(x => x.uploaded == null)) {
		await uploadFiles();

		if (uploader.items.value.some(x => x.uploaded == null)) {
			return;
		}
	}

	let postData = {
		text: text.value === '' ? null : text.value,
		fileIds: files.value.length > 0 ? files.value.map(f => f.id) : undefined,
		replyId: replyTargetNote.value ? replyTargetNote.value.id : undefined,
		renoteId: renoteTargetNote.value ? renoteTargetNote.value.id : quoteId.value ? quoteId.value : undefined,
		channelId: targetChannel.value ? targetChannel.value.id : undefined,
		poll: poll.value,
		cw: useCw.value ? cw.value ?? '' : null,
		localOnly: visibility.value === 'specified' ? false : localOnly.value,
		visibility: visibility.value,
		visibleUserIds: visibility.value === 'specified' ? visibleUsers.value.map(u => u.id) : undefined,
		reactionAcceptance: reactionAcceptance.value,
		noteId: props.updateMode ? props.initialNote?.id : undefined,
	};

	if (!props.updateMode && withHashtags.value && hashtags.value && hashtags.value.trim() !== '') {
		const hashtags_ = hashtags.value.trim().split(' ').map(x => x.startsWith('#') ? x : '#' + x).join(' ');
		if (!postData.text) {
			postData.text = hashtags_;
		} else {
			const postTextLines = postData.text.split('\n');
			if (postTextLines[postTextLines.length - 1].trim() === '') {
				postTextLines[postTextLines.length - 1] += hashtags_;
			} else {
				postTextLines[postTextLines.length - 1] += ' ' + hashtags_;
			}
			postData.text = postTextLines.join('\n');
		}
	}

	await waitPluginsReady();
	const notePostInterruptors = getPluginHandlers('note_post_interruptor');
	if (notePostInterruptors.length > 0) {
		for (const interruptor of notePostInterruptors) {
			try {
				postData = await interruptor.handler(deepClone(postData)) as typeof postData;
			} catch (err) {
				console.error(err);
			}
		}
	}

	let token: string | undefined = undefined;

	if (postAccount.value) {
		const storedAccounts = await getAccounts();
		const storedAccount = storedAccounts.find(x => x.id === postAccount.value?.id);
		if (storedAccount && storedAccount.token != null) {
			token = storedAccount.token;
		} else {
			await os.alert({
				type: 'error',
				text: 'cannot find the token of the selected account.',
			});
			return;
		}
	}

	posting.value = true;
	const attachedIdSet = new Set(postData.fileIds ?? []);
	const updateFileComments = [...pendingFileComments.entries()]
		.filter(([fileId]) => attachedIdSet.has(fileId))
		.map(([fileId, comment]) => ({ fileId, comment }));
	const updateFileSensitives = [...pendingFileSensitives.entries()]
		.filter(([fileId]) => attachedIdSet.has(fileId))
		.map(([fileId, isSensitive]) => ({ fileId, isSensitive }));
	const narrowedVisibility: 'public' | 'home' | 'followers' | undefined = props.updateMode
		&& props.initialNote != null
		&& postData.visibility !== props.initialNote.visibility
		&& (postData.visibility === 'public' || postData.visibility === 'home' || postData.visibility === 'followers')
		? postData.visibility
		: undefined;
	const editedPoll = props.updateMode
		? resolveEditedPollState(postData.poll, props.initialNote?.poll)
		: { changed: false, resetVotes: false };
	const request = props.updateMode
		? misskeyApi('notes/update', {
			noteId: props.initialNote!.id,
			text: postData.text,
			cw: postData.cw,
			fileIds: postData.fileIds ?? [],
			...(narrowedVisibility != null ? { visibility: narrowedVisibility } : {}),
			...(editedPoll.changed && editedPoll.payload ? { poll: editedPoll.payload } : {}),
			...(updateFileComments.length > 0 ? { fileComments: updateFileComments } : {}),
			...(updateFileSensitives.length > 0 ? { fileSensitives: updateFileSensitives } : {}),
		}, token)
		: misskeyApi(
			'notes/create',
			postData,
			token,
			undefined,
			{ idempotencyKey: submissionIdempotency.resolveKey('notes/create', postData, postAccount.value?.id ?? $i.id) },
		);
	request.then((res) => {
		submissionIdempotency.reset();
		if (props.freezeAfterPosted) {
			posted.value = true;
		} else {
			clear();
		}

		if ('updatedNote' in res) {
			globalEvents.emit('noteUpdated', res.updatedNote);
			if (res.updatedNote.updatedAt != null) {
				noteEvents.emit(`updated:${res.updatedNote.id}`, {
					cw: res.updatedNote.cw ?? null,
					text: res.updatedNote.text ?? '',
					updatedAt: res.updatedNote.updatedAt,
					visibility: res.updatedNote.visibility,
					tags: res.updatedNote.tags,
					emojis: res.updatedNote.emojis,
					fileIds: res.updatedNote.fileIds,
					files: res.updatedNote.files,
					...(res.updatedNote.poll != null ? {
						poll: res.updatedNote.poll,
						pollVotesReset: editedPoll.resetVotes,
					} : {}),
				});
			}
		} else {
			globalEvents.emit('notePosted', res.createdNote);
		}

		nextTick(() => {
			deleteDraft();
			emit('posted');
			if (postData.text && postData.text !== '') {
				const hashtags_ = mfm.parse(postData.text).map(x => x.type === 'hashtag' && x.props.hashtag).filter(x => x) as string[];
				const history = JSON.parse(miLocalStorage.getItem('hashtags') ?? '[]') as string[];
				miLocalStorage.setItem('hashtags', JSON.stringify(unique(hashtags_.concat(history))));
			}
			posting.value = false;
			postAccount.value = null;

			if (!props.updateMode) {
				incNotesCount();
				if (notesCount === 1) {
					claimAchievement('notes1');
				}

				const text = postData.text ?? '';
				const lowerCase = text.toLowerCase();
				if ((lowerCase.includes('love') || lowerCase.includes('❤')) && lowerCase.includes('misskey')) {
					claimAchievement('iLoveMisskey');
				}
				if ([
					'https://youtu.be/Efrlqw8ytg4',
					'https://www.youtube.com/watch?v=Efrlqw8ytg4',
					'https://m.youtube.com/watch?v=Efrlqw8ytg4',

					'https://youtu.be/XVCwzwxdHuA',
					'https://www.youtube.com/watch?v=XVCwzwxdHuA',
					'https://m.youtube.com/watch?v=XVCwzwxdHuA',

					'https://open.spotify.com/track/3Cuj0mZrlLoXx9nydNi7RB',
					'https://open.spotify.com/track/7anfcaNPQWlWCwyCHmZqNy',
					'https://open.spotify.com/track/5Odr16TvEN4my22K9nbH7l',
					'https://open.spotify.com/album/5bOlxyl4igOrp2DwVQxBco',
				].some(url => text.includes(url))) {
					claimAchievement('brainDiver');
				}

				if (renoteTargetNote.value && (renoteTargetNote.value.userId === $i.id) && text.length > 0) {
					claimAchievement('selfQuote');
				}

				const date = new Date();
				const h = date.getHours();
				const m = date.getMinutes();
				const s = date.getSeconds();
				if (h >= 0 && h <= 3) {
					claimAchievement('postedAtLateNight');
				}
				if (m === 0 && s === 0) {
					claimAchievement('postedAt0min0sec');
				}

				if (serverDraftId.value != null) {
					misskeyApi('notes/drafts/delete', { draftId: serverDraftId.value });
				}
			}
		});
	}).catch(err => {
		if (isIdempotencyKeyTerminalError(err)) {
			submissionIdempotency.reset();
		}
		posting.value = false;
		os.alert({
			type: 'error',
			text: err.message + '\n' + (err as any).id,
		});
	});
}

async function postAsScheduled() {
	if (props.mock) return;

	await saveServerDraft({
		isActuallyScheduled: true,
	});
}

function cancel() {
	emit('cancel');
}

function insertMention() {
	os.selectUser({ localOnly: localOnly.value, includeSelf: true }).then(user => {
		if (getTextInputTarget() == null) return;
		insertIntoTextEditor('@' + Misskey.acct.toString(user) + ' ');
	});
}

let emojiPickerRequestId = 0;

async function insertEmoji(ev: PointerEvent) {
	const target = ev.currentTarget ?? ev.target;
	if (target == null) return;
	const requestId = ++emojiPickerRequestId;
	textAreaReadOnly.value = true;

	let { start: pos, end: posEnd } = getTextSelection();

	const addSpacing = (before: string, after: string, emoji: string) => {
		let result = emoji;
		const needSpaceBefore = before.length > 0 && !before.endsWith(' ');
		const needSpaceAfter = !after.startsWith(' ');

		if (needSpaceBefore) result = ' ' + result;
		if (needSpaceAfter) result = result + ' ';

		return {
			text: result,
			addedSpaces: (needSpaceBefore ? 1 : 0) + (needSpaceAfter ? 1 : 0),
		};
	};

	Promise.resolve(emojiPicker.show(
		target as HTMLElement,
		(emoji) => {
			if (requestId !== emojiPickerRequestId) return;
			const textBefore = text.value.substring(0, pos);
			const textAfter = text.value.substring(posEnd);

			const processed = prefer.s.emojiAutoSpacing
				? addSpacing(textBefore, textAfter, emoji)
				: { text: emoji + ' ', addedSpaces: 1 };

			text.value = textBefore + processed.text + textAfter;

			const newPos = pos + emoji.length + processed.addedSpaces;
			pos = newPos;
			posEnd = newPos;
		},
		(superseded = false) => {
			if (requestId !== emojiPickerRequestId) return;
			textAreaReadOnly.value = false;
			if (superseded) return;
			nextTick(() => {
				if (requestId !== emojiPickerRequestId) return;
				focusTextEditor(pos, posEnd);
			});
		},
	)).catch(() => {
		if (requestId !== emojiPickerRequestId) return;
		textAreaReadOnly.value = false;
	});
}

async function insertMfmFunction(ev: PointerEvent) {
	if (getTextInputTarget() == null) return;
	let { start: pos, end: posEnd } = getTextSelection();
	mfmFunctionPicker(
		ev.currentTarget ?? ev.target,
		(tag) => {
			if (pos === posEnd) {
				text.value = `${text.value.substring(0, pos)}$[${tag} ]${text.value.substring(pos)}`;
				pos += tag.length + 3;
				posEnd = pos;
			} else {
				text.value = `${text.value.substring(0, pos)}$[${tag} ${text.value.substring(pos, posEnd)}]${text.value.substring(posEnd)}`;
				pos += tag.length + 3;
				posEnd = pos;
			}
		},
		() => {
			nextTick(() => {
				focusTextEditor(pos, posEnd);
			});
		},
	);
}

function showActions(ev: PointerEvent) {
	os.popupMenu(postFormActions.value.map(action => ({
		text: action.title,
		action: () => {
			action.handler({
				text: text.value,
				cw: cw.value,
			}, (key, value) => {
				if (typeof key !== 'string' || typeof value !== 'string') return;
				if (key === 'text') { text.value = value; }
				if (key === 'cw') { useCw.value = value !== null; cw.value = value; }
			});
		},
	})), ev.currentTarget ?? ev.target);
}

const postAccount = ref<Misskey.entities.UserDetailed | null>(null);
watch([visibleUsers, hashtags, withHashtags, postAccount], () => {
	submissionIdempotency.reset();
}, { deep: true });

async function openAccountMenu(ev: PointerEvent) {
	if (props.mock) return;

	function showDraftsDialog(scheduled: boolean) {
		const { dispose } = os.popup(defineAsyncComponent(() => import('@/components/MkNoteDraftsDialog.vue')), {
			scheduled,
		}, {
			restore: async (draft: Misskey.entities.NoteDraft) => {
				text.value = draft.text ?? '';
				useCw.value = draft.cw != null;
				cw.value = draft.cw ?? null;
				visibility.value = draft.visibility;
				localOnly.value = draft.localOnly ?? false;
				files.value = draft.files ?? [];
				hashtags.value = draft.hashtag ?? '';
				if (draft.hashtag) withHashtags.value = true;
				if (draft.poll) {
					poll.value = null;
					nextTick(() => {
						poll.value = {
							choices: draft.poll!.choices,
							multiple: draft.poll!.multiple,
							expiresAt: draft.poll!.expiresAt ? (new Date(draft.poll!.expiresAt)).getTime() : null,
							expiredAfter: null,
						};
					});
				}
				visibleUsers.value = [];
				if (draft.visibleUserIds != null && draft.visibleUserIds.length > 0) {
					misskeyApi('users/show', { userIds: draft.visibleUserIds }).then(users => {
						users.forEach(u => pushVisibleUser(u));
					});
				}
				quoteId.value = draft.renoteId ?? null;
				renoteTargetNote.value = draft.renote;
				replyTargetNote.value = draft.reply;
				reactionAcceptance.value = draft.reactionAcceptance;
				scheduledAt.value = draft.scheduledAt ?? null;
				const nextChannel = draft.channel ? (draft.channel as unknown as Misskey.entities.Channel) : null;
				if (nextChannel && (draft.visibility === 'followers' || draft.visibility === 'specified')) {
					targetChannel.value = null;
				} else {
					targetChannel.value = nextChannel;
					if (nextChannel) {
						if (!nextChannel.broadcastToPublicTimeline && visibility.value === 'public') {
							visibility.value = 'home';
						}
						if (!nextChannel.federationEnabled) {
							localOnly.value = true;
						}
					}
				}

				serverDraftId.value = draft.id;
			},
			cancel: () => {

			},
			closed: () => {
				dispose();
			},
		});
	}

	const items = await getAccountMenu({
		withExtraOperation: false,
		includeCurrentAccount: true,
		active: postAccount.value != null ? postAccount.value.id : $i.id,
		onChoose: (account) => {
			if (account.id === $i.id) {
				postAccount.value = null;
			} else {
				postAccount.value = account;
			}
		},
	});

	os.popupMenu([{
		type: 'button',
		text: i18n.ts._drafts.listDrafts,
		icon: 'ti ti-cloud-download',
		action: () => {
			showDraftsDialog(false);
		},
	}, {
		type: 'button',
		text: i18n.ts._drafts.listScheduledNotes,
		icon: 'ti ti-clock-down',
		action: () => {
			showDraftsDialog(true);
		},
	}, { type: 'divider' }, ...items], (ev.currentTarget ?? ev.target ?? undefined) as HTMLElement | undefined);
}

function showPerUploadItemMenu(item: UploaderItem, ev: PointerEvent) {
	const menu = uploader.getMenu(item);
	os.popupMenu(menu, ev.currentTarget ?? ev.target);
}

function showPerUploadItemMenuViaContextmenu(item: UploaderItem, ev: PointerEvent) {
	const menu = uploader.getMenu(item);
	os.contextMenu(menu, ev);
}

async function schedule() {
	const { canceled, result } = await os.inputDatetime({
		title: i18n.ts.schedulePost,
	});
	if (canceled) return;
	if (result.getTime() <= Date.now()) return;

	scheduledAt.value = result.getTime();
}

function cancelSchedule() {
	scheduledAt.value = null;
}

function showTour() {
	const textTourEl = getTextTourElement();
	if (textTourEl == null ||
		footerEl.value == null ||
		accountMenuEl.value == null ||
		visibilityButton.value == null ||
		otherSettingsButton.value == null ||
		submitButtonEl.value == null) {
		return;
	}

	startTour([{
		element: textTourEl,
		title: i18n.ts._postForm._howToUse.content_title,
		description: i18n.ts._postForm._howToUse.content_description,
	}, {
		element: footerEl.value,
		title: i18n.ts._postForm._howToUse.toolbar_title,
		description: i18n.ts._postForm._howToUse.toolbar_description,
	}, {
		element: accountMenuEl.value,
		title: i18n.ts._postForm._howToUse.account_title,
		description: i18n.ts._postForm._howToUse.account_description,
	}, {
		element: visibilityButton.value,
		title: i18n.ts._postForm._howToUse.visibility_title,
		description: i18n.ts._postForm._howToUse.visibility_description,
	}, {
		element: otherSettingsButton.value,
		title: i18n.ts._postForm._howToUse.menu_title,
		description: i18n.ts._postForm._howToUse.menu_description,
	}, {
		element: submitButtonEl.value,
		title: i18n.ts._postForm._howToUse.submit_title,
		description: i18n.ts._postForm._howToUse.submit_description,
	}]).then(() => {
		closeTip('postForm');
	});
}

watch(renderEmojiInPostForm, () => {
	if (!mounted) return;
	nextTick(() => {
		attachTextEditorIntegrations();
	});
});

onMounted(() => {
	mounted = true;
	if (props.autofocus) {
		focus();

		nextTick(() => {
			focus();
		});
	}

	attachTextEditorIntegrations();
	if (cwInputEl.value) cwAutocomplete = new Autocomplete(cwInputEl.value, cw);
	if (hashtagsInputEl.value) hashtagAutocomplete = new Autocomplete(hashtagsInputEl.value, hashtags);

	nextTick(() => {
		if (!props.instant && !props.mention && !props.specified && !props.mock && !props.updateMode) {
			const draft = JSON.parse(miLocalStorage.getItem('drafts') ?? '{}')[draftKey.value] as StoredDrafts[string] | undefined;
			if (draft != null) {
				text.value = draft.data.text;
				useCw.value = draft.data.useCw;
				cw.value = draft.data.cw;
				visibility.value = draft.data.visibility;
				localOnly.value = draft.data.localOnly;
				if (targetChannel.value) {
					if (visibility.value === 'followers' || visibility.value === 'specified') {
						targetChannel.value = null;
					} else {
						if (!targetChannel.value.broadcastToPublicTimeline && visibility.value === 'public') {
							visibility.value = 'home';
						}
						if (!targetChannel.value.federationEnabled) {
							localOnly.value = true;
						}
					}
				}
				files.value = (draft.data.files || []).filter(draftFile => draftFile);
				if (draft.data.poll) {
					poll.value = draft.data.poll;
				}
				if (draft.data.visibleUserIds) {
					misskeyApi('users/show', { userIds: draft.data.visibleUserIds }).then(users => {
						users.forEach(u => pushVisibleUser(u));
					});
				}
				quoteId.value = draft.data.quoteId;
				reactionAcceptance.value = draft.data.reactionAcceptance;
				scheduledAt.value = draft.data.scheduledAt ?? null;
			}
		}

		if (props.initialNote) {
			const init = props.initialNote;
			text.value = init.text ? init.text : '';
			useCw.value = init.cw != null;
			cw.value = init.cw ?? null;
			visibility.value = init.visibility;
			localOnly.value = init.localOnly ?? false;
			files.value = (init.files ?? []).map(f => ({ ...f }));
			pendingFileComments.clear();
			pendingFileSensitives.clear();
			if (init.poll) {
				poll.value = {
					choices: init.poll.choices.map(x => x.text),
					multiple: init.poll.multiple,
					expiresAt: init.poll.expiresAt ? (new Date(init.poll.expiresAt)).getTime() : null,
					expiredAfter: null,
				};
			}
			if (init.visibleUserIds) {
				misskeyApi('users/show', { userIds: init.visibleUserIds }).then(users => {
					users.forEach(u => pushVisibleUser(u));
				});
			}
			quoteId.value = renoteTargetNote.value ? renoteTargetNote.value.id : null;
			reactionAcceptance.value = init.reactionAcceptance;
		}

		nextTick(() => watchForDraft());
		nextTick(() => updateTextAutosize());
		nextTick(() => cwInputEl.value && autosize(cwInputEl.value));
	});
	window.addEventListener('pagehide', flushDraftSave);
});

onBeforeUnmount(() => {
	mounted = false;
	window.removeEventListener('pagehide', flushDraftSave);
	flushDraftSave();
	uploader.abortAll();
	if (textAutocomplete) {
		textAutocomplete.detach();
	}
	if (cwAutocomplete) {
		cwAutocomplete.detach();
	}
	if (hashtagAutocomplete) {
		hashtagAutocomplete.detach();
	}
});

async function canClose() {
	if (!uploader.allItemsUploaded.value) {
		const { canceled } = await os.confirm({
			type: 'question',
			text: i18n.ts._postForm.quitInspiteOfThereAreUnuploadedFilesConfirm,
			okText: i18n.ts.yes,
			cancelText: i18n.ts.no,
		});
		if (canceled) return false;
	}

	return true;
}

defineExpose({
	clear,
	abortUploader: () => uploader.abortAll(),
	canClose,
});
</script>

<style lang="scss" module>
.root {
	position: relative;
	container-type: inline-size;
}

.header {
	z-index: 1000;
	min-height: 50px;
	display: flex;
	flex-wrap: nowrap;
	gap: 4px;
}

.headerLeft {
	display: flex;
	flex: 1;
	flex-wrap: nowrap;
	align-items: center;
	gap: 6px;
	padding-left: 12px;
}

.cancel {
	padding: 8px;
}

.avatar {
	display: block;
	width: 28px;
	height: 28px;
	margin: auto;
	object-fit: cover;
}

.headerRight {
	display: flex;
	min-height: 48px;
	font-size: 0.9em;
	flex-wrap: nowrap;
	align-items: center;
	margin-left: auto;
	gap: 4px;
	overflow: clip;
	padding-left: 4px;
}

.submit {
	margin: 12px 12px 12px 6px;
	vertical-align: bottom;

	&:focus-visible {
		outline: none;

		> .submitInner {
			outline: 2px solid var(--MI_THEME-fgOnAccent);
			outline-offset: -4px;
		}
	}

	&:disabled {
		opacity: 0.7;
	}

	&.posting {
		cursor: wait;
	}

	&:not(:disabled):hover {
		> .submitInner {
			background: linear-gradient(90deg, hsl(from var(--MI_THEME-accent) h s calc(l + 5)), hsl(from var(--MI_THEME-accent) h s calc(l + 5)));
		}
	}

	&:not(:disabled):active {
		> .submitInner {
			background: linear-gradient(90deg, hsl(from var(--MI_THEME-accent) h s calc(l + 5)), hsl(from var(--MI_THEME-accent) h s calc(l + 5)));
		}
	}
}

.colorBar {
	position: absolute;
	top: 0px;
	left: 12px;
	width: 5px;
	height: 100% ;
	border-radius: 999px;
	pointer-events: none;
}

.submitInner {
	padding: 0 12px;
	line-height: 34px;
	font-weight: bold;
	border-radius: 6px;
	min-width: 90px;
	box-sizing: border-box;
	color: var(--MI_THEME-fgOnAccent);
	background: linear-gradient(90deg, var(--MI_THEME-buttonGradateA), var(--MI_THEME-buttonGradateB));
	transition: filter var(--MI-dur-fast) var(--MI-ease-out), transform var(--MI-dur-instant) var(--MI-ease-out);
}

.headerRightItem {
	margin: 0;
	padding: 8px;
	border-radius: 6px;
	transition: background-color var(--MI-dur-fast) var(--MI-ease-out), color var(--MI-dur-fast) var(--MI-ease-out), transform var(--MI-dur-instant) var(--MI-ease-out);

	&:hover {
		background: light-dark(rgba(0, 0, 0, 0.05), rgba(255, 255, 255, 0.05));
	}

	&:disabled {
		background: none;
	}

	&.danger {
		color: #ff2a2a;
	}
}

.headerRightButtonText {
	padding-left: 6px;
}

.visibility {
	overflow: clip;
	text-overflow: ellipsis;
	white-space: nowrap;
	max-width: 210px;

	&:enabled {
		> .headerRightButtonText {
			opacity: 0.8;
		}
	}
}

.preview {
	padding: 16px 20px 0 20px;
	min-height: 75px;
	max-height: 150px;
	overflow: auto;
	background-size: auto auto;
}

html[data-color-scheme=dark] .preview {
	background-image: repeating-linear-gradient(135deg, transparent, transparent 5px, #0004 5px, #0004 10px);
}

html[data-color-scheme=light] .preview {
	background-image: repeating-linear-gradient(135deg, transparent, transparent 5px, #00000005 5px, #00000005 10px);
}

.targetNote {
	padding: 0 20px 16px 20px;
}

.withQuote {
	margin: 0 0 8px 0;
	color: var(--MI_THEME-accent);
}

.toSpecified {
	padding: 6px 24px;
	margin-bottom: 8px;
	overflow: auto;
	white-space: nowrap;
}

.visibleUsers {
	display: inline;
	top: -1px;
	font-size: 14px;
}

.visibleUser {
	margin-right: 14px;
	padding: 8px 0 8px 8px;
	border-radius: 8px;
	background: light-dark(rgba(0, 0, 0, 0.1), rgba(255, 255, 255, 0.1));
}

.hasNotSpecifiedMentions {
	margin: 0 20px 16px 20px;
}

.scheduledAt {
	margin: 0 20px 16px 20px;
}

.showHowToUse {
	margin: 0 20px 16px 20px;
}

.cw,
.hashtags,
.text {
	display: block;
	box-sizing: border-box;
	padding: 0 24px;
	margin: 0;
	width: 100%;
	font-size: 110%;
	border: none;
	border-radius: 0;
	background: transparent;
	color: var(--MI_THEME-fg);
	font-family: inherit;

	&:focus {
		outline: none;
	}

	&:disabled {
		opacity: 0.5;
	}
}

.cwOuter {
	width: 100%;
	position: relative;
}

.cw {
	z-index: 1;
	padding-bottom: 8px;
	border-bottom: solid 0.5px var(--MI_THEME-divider);
	resize: vertical;
	min-height: 2rem;
}

.cwTextCount {
	position: absolute;
	top: 0;
	right: 2px;
	padding: 2px 6px;
	font-size: .9em;
	color: var(--MI_THEME-warn);
	border-radius: 6px;
	max-width: 100%;
	min-width: 1.6em;
	text-align: center;

	&.cwTextOver {
		color: #ff2a2a;
	}
}

.hashtags {
	z-index: 1;
	padding-top: 8px;
	padding-bottom: 8px;
	border-top: solid 0.5px var(--MI_THEME-divider);
}

.textOuter {
	width: 100%;
	position: relative;

	&.withCw {
		padding-top: 8px;
	}
}

.text {
	max-width: 100%;
	min-width: 100%;
	width: 100%;
	min-height: 90px;
	max-height: 500px;
	field-sizing: content;
}

.textCount {
	position: absolute;
	top: 0;
	right: 2px;
	padding: 4px 6px;
	font-size: .9em;
	color: var(--MI_THEME-warn);
	border-radius: 6px;
	min-width: 1.6em;
	text-align: center;

	&.textOver {
		color: #ff2a2a;
	}
}

.footer {
	display: flex;
	padding: 0 16px 16px 16px;
	font-size: 1em;
}

.footerLeft {
	flex: 1;
	display: grid;
	grid-auto-flow: row;
	grid-template-columns: repeat(auto-fill, minmax(42px, 1fr));
	grid-auto-rows: 40px;
}

.footerRight {
	flex: 0;
	margin-left: auto;
	display: grid;
	grid-auto-flow: row;
	grid-template-columns: repeat(auto-fill, minmax(42px, 1fr));
	grid-auto-rows: 40px;
	direction: rtl;
}

.footerButton {
	display: inline-block;
	padding: 0;
	margin: 0;
	font-size: 1em;
	width: auto;
	height: 100%;
	border-radius: 6px;
	transition: background-color var(--MI-dur-fast) var(--MI-ease-out), color var(--MI-dur-fast) var(--MI-ease-out), transform var(--MI-dur-instant) var(--MI-ease-out);

	&:hover {
		background: light-dark(rgba(0, 0, 0, 0.05), rgba(255, 255, 255, 0.05));
	}

	&.footerButtonActive {
		color: var(--MI_THEME-accent);
	}
}

.previewButtonActive {
	color: var(--MI_THEME-accent);
}

@container (max-width: 500px) {
	.headerRight {
		font-size: .9em;
	}

	.headerRightButtonText {
		display: none;
	}

	.visibility {
		overflow: initial;
	}

	.submit {
		margin: 8px 8px 8px 4px;
	}

	.toSpecified {
		padding: 6px 16px;
	}

	.preview {
		padding: 16px 14px 0 14px;
	}
	.cw,
	.hashtags,
	.text {
		padding: 0 16px;
	}

	.text {
		min-height: 80px;
	}

	.footer {
		padding: 0 8px 8px 8px;
	}
}

@container (max-width: 350px) {
	.footer {
		font-size: 0.9em;
	}

	.footerLeft {
		grid-template-columns: repeat(auto-fill, minmax(38px, 1fr));
	}

	.footerRight {
		grid-template-columns: repeat(auto-fill, minmax(38px, 1fr));
	}

	.headerRight {
		gap: 0;
	}

}
</style>
