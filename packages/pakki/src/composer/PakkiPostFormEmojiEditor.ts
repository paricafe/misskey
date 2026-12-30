/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	forwardRef,
	useCallback,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useRef,
	useState,
} from 'react';
import { createPortal } from 'react-dom';
import { isCustomEmojiImagePath } from '@@/js/emoji-name.js';
import { buildPakkiCustomEmojiCatalog, usePakkiEmojiPickerRuntime } from '../emoji/emoji-catalog.js';
import { PakkiMfm } from '../mfm/PakkiMfm.js';
import { usePakkiMfmContext } from '../mfm/mfm-context.js';
import { cx, h } from '../shell/h.js';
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
} from './post-form-emoji-editor.js';
import { getMfmEditOffset, normalizeTypedMfmSpaces } from './post-form-mfm.js';
import styles from './pakki-post-form-emoji-editor.module.scss';
import type { EditorSelectionRange, EditorToken } from './post-form-emoji-editor.js';
import type {
	CSSProperties,
	FocusEventHandler,
	MouseEvent as ReactMouseEvent,
	ReactPortal,
	ClipboardEvent as ReactClipboardEvent,
	CompositionEvent as ReactCompositionEvent,
	KeyboardEvent as ReactKeyboardEvent,
} from 'react';

export type PakkiPostFormEmojiEditorHandle = {
	readonly element: HTMLElement | null;
	readonly value: string;
	readonly selectionStart: number;
	readonly selectionEnd: number;
	focus: (options?: FocusOptions) => void;
	setSelectionRange: (start: number, end: number) => void;
	insertText: (text: string) => void;
	insertTextAtCaret: (text: string) => void;
	getCaretClientRect: () => { x: number; y: number } | null;
};

export type PakkiPostFormEmojiEditorProps = {
	value: string;
	onChange?: (nextText: string) => void;
	disabled?: boolean;
	readonly?: boolean;
	placeholder?: string;
	className?: string;
	style?: CSSProperties;
	dataTestId?: string;
	ariaLabel?: string;
	quickCompose?: boolean;
	onFocus?: FocusEventHandler<HTMLDivElement>;
	onKeyDown?: (ev: ReactKeyboardEvent<HTMLDivElement>) => void;
	onKeyUp?: (ev: ReactKeyboardEvent<HTMLDivElement>) => void;
	onPaste?: (ev: ReactClipboardEvent<HTMLDivElement>) => void;
	onCompositionStart?: (ev: ReactCompositionEvent<HTMLDivElement>) => void;
	onCompositionUpdate?: (ev: ReactCompositionEvent<HTMLDivElement>) => void;
	onCompositionEnd?: (ev: ReactCompositionEvent<HTMLDivElement>) => void;
	onImeTextLengthChange?: (length: number) => void;
};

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

