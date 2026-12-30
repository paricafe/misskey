<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div
	ref="editorEl"
	role="textbox"
	aria-multiline="true"
	:aria-label="placeholder || undefined"
	:aria-placeholder="placeholder || undefined"
	:aria-disabled="disabled ? 'true' : undefined"
	:aria-readonly="readonly ? 'true' : undefined"
	:tabindex="disabled ? -1 : 0"
	:contenteditable="!disabled && !readonly"
	:data-empty="isEmpty ? 'true' : undefined"
	:data-placeholder="placeholder"
	class="_selectable"
	:class="[$style.editor, { [$style.disabled]: disabled }]"
	spellcheck="true"
	@beforeinput="onBeforeInput"
	@input="onInput"
	@keydown="onKeydown"
	@keyup="onKeyup"
	@mousedown="onMouseDown"
	@mouseup="onMouseUp"
	@click.capture="onClickCapture"
	@focus="onFocus"
	@blur="onBlur"
	@copy="onCopy"
	@cut="onCut"
	@paste="onPaste"
	@compositionstart="onCompositionStart"
	@compositionupdate="onCompositionUpdate"
	@compositionend="onCompositionEnd"
></div>
</template>

<script lang="ts">
export type PostFormEmojiEditorHandle = {
	readonly element: HTMLElement | null;
	readonly value: string;
	readonly selectionStart: number;
	readonly selectionEnd: number;
	focus: (options?: FocusOptions) => void;
	setSelectionRange: (start: number, end: number) => void;
	insertText: (text: string) => void;
	getCaretClientRect: () => { x: number; y: number } | null;
};
</script>

<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';
import { isCustomEmojiImagePath } from '@@/js/emoji-name.js';
import { customEmojis, customEmojisMap } from '@/custom-emojis.js';
import { getProxiedImageUrl, getStaticImageUrl } from '@/utility/media-proxy.js';
import { prefer } from '@/preferences.js';
import {
	EditorHistory,
	clampEditorSelection,
	getDomSelectionOffsets,
	getEditorNodeOffset,
	getEmojiEditOffset,
	resolveDomPositionFromOffset,
	serializeEditorDom,
	syncEditorDom,
	tokenizePostFormText,
} from '@/utility/post-form-emoji-editor.js';
import type { EditorSelectionRange, EditorToken } from '@/utility/post-form-emoji-editor.js';

const model = defineModel<string>({ required: true });

const props = withDefaults(defineProps<{
	disabled?: boolean;
	readonly?: boolean;
	placeholder?: string;
}>(), {
	disabled: false,
	readonly: false,
	placeholder: '',
});

const emit = defineEmits<{
	(ev: 'keydown', event: KeyboardEvent): void;
	(ev: 'keyup', event: KeyboardEvent): void;
	(ev: 'paste', event: ClipboardEvent): void;
	(ev: 'compositionupdate', event: CompositionEvent): void;
	(ev: 'compositionend', event: CompositionEvent): void;
}>();

const editorEl = useTemplateRef<HTMLDivElement>('editorEl');

const isComposing = ref(false);
const currentText = ref(model.value);
const failedEmojiUrls = new Set<string>();
const isEmpty = computed(() => currentText.value === '' && !isComposing.value);

let lastSelectionStart = 0;
let lastSelectionEnd = 0;
let cachedTokens: { text: string; tokens: EditorToken[] } | null = null;
let collapsedSelectionOnBlur = false;
let isPointerSelecting = false;
let applyingHistory = false;
let dispatchingSyntheticInput = false;
let canCoalesceNextInput = true;
const history = new EditorHistory({ text: currentText.value, start: 0, end: 0 });

