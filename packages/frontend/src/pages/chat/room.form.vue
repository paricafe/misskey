<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div
	:class="$style.root"
	@dragover.stop="onDragover"
	@drop.stop="onDrop"
>
	<textarea
		ref="textareaEl"
		v-model="text"
		:class="$style.textarea"
		class="_acrylic"
		:placeholder="i18n.ts.inputMessageHere"
		:disabled="disabled"
		:readonly="textareaReadOnly"
		@keydown="onKeydown"
		@paste="onPaste"
	></textarea>
	<footer :class="$style.footer">
		<div v-if="file" :class="$style.file" @click="file = null">{{ file.name }}</div>
		<div :class="$style.buttons">
			<button class="_button" :class="$style.button" :disabled="disabled" @click="chooseFile"><i class="ti ti-photo-plus"></i></button>
			<button class="_button" :class="$style.button" :disabled="disabled" @click="insertEmoji"><i class="ti ti-mood-happy"></i></button>
			<button class="_button" :class="[$style.button, $style.send]" :disabled="disabled || !canSend || sending" :title="i18n.ts.send" @click="send">
				<template v-if="!sending"><i class="ti ti-send"></i></template><template v-if="sending"><MkLoading :em="true"/></template>
			</button>
		</div>
	</footer>
	<input ref="fileEl" style="display: none;" type="file" @change="onChangeFile"/>
</div>
</template>

<script lang="ts" setup>
import { onMounted, watch, ref, shallowRef, computed, nextTick, readonly, onBeforeUnmount } from 'vue';
import * as Misskey from 'misskey-js';
import type { NormalizedChatMessage } from '@/utility/unified-chat.js';
import { formatTimeString } from '@/utility/format-time-string.js';
import { selectFile } from '@/utility/drive.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { miLocalStorage } from '@/local-storage.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { prefer } from '@/preferences.js';
import { Autocomplete } from '@/utility/autocomplete.js';
import { emojiPicker } from '@/utility/emoji-picker.js';
import { checkDragDataType, getDragData } from '@/drag-and-drop.js';
import { ensureSignin } from '@/i.js';
import { createSubmissionIdempotencyTracker, isIdempotencyKeyTerminalError } from '@@/js/network.js';
import {
	formatFederatedDirectMessageText,
	formatGroupDirectMessageText,
	getDirectMessageTransport,
	noteToUnifiedMessage,
	
} from '@/utility/unified-chat.js';

const $i = ensureSignin();
const submissionIdempotency = createSubmissionIdempotencyTracker();

const props = defineProps<{
	user?: Misskey.entities.UserDetailed | null;
	room?: Misskey.entities.ChatRoom | null;
	directPeers?: Misskey.entities.UserLite[];
	latestDirectNoteId?: string | null;
	disabled?: boolean;
}>();

const emit = defineEmits<{
	(ev: 'sent', message: NormalizedChatMessage): void;
}>();

const textareaEl = shallowRef<HTMLTextAreaElement>();
const fileEl = shallowRef<HTMLInputElement>();

const text = ref<string>('');
const file = ref<Misskey.entities.DriveFile | null>(null);
const sending = ref(false);
const textareaReadOnly = ref(false);
let autocompleteInstance: Autocomplete | null = null;

const canSend = computed(() => (text.value != null && text.value !== '') || file.value != null);

function getDraftKey() {
	if (props.directPeers && props.directPeers.length >= 2) {
		return 'direct:' + props.directPeers.map(u => u.id).sort().join(',');
	}
	return props.user ? 'user:' + props.user.id : 'room:' + props.room?.id;
}

watch([text, file], () => {
	submissionIdempotency.reset();
	saveDraft();
});

async function onPaste(ev: ClipboardEvent) {
	if (!ev.clipboardData) return;

	const pastedFileName = 'yyyy-MM-dd HH-mm-ss [{{number}}]';

	const clipboardData = ev.clipboardData;
	const items = clipboardData.items;

	if (items.length === 1) {
		if (items[0].kind === 'file') {
			const pastedFile = items[0].getAsFile();
			if (!pastedFile) return;
			const lio = pastedFile.name.lastIndexOf('.');
			const ext = lio >= 0 ? pastedFile.name.slice(lio) : '';
			const formattedName = formatTimeString(new Date(pastedFile.lastModified), pastedFileName).replace(/{{number}}/g, '1') + ext;
			const renamedFile = new File([pastedFile], formattedName, { type: pastedFile.type });
			os.launchUploader([renamedFile], { multiple: false }).then(driveFiles => {
				file.value = driveFiles[0];
			});
		}
	} else {
		if (items[0].kind === 'file') {
			os.alert({
				type: 'error',
				text: i18n.ts.onlyOneFileCanBeAttached,
			});
		}
	}
}

