/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PakkiAutocompleteController } from './autocomplete-controller.js';
import { insertTextAtCaret } from './post-form-emoji-editor.js';
import type { MutableRefObject, RefObject } from 'react';
import type * as Misskey from 'misskey-js';
import type { PakkiEditableAutocompleteTarget } from './autocomplete.js';
import type { PakkiPostFormEmojiEditorHandle } from './PakkiPostFormEmojiEditor.js';
import type { PakkiPostFormLiveState } from './post-form-submit.js';

const HISTORY_SAVE_INTERVAL_MS = 300;

export function usePakkiPostFormEditorBindings(params: {
	text: string;
	setText: (updater: string | ((prev: string) => string)) => void;
	setCw: (next: string | null) => void;
	setHashtags: (next: string) => void;
	useCw: boolean;
	updateMode: boolean;
	withHashtags: boolean;
	autofocus: boolean;
	initialSelection?: { start: number; end: number };
	renderEmojiInPostForm: boolean;
	emojiAutoSpacing: boolean;
	recentUsers?: readonly Misskey.entities.User[];
	pinnedUsers?: readonly Misskey.entities.User[];
	selectUserFallback: () => Promise<Misskey.entities.UserLite | null>;
	latestStateRef: MutableRefObject<PakkiPostFormLiveState>;
	textareaElRef: RefObject<HTMLTextAreaElement | null>;
	emojiEditorRef: RefObject<PakkiPostFormEmojiEditorHandle | null>;
	cwInputElRef: RefObject<HTMLTextAreaElement | null>;
	hashtagsInputElRef: RefObject<HTMLInputElement | null>;
}) {
	const {
		text,
		setText,
		setCw,
		setHashtags,
		useCw,
		updateMode,
		withHashtags,
		autofocus,
		renderEmojiInPostForm,
		emojiAutoSpacing,
		recentUsers,
		pinnedUsers,
		selectUserFallback,
		latestStateRef,
		textareaElRef,
		emojiEditorRef,
		cwInputElRef,
		hashtagsInputElRef,
	} = params;

	const [textHistory, setTextHistory] = useState<string[]>([]);
	const [currentHistoryIndex, setCurrentHistoryIndex] = useState(-1);
	const lastHistorySaveTimeRef = useRef(0);

	const textAutocompleteRef = useRef<PakkiAutocompleteController | null>(null);
	const cwAutocompleteRef = useRef<PakkiAutocompleteController | null>(null);
	const hashtagAutocompleteRef = useRef<PakkiAutocompleteController | null>(null);

	const getTextTarget = useCallback((): HTMLTextAreaElement | PakkiPostFormEmojiEditorHandle | null => (
		renderEmojiInPostForm ? emojiEditorRef.current : textareaElRef.current
	), [emojiEditorRef, renderEmojiInPostForm, textareaElRef]);

	const getTextSelection = useCallback((): { start: number; end: number } => {
		if (renderEmojiInPostForm && emojiEditorRef.current) {
			return {
				start: emojiEditorRef.current.selectionStart,
				end: emojiEditorRef.current.selectionEnd,
			};
		}
		if (textareaElRef.current) {
			return {
				start: textareaElRef.current.selectionStart ?? text.length,
				end: textareaElRef.current.selectionEnd ?? text.length,
			};
		}
		return { start: text.length, end: text.length };
	}, [emojiEditorRef, renderEmojiInPostForm, text.length, textareaElRef]);

	const focusTextEditor = useCallback((start?: number, end?: number, options?: FocusOptions) => {
		const target = getTextTarget();
		if (!target) return;
		target.focus(options);
		if (start != null && end != null) {
			target.setSelectionRange(start, end);
		}
	}, [getTextTarget]);

	const insertIntoTextEditor = useCallback((inserted: string) => {
		if (renderEmojiInPostForm && emojiEditorRef.current) {
			emojiEditorRef.current.insertText(inserted);
			return;
		}
		if (textareaElRef.current) {
			const next = insertTextAtCaret(textareaElRef.current, inserted);
			if (next != null) setText(next);
			return;
		}
		setText((prev) => `${prev}${inserted}`);
	}, [emojiEditorRef, renderEmojiInPostForm, setText, textareaElRef]);

	useLayoutEffect(() => {
		if (autofocus) {
			focusTextEditor(params.initialSelection?.start ?? text.length, params.initialSelection?.end ?? text.length, { preventScroll: true });
		}
	}, []);

	const autocompleteHooks = useMemo(() => ({
		emojiAutoSpacing,
		recentUsers,
		pinnedUsers,
		selectUser: selectUserFallback,
		onTextChange: (next: string) => setText(next),
	}), [emojiAutoSpacing, pinnedUsers, recentUsers, selectUserFallback, setText]);

	useEffect(() => {
		textAutocompleteRef.current?.detach();
		textAutocompleteRef.current = null;

		if (renderEmojiInPostForm) {
			const editor = emojiEditorRef.current;
			const element = editor?.element;
			if (editor && element) {
				const adapter: PakkiEditableAutocompleteTarget = {
					element,
					get value() {
						return editor.value;
					},
					get selectionStart() {
						return editor.selectionStart;
					},
					focus: () => editor.focus(),
					setSelectionRange: (s, e) => editor.setSelectionRange(s, e),
					getCaretClientRect: () => editor.getCaretClientRect(),
				};
				textAutocompleteRef.current = new PakkiAutocompleteController(
					adapter,
					() => latestStateRef.current.text,
					(next) => setText(next),
					{ runtimeHooks: autocompleteHooks },
				);
			}
		} else if (textareaElRef.current) {
			textAutocompleteRef.current = new PakkiAutocompleteController(
				textareaElRef.current,
				() => latestStateRef.current.text,
				(next) => setText(next),
				{ runtimeHooks: autocompleteHooks },
			);
		}

		return () => {
			textAutocompleteRef.current?.detach();
			textAutocompleteRef.current = null;
		};
	}, [renderEmojiInPostForm]);

	useEffect(() => {
		textAutocompleteRef.current?.setRuntimeHooks(autocompleteHooks);
	}, [autocompleteHooks]);

	useEffect(() => {
		if (!cwInputElRef.current) return undefined;
		cwAutocompleteRef.current = new PakkiAutocompleteController(
			cwInputElRef.current,
			() => latestStateRef.current.cw ?? '',
			(next) => setCw(next),
			{
				runtimeHooks: {
					emojiAutoSpacing,
					selectUser: selectUserFallback,
					onTextChange: (next) => setCw(next),
				},
			},
		);
		return () => {
			cwAutocompleteRef.current?.detach();
			cwAutocompleteRef.current = null;
		};
	}, [cwInputElRef, emojiAutoSpacing, selectUserFallback, setCw, useCw]);

	useEffect(() => {
		if (!hashtagsInputElRef.current || updateMode || !withHashtags) return undefined;
		hashtagAutocompleteRef.current = new PakkiAutocompleteController(
			hashtagsInputElRef.current,
			() => latestStateRef.current.hashtags,
			setHashtags,
			{
				onlyType: ['hashtag'],
				runtimeHooks: {
					onTextChange: setHashtags,
				},
			},
		);
		return () => {
			hashtagAutocompleteRef.current?.detach();
			hashtagAutocompleteRef.current = null;
		};
	}, [hashtagsInputElRef, setHashtags, updateMode, withHashtags]);

	const saveToHistory = useCallback(() => {
		const now = Date.now();
		const curText = latestStateRef.current.text;
		if (
			now - lastHistorySaveTimeRef.current > HISTORY_SAVE_INTERVAL_MS
			&& textHistory[currentHistoryIndex] !== curText
			&& curText.length > 0
		) {
			const trimmed = textHistory.slice(0, currentHistoryIndex + 1);
			trimmed.push(curText);
			const capped = trimmed.length > 50 ? trimmed.slice(-50) : trimmed;
			setTextHistory(capped);
			setCurrentHistoryIndex(capped.length - 1);
			lastHistorySaveTimeRef.current = now;
		}
	}, [currentHistoryIndex, latestStateRef, textHistory]);

	const clearText = useCallback(() => {
		if (text !== '') {
			const trimmed = textHistory.slice(0, currentHistoryIndex + 1);
			trimmed.push(text);
			const capped = trimmed.length > 50 ? trimmed.slice(-50) : trimmed;
			setTextHistory(capped);
			setCurrentHistoryIndex(capped.length - 1);
			lastHistorySaveTimeRef.current = Date.now();
			setText('');
		}
	}, [currentHistoryIndex, setText, text, textHistory]);

	const undoTextChange = useCallback(() => {
		if (currentHistoryIndex >= 0) {
			const prevVal = textHistory[currentHistoryIndex] ?? '';
			setText(prevVal);
			setCurrentHistoryIndex((idx) => idx - 1);
		}
	}, [currentHistoryIndex, setText, textHistory]);

	const handleTextManageClick = useCallback(() => {
		if (currentHistoryIndex >= 0) {
			undoTextChange();
		} else {
			clearText();
		}
	}, [clearText, currentHistoryIndex, undoTextChange]);

	return {
		currentHistoryIndex,
		getTextSelection,
		focusTextEditor,
		insertIntoTextEditor,
		saveToHistory,
		handleTextManageClick,
	};
}