const BLOCKED_FORMAT_INPUT_TYPES = new Set([
	'formatBold',
	'formatItalic',
	'formatUnderline',
	'formatStrikeThrough',
	'formatSuperscript',
	'formatSubscript',
	'formatJustifyFull',
	'formatJustifyCenter',
	'formatJustifyRight',
	'formatJustifyLeft',
	'formatIndent',
	'formatOutdent',
	'formatRemove',
	'formatSetBlockTextDirection',
	'formatSetInlineTextDirection',
	'formatBackColor',
	'formatFontColor',
	'formatFontName',
]);

function resolveEmojiUrl(name: string): string | null {
	const rawUrl = customEmojisMap.get(name)?.url ?? null;
	if (!rawUrl) return null;
	const proxied = isCustomEmojiImagePath(rawUrl)
		? rawUrl
		: getProxiedImageUrl(rawUrl, 'emoji', false, true);
	const resolved = prefer.r.disableShowingAnimatedImages.value
		? getStaticImageUrl(proxied)
		: proxied;
	if (failedEmojiUrls.has(resolved)) return null;
	return resolved;
}

function hasRenderableEmoji(name: string): boolean {
	return resolveEmojiUrl(name) != null;
}

function getTokens(): EditorToken[] {
	if (cachedTokens?.text !== currentText.value) {
		cachedTokens = {
			text: currentText.value,
			tokens: tokenizePostFormText(currentText.value, hasRenderableEmoji),
		};
	}
	return cachedTokens.tokens;
}

function isEditorFocused(): boolean {
	const el = editorEl.value;
	if (!el) return false;
	const active = window.document.activeElement;
	return active === el || (active != null && el.contains(active));
}

function captureSelection(): void {
	const el = editorEl.value;
	if (!el || isComposing.value) return;
	const offsets = getDomSelectionOffsets(el, window.getSelection());
	if (offsets) {
		lastSelectionStart = offsets.start;
		lastSelectionEnd = offsets.end;
		if (
			isEditorFocused()
			&& !isPointerSelecting
			&& getTokens().some(token => token.type === 'emoji')
			&& serializeEditorDom(el) === currentText.value.replace(/\r\n?/g, '\n')
		) {
			reconcileDom(true);
		}
	}
}

function getCurrentSelection(): EditorSelectionRange {
	const el = editorEl.value;
	if (el && isEditorFocused()) {
		const offsets = getDomSelectionOffsets(el, window.getSelection());
		if (offsets) {
			lastSelectionStart = offsets.start;
			lastSelectionEnd = offsets.end;
			return offsets;
		}
	}
	return clampEditorSelection(lastSelectionStart, lastSelectionEnd, currentText.value.length);
}

function getLiveOrSavedSelection(): EditorSelectionRange {
	const el = editorEl.value;
	if (el) {
		const offsets = getDomSelectionOffsets(el, window.getSelection());
		if (offsets) {
			return offsets;
		}
	}
	return clampEditorSelection(lastSelectionStart, lastSelectionEnd, currentText.value.length);
}

function dispatchSyntheticInput(): void {
	const el = editorEl.value;
	if (!el) return;
	dispatchingSyntheticInput = true;
	try {
		el.dispatchEvent(new Event('input', { bubbles: true }));
	} finally {
		dispatchingSyntheticInput = false;
	}
}

function applyDomSelection(start: number, end: number): void {
	const el = editorEl.value;
	if (!el) return;
	const clamped = clampEditorSelection(start, end, currentText.value.length);
	lastSelectionStart = clamped.start;
	lastSelectionEnd = clamped.end;

	const selection = window.getSelection();
	if (!selection) return;

	const startPos = resolveDomPositionFromOffset(el, clamped.start);
	const endPos = clamped.start === clamped.end
		? startPos
		: resolveDomPositionFromOffset(el, clamped.end);

	const range = window.document.createRange();
	range.setStart(startPos.node, startPos.offset);
	range.setEnd(endPos.node, endPos.offset);
	selection.removeAllRanges();
	selection.addRange(range);
}