function onDragover(ev: DragEvent) {
	if (!ev.dataTransfer) return;

	const isFile = ev.dataTransfer.items[0].kind === 'file';
	if (isFile || checkDragDataType(ev, ['driveFiles'])) {
		ev.preventDefault();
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

function onDrop(ev: DragEvent): void {
	if (!ev.dataTransfer) return;

	if (ev.dataTransfer.files.length === 1) {
		ev.preventDefault();
		os.launchUploader([Array.from(ev.dataTransfer.files)[0]], { multiple: false });
		return;
	} else if (ev.dataTransfer.files.length > 1) {
		ev.preventDefault();
		os.alert({
			type: 'error',
			text: i18n.ts.onlyOneFileCanBeAttached,
		});
		return;
	}

	{
		const droppedData = getDragData(ev, 'driveFiles');
		if (droppedData != null) {
			file.value = droppedData[0];
			ev.preventDefault();
		}
	}
}

function onKeydown(ev: KeyboardEvent) {
	if (ev.isComposing || ev.key === 'Process' || ev.keyCode === 229) return;
	if (ev.key === 'Enter') {
		if (prefer.s['chat.sendOnEnter']) {
			if (!(ev.ctrlKey || ev.metaKey || ev.shiftKey)) {
				send();
			}
		} else {
			if ((ev.ctrlKey || ev.metaKey)) {
				send();
			}
		}
	}
}

function chooseFile(ev: PointerEvent) {
	selectFile({
		anchorElement: ev.currentTarget ?? ev.target,
		multiple: false,
		label: i18n.ts.selectFile,
	}).then(selectedFile => {
		file.value = selectedFile;
	});
}

function onChangeFile() {
	if (fileEl.value == null || fileEl.value.files == null) return;

	if (fileEl.value.files[0]) {
		os.launchUploader(Array.from(fileEl.value.files), { multiple: false }).then(driveFiles => {
			file.value = driveFiles[0];
		});
	}
}

function send() {
	if (props.disabled || !canSend.value || sending.value) return;

	sending.value = true;
	const isDirectGroup = (props.directPeers?.length ?? 0) >= 2;
	const useFederatedDirect = isDirectGroup || (
		props.user != null && (
			getDirectMessageTransport(props.user) === 'federated'
			|| $i.policies.chatAvailability !== 'available'
		)
	);

	if (useFederatedDirect) {
		const peers = isDirectGroup ? props.directPeers! : [props.user!];
		const peersMap = new Map<string, Misskey.entities.UserLite>(peers.map(u => [u.id, u]));
		const intentPayload = {
			visibility: 'specified' as const,
			visibleUserIds: peers.map(u => u.id),
			localOnly: peers.every(u => u.host == null),
			text: isDirectGroup
				? formatGroupDirectMessageText(text.value, peers)
				: formatFederatedDirectMessageText(text.value, props.user!),
			fileIds: file.value ? [file.value.id] : undefined,
		};
		const { payload, idempotencyKey } = submissionIdempotency.resolveSubmission(
			'notes/create',
			{ ...intentPayload, replyId: props.latestDirectNoteId ?? undefined },
			$i.id,
			intentPayload,
		);
		misskeyApi('notes/create', payload, undefined, undefined, { idempotencyKey }).then(({ createdNote }) => {
			submissionIdempotency.reset();
			emit('sent', noteToUnifiedMessage(createdNote, $i, isDirectGroup ? peersMap : props.user!));
			clear();
		}).catch(err => {
			if (isIdempotencyKeyTerminalError(err)) {
				submissionIdempotency.reset();
			}
			console.error(err);
			os.alert({
				type: 'error',
				text: (err as { message?: string } | null)?.message || i18n.ts.somethingHappened,
			});
		}).finally(() => {
			sending.value = false;
		});
	} else if (props.user) {
		const payload = {
			toUserId: props.user.id,
			text: text.value ? text.value : undefined,
			fileId: file.value ? file.value.id : undefined,
		};
		const idempotencyKey = submissionIdempotency.resolveKey('chat/messages/create-to-user', payload, $i.id);
		misskeyApi('chat/messages/create-to-user', payload, undefined, undefined, { idempotencyKey }).then(() => {
			submissionIdempotency.reset();
			clear();
		}).catch(err => {
			if (isIdempotencyKeyTerminalError(err)) {
				submissionIdempotency.reset();
			}
			console.error(err);
			os.alert({
				type: 'error',
				text: (err as { message?: string } | null)?.message || i18n.ts.somethingHappened,
			});
		}).finally(() => {
			sending.value = false;
		});
	} else if (props.room) {
		const payload = {
			toRoomId: props.room.id,
			text: text.value ? text.value : undefined,
			fileId: file.value ? file.value.id : undefined,
		};
		const idempotencyKey = submissionIdempotency.resolveKey('chat/messages/create-to-room', payload, $i.id);
		misskeyApi('chat/messages/create-to-room', payload, undefined, undefined, { idempotencyKey }).then(() => {
			submissionIdempotency.reset();
			clear();
		}).catch(err => {
			if (isIdempotencyKeyTerminalError(err)) {
				submissionIdempotency.reset();
			}
			console.error(err);
			os.alert({
				type: 'error',
				text: (err as { message?: string } | null)?.message || i18n.ts.somethingHappened,
			});
		}).finally(() => {
			sending.value = false;
		});
	} else {
		sending.value = false;
	}
}

function clear() {
	submissionIdempotency.reset();
	text.value = '';
	file.value = null;
	deleteDraft();
}

function saveDraft() {
	const drafts = JSON.parse(miLocalStorage.getItem('chatMessageDrafts') || '{}');

	drafts[getDraftKey()] = {
		updatedAt: new Date(),
		data: {
			text: text.value,
			file: file.value,
		},
	};

	miLocalStorage.setItem('chatMessageDrafts', JSON.stringify(drafts));
}

function deleteDraft() {
	const drafts = JSON.parse(miLocalStorage.getItem('chatMessageDrafts') || '{}');

	delete drafts[getDraftKey()];

	miLocalStorage.setItem('chatMessageDrafts', JSON.stringify(drafts));
}

async function insertEmoji(ev: MouseEvent) {
	textareaReadOnly.value = true;
	const target = ev.currentTarget ?? ev.target;
	if (target == null) return;

	let pos = textareaEl.value?.selectionStart ?? 0;
	let posEnd = textareaEl.value?.selectionEnd ?? text.value.length;
	emojiPicker.show(
		target as HTMLElement,
		emoji => {
			const textBefore = text.value.substring(0, pos);
			const textAfter = text.value.substring(posEnd);
			text.value = textBefore + emoji + textAfter;
			pos += emoji.length;
			posEnd += emoji.length;
		},
		() => {
			textareaReadOnly.value = false;
			nextTick(() => focus());
		},
	);
}

onMounted(() => {
	if (textareaEl.value != null) {
		autocompleteInstance = new Autocomplete(textareaEl.value, text);
	}

	const draft = JSON.parse(miLocalStorage.getItem('chatMessageDrafts') || '{}')[getDraftKey()];
	if (draft) {
		text.value = draft.data.text;
		file.value = draft.data.file;
	}
});

onBeforeUnmount(() => {
	if (autocompleteInstance) {
		autocompleteInstance.detach();
		autocompleteInstance = null;
	}
});
</script>

<style lang="scss" module>
.root {
	position: relative;
	border-bottom: none;
	border-radius: 14px 14px 0 0;
	overflow: clip;
}

.textarea {
	cursor: auto;
	display: block;
	width: 100%;
	min-width: 100%;
	max-width: 100%;
	min-height: 80px;
	margin: 0;
	padding: 16px 16px 0 16px;
	resize: none;
	font-size: 1em;
	font-family: inherit;
	outline: none;
	border: none;
	border-radius: 0;
	box-shadow: none;
	box-sizing: border-box;
	color: var(--MI_THEME-fg);
	field-sizing: content;
}

.footer {
	position: sticky;
	bottom: 0;
	background: var(--MI_THEME-panel);
}

.file {
	padding: 8px;
	cursor: pointer;
}

.buttons {
	display: flex;
}

.button {
	height: 50px;
	aspect-ratio: 1;

	&:hover {
		color: var(--MI_THEME-accent);
	}
}
.send {
	margin-left: auto;
	color: var(--MI_THEME-accent);
}
</style>