export const PakkiPostFormEmojiEditor = forwardRef<PakkiPostFormEmojiEditorHandle, PakkiPostFormEmojiEditorProps>(({
	value,
	onChange,
	disabled = false,
	readonly = false,
	placeholder = '',
	className,
	style,
	dataTestId,
	ariaLabel,
	quickCompose,
	onFocus,
	onKeyDown,
	onKeyUp,
	onPaste,
	onCompositionStart,
	onCompositionUpdate,
	onCompositionEnd,
	onImeTextLengthChange,
}, ref) => {
	const emojiRuntime = usePakkiEmojiPickerRuntime();
	const mfmCtx = usePakkiMfmContext();

	const tokensRef = useRef<{ text: string; hasEmoji: (name: string) => boolean; tokens: EditorToken[] } | null>(null);
	const portals = useRef(new Map<HTMLElement, ReactPortal>());
	const [formats, setFormats] = useState<ReactPortal[]>([]);
	const portalId = useRef(0);
	const editorElRef = useRef<HTMLDivElement | null>(null);
	const [isComposing, setIsComposing] = useState(false);
	const isComposingRef = useRef(false);
	const currentTextRef = useRef(value);
	const domSyncedStateRef = useRef<{ text: string; reconcile: unknown } | null>(null);
	const failedEmojiUrlsRef = useRef<Set<string>>(new Set());
	const lastSelectionStartRef = useRef(0);
	const lastSelectionEndRef = useRef(0);
	const collapsedSelectionOnBlurRef = useRef(false);
	const isPointerSelectingRef = useRef(false);
	const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);
	const applyingHistoryRef = useRef(false);
	const dispatchingSyntheticInputRef = useRef(false);
	const canCoalesceNextInputRef = useRef(true);
	const historyRef = useRef<EditorHistory>(new EditorHistory({ text: value, start: 0, end: 0 }));

	const disableAnimatedImages = Boolean(mfmCtx?.disableShowingAnimatedImages);

	const resolveEmojiUrl = useCallback((name: string): string | null => {
		const rawUrl = buildPakkiCustomEmojiCatalog(emojiRuntime.customEmojis).customEmojisMap.get(name)?.url ?? mfmCtx?.getLocalCustomEmojiUrl?.(name) ?? null;
		if (!rawUrl) return null;
		const proxied = isCustomEmojiImagePath(rawUrl)
			? rawUrl
			: mfmCtx?.getProxiedImageUrl
				? mfmCtx.getProxiedImageUrl(rawUrl, 'emoji', false, true)
				: rawUrl;
		const resolved = disableAnimatedImages && mfmCtx?.getStaticImageUrl
			? mfmCtx.getStaticImageUrl(proxied)
			: proxied;
		if (failedEmojiUrlsRef.current.has(resolved)) return null;
		return resolved;
	}, [emojiRuntime.customEmojis, disableAnimatedImages, mfmCtx]);

	const hasRenderableEmoji = useCallback((name: string): boolean => {
		return resolveEmojiUrl(name) != null;
	}, [resolveEmojiUrl]);

	const isEditorFocused = useCallback((): boolean => {
		const el = editorElRef.current;
		if (!el || typeof window === 'undefined') return false;
		const active = window.document.activeElement;
		return active === el || (active != null && el.contains(active));
	}, []);

	const reconcileDomRef = useRef<(restoreSelection: boolean, overrideSelection?: EditorSelectionRange) => boolean>(() => false);

	const captureSelection = useCallback((): void => {
		const el = editorElRef.current;
		if (!el || isComposingRef.current || typeof window === 'undefined') return;
		const offsets = getDomSelectionOffsets(el, window.getSelection());
		if (offsets) {
			lastSelectionStartRef.current = offsets.start;
			lastSelectionEndRef.current = offsets.end;
			if (
				isEditorFocused()
				&& !isPointerSelectingRef.current
				&& tokensRef.current?.tokens.some(token => token.type === 'mfm' || token.type === 'emoji')
				&& serializeEditorDom(el) === currentTextRef.current.replace(/\r\n?/g, '\n')
			) {
				reconcileDomRef.current(true);
			}
		}
	}, [isEditorFocused]);

	const getCurrentSelection = useCallback((): { start: number; end: number } => {
		const el = editorElRef.current;
		if (el && isEditorFocused() && typeof window !== 'undefined') {
			const offsets = getDomSelectionOffsets(el, window.getSelection());
			if (offsets) {
				lastSelectionStartRef.current = offsets.start;
				lastSelectionEndRef.current = offsets.end;
				return offsets;
			}
		}
		return clampEditorSelection(
			lastSelectionStartRef.current,
			lastSelectionEndRef.current,
			currentTextRef.current.length,
		);
	}, [isEditorFocused]);

	const getLiveOrSavedSelection = useCallback((): { start: number; end: number } => {
		const el = editorElRef.current;
		if (el && typeof window !== 'undefined') {
			const offsets = getDomSelectionOffsets(el, window.getSelection());
			if (offsets) return offsets;
		}
		return clampEditorSelection(
			lastSelectionStartRef.current,
			lastSelectionEndRef.current,
			currentTextRef.current.length,
		);
	}, []);

	const applyDomSelection = useCallback((start: number, end: number): void => {
		const el = editorElRef.current;
		if (!el || typeof window === 'undefined') return;
		const clamped = clampEditorSelection(start, end, currentTextRef.current.length);
		lastSelectionStartRef.current = clamped.start;
		lastSelectionEndRef.current = clamped.end;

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
	}, []);

	const handleEmojiImageError = useCallback((_name: string, url: string): void => {
		if (failedEmojiUrlsRef.current.has(url)) return;
		failedEmojiUrlsRef.current.add(url);
		tokensRef.current = null;
		domSyncedStateRef.current = null;
		if (!isComposingRef.current) {
			reconcileDomRef.current(isEditorFocused());
		}
	}, [isEditorFocused]);

	const reconcileDom = useCallback((
		restoreSelection: boolean,
		overrideSelection?: { start: number; end: number },
	): boolean => {
		const el = editorElRef.current;
		if (!el || isComposingRef.current) return false;

		const text = currentTextRef.current;
		if (tokensRef.current?.text !== text || tokensRef.current.hasEmoji !== hasRenderableEmoji) {
			tokensRef.current = { text, hasEmoji: hasRenderableEmoji, tokens: tokenizePostFormText(text, hasRenderableEmoji) };
		}
		const selection = restoreSelection && !disabled && !readonly
			? (overrideSelection ?? getCurrentSelection())
			: null;
		const changed = syncEditorDom(el, tokensRef.current.tokens, selection, resolveEmojiUrl, handleEmojiImageError);
		const previous = portals.current;
		if (changed || Array.from(previous.keys()).some(host => host.parentNode !== el)) {
			const hosts = Array.from(el.querySelectorAll<HTMLElement>(':scope > [data-pakki-editor-mfm]'));
			if (hosts.length !== previous.size || hosts.some(host => !previous.has(host))) {
				const next = new Map<HTMLElement, ReactPortal>();
				for (const host of hosts) {
					next.set(host, previous.get(host) ?? createPortal(
						h('span', { inert: true }, h(PakkiMfm, { text: host.dataset.pakkiEditorMfm! })),
						host, String(++portalId.current),
					));
				}
				portals.current = next;
				setFormats(Array.from(next.values()));
			}
		}
		if (selection && (changed || overrideSelection)) applyDomSelection(selection.start, selection.end);
		domSyncedStateRef.current = { text, reconcile: reconcileDom };
		return changed;
	}, [applyDomSelection, disabled, getCurrentSelection, handleEmojiImageError, hasRenderableEmoji, readonly, resolveEmojiUrl]);

	reconcileDomRef.current = reconcileDom;

	const ensureDomSynced = useCallback((): void => {
		const el = editorElRef.current;
		if (!el || isComposingRef.current) return;
		if (serializeEditorDom(el) !== currentTextRef.current.replace(/\r\n?/g, '\n')) {
			reconcileDom(false);
		}
	}, [reconcileDom]);

	const dispatchSyntheticInput = useCallback((): void => {
		const el = editorElRef.current;
		if (!el) return;
		dispatchingSyntheticInputRef.current = true;
		try {
			el.dispatchEvent(new Event('input', { bubbles: true }));
		} finally {
			dispatchingSyntheticInputRef.current = false;
		}
	}, []);

	const commitLocalText = useCallback((nextText: string): void => {
		currentTextRef.current = nextText;
		onChange?.(nextText);
	}, [onChange]);

	const replaceTextRange = useCallback((
		start: number,
		end: number,
		inserted: string,
		options?: { dispatchInput?: boolean; coalesceHistory?: boolean },
	): void => {
		const prevText = currentTextRef.current;
		const clamped = clampEditorSelection(start, end, prevText.length);
		const nextText = prevText.slice(0, clamped.start) + inserted + prevText.slice(clamped.end);
		const nextCaret = clamped.start + inserted.length;

		historyRef.current.push({ text: prevText, start: clamped.start, end: clamped.end });
		commitLocalText(nextText);

		lastSelectionStartRef.current = nextCaret;
		lastSelectionEndRef.current = nextCaret;
		historyRef.current.push(
			{ text: nextText, start: nextCaret, end: nextCaret },
			{ coalesce: options?.coalesceHistory },
		);

		reconcileDom(isEditorFocused(), { start: nextCaret, end: nextCaret });

		if (options?.dispatchInput) {
			dispatchSyntheticInput();
		}
	}, [commitLocalText, dispatchSyntheticInput, isEditorFocused, reconcileDom]);

	const performUndo = useCallback((): void => {
		const snapshot = historyRef.current.undo();
		if (!snapshot) return;
		applyingHistoryRef.current = true;
		commitLocalText(snapshot.text);
		lastSelectionStartRef.current = snapshot.start;
		lastSelectionEndRef.current = snapshot.end;
		reconcileDom(true, { start: snapshot.start, end: snapshot.end });
		applyingHistoryRef.current = false;
		dispatchSyntheticInput();
	}, [commitLocalText, dispatchSyntheticInput, reconcileDom]);

	const performRedo = useCallback((): void => {
		const snapshot = historyRef.current.redo();
		if (!snapshot) return;
		applyingHistoryRef.current = true;
		commitLocalText(snapshot.text);
		lastSelectionStartRef.current = snapshot.start;
		lastSelectionEndRef.current = snapshot.end;
		reconcileDom(true, { start: snapshot.start, end: snapshot.end });
		applyingHistoryRef.current = false;
		dispatchSyntheticInput();
	}, [commitLocalText, dispatchSyntheticInput, reconcileDom]);

	const syncFromDomInput = useCallback((coalesceHistory: boolean, input: string | null): void => {
		const el = editorElRef.current;
		if (!el || isComposingRef.current || typeof window === 'undefined') return;

		const raw = serializeEditorDom(el);
		const sel = getDomSelectionOffsets(el, window.getSelection())
			?? clampEditorSelection(lastSelectionStartRef.current, lastSelectionEndRef.current, raw.length);
		const nextText = normalizeTypedMfmSpaces(raw, sel.end, input);
		lastSelectionStartRef.current = sel.start;
		lastSelectionEndRef.current = sel.end;

		if (nextText !== currentTextRef.current) {
			commitLocalText(nextText);
			if (!applyingHistoryRef.current) {
				historyRef.current.push({ text: nextText, start: sel.start, end: sel.end }, { coalesce: coalesceHistory });
			}
		}

		reconcileDom(isEditorFocused(), sel);
	}, [commitLocalText, isEditorFocused, reconcileDom]);

	useEffect(() => {
		const el = editorElRef.current;
		if (!el) return undefined;
		const onBeforeInput = (ev: InputEvent) => {
			if (disabled || readonly) {
				ev.preventDefault();
				return;
			}
			if (isComposingRef.current) return;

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
			const backward = ev.inputType === 'deleteContentBackward';
			const deleting = backward || ev.inputType === 'deleteContentForward';
			if (deleting && ev.cancelable && sel.start === sel.end) {
				// Browsers delete a non-editable span as one unit. Open the source first.
				const token = tokensRef.current?.tokens.find(t => t.type === 'mfm' && (backward ? t.end : t.start) === sel.start);
				if (token?.type === 'mfm') {
					ev.preventDefault();
					const pos = token.start + (backward ? getMfmEditOffset(token.raw) : 1);
					reconcileDomRef.current(true, { start: pos, end: pos });
					return;
				}
			}
			const isSingleStepType = ev.inputType === 'insertText' || deleting;
			canCoalesceNextInputRef.current = isSingleStepType && sel.start === sel.end;
		};

		el.addEventListener('beforeinput', onBeforeInput);
		return () => {
			el.removeEventListener('beforeinput', onBeforeInput);
		};
	}, [disabled, getCurrentSelection, performRedo, performUndo, readonly, replaceTextRange]);

	useLayoutEffect(() => {
		const focused = isEditorFocused();
		const hasPending = pendingSelectionRef.current != null;
		let targetSelection: { start: number; end: number } | undefined;
		if (value !== currentTextRef.current) {
			const prevVal = currentTextRef.current;
			const targetSel = pendingSelectionRef.current ?? (focused ? getCurrentSelection() : {
				start: lastSelectionStartRef.current,
				end: lastSelectionEndRef.current,
			});
			pendingSelectionRef.current = null;
			currentTextRef.current = value;
			const clamped = clampEditorSelection(targetSel.start, targetSel.end, value.length);
			lastSelectionStartRef.current = clamped.start;
			lastSelectionEndRef.current = clamped.end;
			if (hasPending || focused) {
				targetSelection = clamped;
			}
			if (!applyingHistoryRef.current && prevVal !== value) {
				historyRef.current.push({ text: value, start: clamped.start, end: clamped.end });
			}
		} else if (
			!hasPending
			&& domSyncedStateRef.current?.text === value
			&& domSyncedStateRef.current.reconcile === reconcileDom
		) {
			return;
		}
		reconcileDom(focused, targetSelection);
	}, [getCurrentSelection, isEditorFocused, reconcileDom, value]);

	useLayoutEffect(() => {
		if (!formats.length || isComposingRef.current || !isEditorFocused()) return;
		const selection = window.getSelection();
		// WebKit can still target the start of an empty placeholder after its portal fills.
		if (selection?.isCollapsed && selection.anchorNode === editorElRef.current) {
			selection.collapse(selection.anchorNode, selection.anchorOffset);
		}
	}, [formats, isEditorFocused]);

	useEffect(() => {
		failedEmojiUrlsRef.current.clear();
		tokensRef.current = null;
		domSyncedStateRef.current = null;
		reconcileDom(isEditorFocused());
	}, [emojiRuntime.customEmojis, disableAnimatedImages, isEditorFocused, reconcileDom]);

	useEffect(() => {
		if (typeof window === 'undefined') return undefined;
		const onSelectionChange = () => {
			if (isEditorFocused()) {
				captureSelection();
			}
		};
		const clearPointerSelecting = () => {
			isPointerSelectingRef.current = false;
		};
		window.document.addEventListener('selectionchange', onSelectionChange);
		window.addEventListener('mouseup', clearPointerSelecting, true);
		window.addEventListener('pointerup', clearPointerSelecting, true);
		window.addEventListener('pointercancel', clearPointerSelecting, true);
		return () => {
			window.document.removeEventListener('selectionchange', onSelectionChange);
			window.removeEventListener('mouseup', clearPointerSelecting, true);
			window.removeEventListener('pointerup', clearPointerSelecting, true);
			window.removeEventListener('pointercancel', clearPointerSelecting, true);
		};
	}, [captureSelection, isEditorFocused]);

	const focus = useCallback((options?: FocusOptions): void => {
		if (disabled) return;
		editorElRef.current?.focus(options ?? { preventScroll: true });
	}, [disabled]);

	const setSelectionRange = useCallback((start: number, end: number): void => {
		ensureDomSynced();
		collapsedSelectionOnBlurRef.current = false;
		if (start > currentTextRef.current.length || end > currentTextRef.current.length) {
			pendingSelectionRef.current = { start, end };
		}
		const clamped = clampEditorSelection(start, end, currentTextRef.current.length);
		lastSelectionStartRef.current = clamped.start;
		lastSelectionEndRef.current = clamped.end;
		historyRef.current.push({ text: currentTextRef.current, start: clamped.start, end: clamped.end });
		if (editorElRef.current && isEditorFocused()) {
			reconcileDom(true, clamped);
		}
	}, [ensureDomSynced, isEditorFocused, reconcileDom]);

	const insertText = useCallback((inserted: string): void => {
		if (disabled || readonly) return;
		ensureDomSynced();
		collapsedSelectionOnBlurRef.current = false;
		const sel = getCurrentSelection();
		const normalized = inserted.replace(/\r\n?/g, '\n');
		const nextCaret = sel.start + normalized.length;
		replaceTextRange(sel.start, sel.end, normalized, { dispatchInput: true });
		editorElRef.current?.focus({ preventScroll: true });
		if (editorElRef.current && isEditorFocused()) {
			reconcileDom(true, { start: nextCaret, end: nextCaret });
		}
	}, [disabled, ensureDomSynced, getCurrentSelection, isEditorFocused, readonly, reconcileDom, replaceTextRange]);

	const getCaretClientRect = useCallback((): { x: number; y: number } | null => {
		const el = editorElRef.current;
		if (!el || typeof window === 'undefined') return null;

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
	}, []);

	useImperativeHandle(ref, () => ({
		get element() {
			return editorElRef.current;
		},
		get value() {
			return currentTextRef.current;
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
		insertTextAtCaret: insertText,
		getCaretClientRect,
	}), [focus, getCaretClientRect, getCurrentSelection, insertText, setSelectionRange]);

	const handleInput = useCallback((ev: Event): void => {
		if (dispatchingSyntheticInputRef.current) return;
		if (disabled || readonly) return;
		if (isComposingRef.current) return;
		const coalesce = canCoalesceNextInputRef.current;
		canCoalesceNextInputRef.current = true;
		syncFromDomInput(coalesce, ev instanceof InputEvent && ev.inputType === 'insertText' ? ev.data : null);
	}, [disabled, readonly, syncFromDomInput]);

	useLayoutEffect(() => {
		const el = editorElRef.current;
		if (!el) return undefined;
		// Autocomplete reads the updated source during bubbling, even after this handler is rebound.
		el.addEventListener('input', handleInput, true);
		return () => {
			el.removeEventListener('input', handleInput, true);
		};
	}, [handleInput]);

	const editInlineToken = (ev: ReactMouseEvent<HTMLDivElement>) => {
		if (disabled || readonly || isComposingRef.current) return;
		const target = ev.target instanceof Element ? ev.target : null;
		const host = target?.closest<HTMLElement>('[data-pakki-editor-mfm], img[data-emoji]');
		if (!host || host.parentElement !== ev.currentTarget) return;
		const mfmRaw = host.dataset.pakkiEditorMfm;
		const emojiRaw = host.tagName === 'IMG' ? host.dataset.emoji : undefined;
		if (!mfmRaw && !emojiRaw) return;
		ev.preventDefault();
		ev.stopPropagation();
		isPointerSelectingRef.current = false;
		collapsedSelectionOnBlurRef.current = false;
		const offset = getEditorNodeOffset(ev.currentTarget, host);
		if (offset == null) return;
		const caret = offset + (mfmRaw ? getMfmEditOffset(mfmRaw) : getEmojiEditOffset(emojiRaw!));
		focus({ preventScroll: true });
		setSelectionRange(caret, caret);
	};

	const handleKeyDown = useCallback((ev: ReactKeyboardEvent<HTMLDivElement>): void => {
		if (disabled) return;
		if (!readonly && !ev.nativeEvent.isComposing && ev.nativeEvent.keyCode !== 229 && !isComposingRef.current) {
			const mod = ev.ctrlKey || ev.metaKey;
			if (!mod && !ev.altKey && !ev.shiftKey && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) {
				const sel = getCurrentSelection();
				const left = ev.key === 'ArrowLeft';
				if (sel.start === sel.end && tokensRef.current?.tokens.some(token =>
					token.type === 'mfm' && (left ? token.end : token.start) === sel.start)) {
					ev.preventDefault();
					const pos = sel.start + (left ? -1 : 1);
					setSelectionRange(pos, pos);
					return;
				}
			}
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
		onKeyDown?.(ev);
	}, [disabled, getCurrentSelection, onKeyDown, performRedo, performUndo, readonly, setSelectionRange]);

	const handleKeyUp = useCallback((ev: ReactKeyboardEvent<HTMLDivElement>): void => {
		if (disabled) return;
		captureSelection();
		onKeyUp?.(ev);
	}, [captureSelection, disabled, onKeyUp]);

	const handleCopy = useCallback((ev: ReactClipboardEvent<HTMLDivElement>): void => {
		const sel = getLiveOrSavedSelection();
		if (sel.start === sel.end) return;
		if (!ev.clipboardData) return;
		ev.preventDefault();
		ev.clipboardData.setData('text/plain', currentTextRef.current.slice(sel.start, sel.end));
	}, [getLiveOrSavedSelection]);

	const handleCut = useCallback((ev: ReactClipboardEvent<HTMLDivElement>): void => {
		const sel = getLiveOrSavedSelection();
		if (sel.start === sel.end) return;
		if (!ev.clipboardData) return;
		ev.preventDefault();
		ev.clipboardData.setData('text/plain', currentTextRef.current.slice(sel.start, sel.end));
		if (disabled || readonly) return;
		replaceTextRange(sel.start, sel.end, '', { dispatchInput: true });
	}, [disabled, getLiveOrSavedSelection, readonly, replaceTextRange]);

	const handlePaste = useCallback((ev: ReactClipboardEvent<HTMLDivElement>): void => {
		if (disabled || readonly) {
			ev.preventDefault();
			return;
		}
		captureSelection();
		onPaste?.(ev);
		if (ev.defaultPrevented) return;
		if (!ev.clipboardData) return;

		ev.preventDefault();
		const pastedText = ev.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
		if (pastedText.length === 0) return;
		const sel = getCurrentSelection();
		replaceTextRange(sel.start, sel.end, pastedText, { dispatchInput: true });
	}, [captureSelection, disabled, getCurrentSelection, onPaste, readonly, replaceTextRange]);

	const handleCompositionStart = useCallback((ev: ReactCompositionEvent<HTMLDivElement>): void => {
		isComposingRef.current = true;
		setIsComposing(true);
		onCompositionStart?.(ev);
	}, [onCompositionStart]);

	const handleCompositionUpdate = useCallback((ev: ReactCompositionEvent<HTMLDivElement>): void => {
		isComposingRef.current = true;
		setIsComposing(true);
		const compData = ev.data ?? (ev.nativeEvent as { data?: string } | undefined)?.data ?? '';
		onImeTextLengthChange?.(compData.length);
		onCompositionUpdate?.(ev);
	}, [onCompositionUpdate, onImeTextLengthChange]);

	const handleCompositionEnd = useCallback((ev: ReactCompositionEvent<HTMLDivElement>): void => {
		isComposingRef.current = false;
		setIsComposing(false);
		onImeTextLengthChange?.(0);
		onCompositionEnd?.(ev);
		syncFromDomInput(false, ev.data);
		dispatchSyntheticInput();
	}, [dispatchSyntheticInput, onCompositionEnd, onImeTextLengthChange, syncFromDomInput]);

	const isEmpty = value === '' && !isComposing;

	return h('div', {
		ref: editorElRef,
		role: 'textbox',
		'aria-multiline': true,
		'aria-label': ariaLabel ?? (placeholder || undefined),
		'data-pakki-quick-composer-input': quickCompose ? 'true' : undefined,
		'aria-placeholder': placeholder || undefined,
		'aria-disabled': disabled ? 'true' : undefined,
		'aria-readonly': readonly ? 'true' : undefined,
		tabIndex: disabled ? -1 : 0,
		contentEditable: !disabled && !readonly,
		suppressContentEditableWarning: true,
		'data-empty': isEmpty ? 'true' : undefined,
		'data-placeholder': placeholder,
		'data-testid': dataTestId,
		spellCheck: true,
		className: cx('_selectable', styles.editor, disabled && styles.disabled, className),
		style,
		onKeyDown: handleKeyDown,
		onKeyUp: handleKeyUp,
		onMouseUp: () => {
			isPointerSelectingRef.current = false;
			captureSelection();
		},
		onFocus: (ev) => {
			if (collapsedSelectionOnBlurRef.current) {
				collapsedSelectionOnBlurRef.current = false;
				reconcileDom(true, {
					start: lastSelectionStartRef.current,
					end: lastSelectionEndRef.current,
				});
			} else {
				captureSelection();
			}
			onFocus?.(ev);
		},
		onBlur: () => {
			isPointerSelectingRef.current = false;
			const el = editorElRef.current;
			if (el && !isComposingRef.current && typeof window !== 'undefined') {
				const selection = window.getSelection();
				const offsets = getDomSelectionOffsets(el, selection);
				if (offsets) {
					lastSelectionStartRef.current = offsets.start;
					lastSelectionEndRef.current = offsets.end;
				}
				const hadRangeInEditor = Boolean(
					selection
					&& selection.rangeCount > 0
					&& el.contains(selection.getRangeAt(0).startContainer),
				);
				const changed = reconcileDom(false);
				collapsedSelectionOnBlurRef.current = changed && hadRangeInEditor;
				return;
			}
			reconcileDom(false);
		},
		onMouseDown: (ev) => {
			collapsedSelectionOnBlurRef.current = false;
			const target = ev.target instanceof Element ? ev.target : null;
			if (!disabled && !readonly && !isComposingRef.current && target?.closest('[data-pakki-editor-mfm], img[data-emoji]')) {
				isPointerSelectingRef.current = false;
				ev.preventDefault();
				return;
			}
			isPointerSelectingRef.current = ev.button === 0 && (ev.buttons & 1) === 1;
		},
		onClickCapture: editInlineToken,
		onCopy: handleCopy,
		onCut: handleCut,
		onPaste: handlePaste,
		onCompositionStart: handleCompositionStart,
		onCompositionUpdate: handleCompositionUpdate,
		onCompositionEnd: handleCompositionEnd,
	}, ...formats);
});