function handleEmojiImageError(_emojiName: string, url: string): void {
	if (failedEmojiUrls.has(url)) return;
	failedEmojiUrls.add(url);
	cachedTokens = null;
	if (!isComposing.value) {
		reconcileDom(isEditorFocused());
	}
}

function reconcileDom(restoreSelection: boolean, overrideSelection?: EditorSelectionRange): boolean {
	const el = editorEl.value;
	if (!el || isComposing.value) return false;

	const tokens = getTokens();
	const activeSelection = restoreSelection && !props.disabled && !props.readonly
		? (overrideSelection ?? getCurrentSelection())
		: null;
	const changed = syncEditorDom(
		el,
		tokens,
		activeSelection,
		resolveEmojiUrl,
		handleEmojiImageError,
	);

	if (activeSelection && (changed || overrideSelection)) {
		applyDomSelection(activeSelection.start, activeSelection.end);
	}
	return changed;
}

function ensureDomSynced(): void {
	const el = editorEl.value;
	if (!el || isComposing.value) return;
	if (serializeEditorDom(el) !== currentText.value.replace(/\r\n?/g, '\n')) {
		reconcileDom(false);
	}
}

function commitLocalText(nextText: string): void {
	currentText.value = nextText;
	model.value = nextText;
}

function replaceTextRange(start: number, end: number, inserted: string, options?: { dispatchInput?: boolean; coalesceHistory?: boolean }): void {
	const prevText = currentText.value;
	const clamped = clampEditorSelection(start, end, prevText.length);
	const nextText = prevText.slice(0, clamped.start) + inserted + prevText.slice(clamped.end);
	const nextCaret = clamped.start + inserted.length;

	history.push({ text: prevText, start: clamped.start, end: clamped.end });
	commitLocalText(nextText);

	lastSelectionStart = nextCaret;
	lastSelectionEnd = nextCaret;
	history.push({ text: nextText, start: nextCaret, end: nextCaret }, { coalesce: options?.coalesceHistory });

	reconcileDom(isEditorFocused(), { start: nextCaret, end: nextCaret });

	if (options?.dispatchInput) {
		dispatchSyntheticInput();
	}
}

function performUndo(): void {
	const snapshot = history.undo();
	if (!snapshot) return;
	applyingHistory = true;
	commitLocalText(snapshot.text);
	lastSelectionStart = snapshot.start;
	lastSelectionEnd = snapshot.end;
	reconcileDom(true, { start: snapshot.start, end: snapshot.end });
	applyingHistory = false;
	dispatchSyntheticInput();
}

function performRedo(): void {
	const snapshot = history.redo();
	if (!snapshot) return;
	applyingHistory = true;
	commitLocalText(snapshot.text);
	lastSelectionStart = snapshot.start;
	lastSelectionEnd = snapshot.end;
	reconcileDom(true, { start: snapshot.start, end: snapshot.end });
	applyingHistory = false;
	dispatchSyntheticInput();
}

function onBeforeInput(ev: InputEvent): void {
	if (props.disabled || props.readonly) {
		ev.preventDefault();
		return;
	}

	if (isComposing.value) return;

	if (ev.inputType === 'historyUndo') {
		ev.preventDefault();
		performUndo();
		return;
	}

	if (ev.inputType === 'historyRedo') {
		ev.preventDefault();
		performRedo();
		return;
	}

	if (BLOCKED_FORMAT_INPUT_TYPES.has(ev.inputType)) {
		ev.preventDefault();
		return;
	}

	if (ev.inputType === 'insertParagraph' || ev.inputType === 'insertLineBreak') {
		ev.preventDefault();
		const sel = getCurrentSelection();
		replaceTextRange(sel.start, sel.end, '\n', { dispatchInput: true });
		return;
	}

	const sel = getCurrentSelection();
	const isSingleStepType = ev.inputType === 'insertText'
		|| ev.inputType === 'deleteContentBackward'
		|| ev.inputType === 'deleteContentForward';
	canCoalesceNextInput = isSingleStepType && sel.start === sel.end;
}

function syncFromDomInput(coalesceHistory: boolean): void {
	const el = editorEl.value;
	if (!el || isComposing.value) return;

	const nextText = serializeEditorDom(el);
	const sel = getDomSelectionOffsets(el, window.getSelection()) ?? clampEditorSelection(lastSelectionStart, lastSelectionEnd, nextText.length);
	lastSelectionStart = sel.start;
	lastSelectionEnd = sel.end;

	if (nextText !== currentText.value) {
		commitLocalText(nextText);
		if (!applyingHistory) {
			history.push({ text: nextText, start: sel.start, end: sel.end }, { coalesce: coalesceHistory });
		}
	}

	reconcileDom(isEditorFocused(), sel);
}

function onInput(): void {
	if (dispatchingSyntheticInput) return;
	if (props.disabled || props.readonly) return;
	if (isComposing.value) return;
	const coalesce = canCoalesceNextInput;
	canCoalesceNextInput = true;
	syncFromDomInput(coalesce);
}

function onKeydown(ev: KeyboardEvent): void {
	if (props.disabled) return;
	if (!props.readonly && !ev.isComposing && ev.keyCode !== 229 && !isComposing.value) {
		const mod = ev.ctrlKey || ev.metaKey;
		if (mod && !ev.altKey) {
			const key = ev.key.toLowerCase();
			if (key === 'z') {
				ev.preventDefault();
				if (ev.shiftKey) {
					performRedo();
				} else {
					performUndo();
				}
				return;
			}
			if (key === 'y' && ev.ctrlKey && !ev.metaKey) {
				ev.preventDefault();
				performRedo();
				return;
			}
		}
	}

	emit('keydown', ev);
}

function onKeyup(ev: KeyboardEvent): void {
	if (props.disabled) return;
	captureSelection();
	emit('keyup', ev);
}

function onCopy(ev: ClipboardEvent): void {
	const sel = getLiveOrSavedSelection();
	if (sel.start === sel.end) return;
	if (!ev.clipboardData) return;
	ev.preventDefault();
	ev.clipboardData.setData('text/plain', currentText.value.slice(sel.start, sel.end));
}

function onCut(ev: ClipboardEvent): void {
	const sel = getLiveOrSavedSelection();
	if (sel.start === sel.end) return;
	if (!ev.clipboardData) return;
	ev.preventDefault();
	ev.clipboardData.setData('text/plain', currentText.value.slice(sel.start, sel.end));
	if (props.disabled || props.readonly) return;
	replaceTextRange(sel.start, sel.end, '', { dispatchInput: true });
}

function onPaste(ev: ClipboardEvent): void {
	if (props.disabled || props.readonly) {
		ev.preventDefault();
		return;
	}
	captureSelection();
	emit('paste', ev);
	if (ev.defaultPrevented) return;
	if (!ev.clipboardData) return;

	ev.preventDefault();
	const pastedText = ev.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
	if (pastedText.length === 0) return;
	const sel = getCurrentSelection();
	replaceTextRange(sel.start, sel.end, pastedText, { dispatchInput: true });
}

function onCompositionStart(): void {
	isComposing.value = true;
}

function onCompositionUpdate(ev: CompositionEvent): void {
	isComposing.value = true;
	emit('compositionupdate', ev);
}

function onCompositionEnd(ev: CompositionEvent): void {
	isComposing.value = false;
	emit('compositionend', ev);
	syncFromDomInput(false);
	dispatchSyntheticInput();
}

function onMouseDown(ev: MouseEvent): void {
	collapsedSelectionOnBlur = false;
	const target = ev.target instanceof Element ? ev.target : null;
	if (!props.disabled && !props.readonly && !isComposing.value && target?.closest('img[data-emoji]')) {
		isPointerSelecting = false;
		ev.preventDefault();
		return;
	}
	isPointerSelecting = ev.button === 0 && (ev.buttons & 1) === 1;
}

function onMouseUp(): void {
	isPointerSelecting = false;
	captureSelection();
}

function onClickCapture(ev: MouseEvent): void {
	if (props.disabled || props.readonly || isComposing.value) return;
	const el = editorEl.value;
	if (!el) return;
	const target = ev.target instanceof Element ? ev.target : null;
	const img = target?.closest<HTMLImageElement>('img[data-emoji]');
	if (!img || img.parentElement !== el || !img.dataset.emoji) return;
	ev.preventDefault();
	ev.stopPropagation();
	isPointerSelecting = false;
	collapsedSelectionOnBlur = false;
	const offset = getEditorNodeOffset(el, img);
	if (offset == null) return;
	const caret = offset + getEmojiEditOffset(img.dataset.emoji);
	el.focus({ preventScroll: true });
	setSelectionRange(caret, caret);
}

function onFocus(): void {
	if (collapsedSelectionOnBlur) {
		collapsedSelectionOnBlur = false;
		reconcileDom(true, { start: lastSelectionStart, end: lastSelectionEnd });
		return;
	}
	captureSelection();
}

function onBlur(): void {
	isPointerSelecting = false;
	const el = editorEl.value;
	if (!el || isComposing.value) return;
	const selection = window.getSelection();
	const offsets = getDomSelectionOffsets(el, selection);
	if (offsets) {
		lastSelectionStart = offsets.start;
		lastSelectionEnd = offsets.end;
	}
	const hadRangeInEditor = Boolean(
		selection
		&& selection.rangeCount > 0
		&& el.contains(selection.getRangeAt(0).startContainer),
	);
	const changed = reconcileDom(false);
	collapsedSelectionOnBlur = changed && hadRangeInEditor;
}

function clearPointerSelecting(): void {
	isPointerSelecting = false;
}

function onDocumentSelectionChange(): void {
	if (isEditorFocused()) {
		captureSelection();
	}
}

watch(model, (nextVal) => {
	if (nextVal === currentText.value) return;
	const prevVal = currentText.value;
	currentText.value = nextVal;
	const clamped = clampEditorSelection(lastSelectionStart, lastSelectionEnd, nextVal.length);
	lastSelectionStart = clamped.start;
	lastSelectionEnd = clamped.end;

	if (!applyingHistory && prevVal !== nextVal) {
		history.push({ text: nextVal, start: clamped.start, end: clamped.end });
	}
	reconcileDom(isEditorFocused());
});

watch(customEmojis, () => {
	failedEmojiUrls.clear();
	cachedTokens = null;
	reconcileDom(isEditorFocused());
});

watch(prefer.r.disableShowingAnimatedImages, () => {
	failedEmojiUrls.clear();
	cachedTokens = null;
	reconcileDom(isEditorFocused());
});

watch(() => props.disabled || props.readonly, (inactive) => {
	if (inactive) {
		isPointerSelecting = false;
		reconcileDom(false);
	}
});

onMounted(() => {
	reconcileDom(false);
	window.document.addEventListener('selectionchange', onDocumentSelectionChange);
	window.addEventListener('mouseup', clearPointerSelecting, true);
	window.addEventListener('pointerup', clearPointerSelecting, true);
	window.addEventListener('pointercancel', clearPointerSelecting, true);
});

onBeforeUnmount(() => {
	window.document.removeEventListener('selectionchange', onDocumentSelectionChange);
	window.removeEventListener('mouseup', clearPointerSelecting, true);
	window.removeEventListener('pointerup', clearPointerSelecting, true);
	window.removeEventListener('pointercancel', clearPointerSelecting, true);
});

function focus(options?: FocusOptions): void {
	if (props.disabled) return;
	editorEl.value?.focus(options ?? { preventScroll: true });
}

function setSelectionRange(start: number, end: number): void {
	ensureDomSynced();
	collapsedSelectionOnBlur = false;
	const clamped = clampEditorSelection(start, end, currentText.value.length);
	lastSelectionStart = clamped.start;
	lastSelectionEnd = clamped.end;
	history.push({ text: currentText.value, start: clamped.start, end: clamped.end });
	if (editorEl.value && isEditorFocused()) {
		reconcileDom(true, clamped);
	}
}

function insertText(inserted: string): void {
	if (props.disabled || props.readonly) return;
	ensureDomSynced();
	collapsedSelectionOnBlur = false;
	const sel = getCurrentSelection();
	const normalized = inserted.replace(/\r\n?/g, '\n');
	const nextCaret = sel.start + normalized.length;
	replaceTextRange(sel.start, sel.end, normalized, { dispatchInput: true });
	editorEl.value?.focus({ preventScroll: true });
	if (editorEl.value && isEditorFocused()) {
		reconcileDom(true, { start: nextCaret, end: nextCaret });
	}
}

function getCaretClientRect(): { x: number; y: number } | null {
	const el = editorEl.value;
	if (!el) return null;

	const selection = window.getSelection();
	if (selection && selection.rangeCount > 0) {
		const range = selection.getRangeAt(0);
		if (el.contains(range.startContainer)) {
			const collapsed = range.cloneRange();
			collapsed.collapse(true);
			const rects = collapsed.getClientRects();
			if (rects.length > 0) {
				const rect = rects[0];
				if (rect.width > 0 || rect.height > 0 || rect.left > 0 || rect.top > 0) {
					return { x: rect.left, y: rect.top };
				}
			}
			const bounding = collapsed.getBoundingClientRect();
			if (bounding.width > 0 || bounding.height > 0 || bounding.left > 0 || bounding.top > 0) {
				return { x: bounding.left, y: bounding.top };
			}
			if (collapsed.startContainer === el && collapsed.startOffset > 0) {
				const prevNode = el.childNodes[collapsed.startOffset - 1];
				if (prevNode && prevNode.nodeType === Node.ELEMENT_NODE) {
					const prevRect = (prevNode as HTMLElement).getBoundingClientRect();
					if (prevRect.width > 0 || prevRect.height > 0) {
						return { x: prevRect.right, y: prevRect.top };
					}
				}
			}
		}
	}

	const elRect = el.getBoundingClientRect();
	const computedStyle = window.getComputedStyle(el);
	const paddingLeft = Number.parseFloat(computedStyle.paddingLeft) || 0;
	const paddingTop = Number.parseFloat(computedStyle.paddingTop) || 0;
	return {
		x: elRect.left + paddingLeft,
		y: elRect.top + paddingTop,
	};
}

defineExpose<PostFormEmojiEditorHandle>({
	get element() {
		return editorEl.value;
	},
	get value() {
		return currentText.value;
	},
	get selectionStart() {
		return getCurrentSelection().start;
	},
	get selectionEnd() {
		return getCurrentSelection().end;
	},
	focus,
	setSelectionRange,
	insertText,
	getCaretClientRect,
});
</script>

<style lang="scss" module>
.editor {
	position: relative;
	white-space: pre-wrap;
	overflow-wrap: anywhere;
	word-break: break-word;
	overflow-y: auto;
	line-height: 1.5;
	cursor: text;

	&[data-empty='true']::before {
		content: attr(data-placeholder);
		position: absolute;
		inset: 0;
		padding: inherit;
		color: color-mix(in srgb, var(--MI_THEME-fg) 45%, transparent);
		pointer-events: none;
		white-space: pre-wrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	&.disabled {
		opacity: 0.5;
		pointer-events: none;
	}

	img[data-emoji] {
		display: inline-block;
		height: 1.25em;
		max-height: 1.25em;
		width: auto;
		max-width: 100%;
		vertical-align: -0.25em;
		margin: 0 0.05em;
		object-fit: contain;
		cursor: pointer;
		-webkit-user-drag: none;
	}
}
</style>
