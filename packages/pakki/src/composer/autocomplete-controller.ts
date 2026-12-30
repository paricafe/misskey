/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { mountPakkiOverlay } from '../overlays/PakkiOverlayHost.js';
import { warmPakkiEmojiSearchIntent } from '../emoji/pakki-emoji-warmup.js';
import { h } from '../shell/h.js';
import { PakkiAutocomplete } from './PakkiAutocomplete.js';
import {
	applyAutocompleteCompletion,
	getTextareaCaretCoordinates,
	isNativeAutocompleteInput,
	parseAutocompleteTrigger,
} from './autocomplete.js';
import type { ReactNode } from 'react';
import type { PakkiPostFormEmojiEditorHandle } from './PakkiPostFormEmojiEditor.js';
import type {
	PakkiAutocompleteCompletionResult,
	PakkiAutocompleteMatch,
	PakkiAutocompleteRuntimeHooks,
	PakkiAutocompleteTarget,
	PakkiSuggestionType,
} from './autocomplete.js';

type AutocompleteOptions = {
	onlyType?: readonly PakkiSuggestionType[];
	runtimeHooks?: PakkiAutocompleteRuntimeHooks;
};

export function attachEditorAutocomplete(
	editor: PakkiPostFormEmojiEditorHandle | null,
	setText: (text: string) => void,
	options: AutocompleteOptions,
): PakkiAutocompleteController | null {
	if (!editor?.element) return null;
	return new PakkiAutocompleteController({
		element: editor.element,
		get value() {
			return editor.value;
		},
		get selectionStart() {
			return editor.selectionStart;
		},
		focus: editor.focus,
		setSelectionRange: editor.setSelectionRange,
		getCaretClientRect: editor.getCaretClientRect,
	}, () => editor.value, setText, options);
}

export class PakkiAutocompleteController {
	private target: PakkiAutocompleteTarget;
	private readonly hostElement: HTMLElement;
	private readonly onlyType: readonly PakkiSuggestionType[];
	private runtimeHooks: PakkiAutocompleteRuntimeHooks;
	private getText: () => string;
	private setText: (nextText: string) => void;

	private overlayHandle: {
		dispose: () => void;
		update: (nextRender: (dispose: () => void) => ReactNode) => void;
	} | null = null;
	private currentMatch: PakkiAutocompleteMatch | null = null;
	private currentPos: { x: number; y: number } = { x: 0, y: 0 };
	private attached = false;
	private attachedDoc: Document | null = null;

	constructor(
		target: PakkiAutocompleteTarget,
		getText: () => string,
		setText: (nextText: string) => void,
		options?: AutocompleteOptions,
	) {
		this.target = target;
		this.hostElement = isNativeAutocompleteInput(target) ? target : target.element;
		this.getText = getText;
		this.setText = setText;
		this.onlyType = options?.onlyType ?? ['user', 'hashtag', 'emoji', 'mfmTag', 'mfmParam'];
		this.runtimeHooks = options?.runtimeHooks ?? {};

		this.onInput = this.onInput.bind(this);
		this.onDocumentInput = this.onDocumentInput.bind(this);
		this.onDocumentCompositionEnd = this.onDocumentCompositionEnd.bind(this);
		this.onEmojiIntent = this.onEmojiIntent.bind(this);
		this.close = this.close.bind(this);
		this.complete = this.complete.bind(this);

		this.attach();
	}

	private onEmojiIntent(): void {
		warmPakkiEmojiSearchIntent();
	}

	public setRuntimeHooks(nextHooks: PakkiAutocompleteRuntimeHooks): void {
		this.runtimeHooks = nextHooks;
		if (this.overlayHandle && this.currentMatch) {
			this.overlayHandle.update(() => this.renderPopup());
		}
	}

	public attach(): void {
		if (this.attached) return;
		this.attached = true;
		const doc = this.hostElement.ownerDocument;
		this.attachedDoc = doc;
		doc.addEventListener('input', this.onDocumentInput);
		doc.addEventListener('compositionend', this.onDocumentCompositionEnd);
		if (this.onlyType.includes('emoji')) {
			this.hostElement.addEventListener('focusin', this.onEmojiIntent);
			this.hostElement.addEventListener('pointerenter', this.onEmojiIntent);
		}
	}

	public detach(): void {
		if (!this.attached) return;
		this.attached = false;
		if (this.attachedDoc) {
			this.attachedDoc.removeEventListener('input', this.onDocumentInput);
			this.attachedDoc.removeEventListener('compositionend', this.onDocumentCompositionEnd);
			this.attachedDoc = null;
		}
		if (this.onlyType.includes('emoji')) {
			this.hostElement.removeEventListener('focusin', this.onEmojiIntent);
			this.hostElement.removeEventListener('pointerenter', this.onEmojiIntent);
		}
		this.close(false);
	}

	public refresh(): void {
		this.onInput();
	}

	public isOpen(): boolean {
		return this.overlayHandle != null;
	}

	public getCurrentMatch(): PakkiAutocompleteMatch | null {
		return this.currentMatch;
	}

	private computeAnchorCoordinates(): { x: number; y: number } {
		if (isNativeAutocompleteInput(this.target)) {
			const caretPosition = getTextareaCaretCoordinates(this.target, this.target.selectionStart ?? 0);
			const rect = this.target.getBoundingClientRect();
			return {
				x: rect.left + caretPosition.left - this.target.scrollLeft,
				y: rect.top + caretPosition.top - this.target.scrollTop,
			};
		}
		const caretRect = this.target.getCaretClientRect?.();
		if (caretRect) {
			return caretRect;
		}
		const rect = this.hostElement.getBoundingClientRect();
		return { x: rect.left, y: rect.top };
	}

	private isTargetEvent(ev: Event): boolean {
		const eventTarget = ev.target;
		if (eventTarget === this.hostElement) return true;
		return !isNativeAutocompleteInput(this.target)
			&& eventTarget instanceof Node
			&& this.hostElement.contains(eventTarget);
	}

	private onDocumentInput(ev: Event): void {
		if (!this.isTargetEvent(ev)) return;
		if ((ev as { isComposing?: boolean }).isComposing) return;
		this.onInput();
	}

	private onDocumentCompositionEnd(ev: Event): void {
		if (!isNativeAutocompleteInput(this.target) || ev.target !== this.hostElement) return;
		this.onInput();
	}

	private onInput(): void {
		const caretPos = Number(this.target.selectionStart ?? this.target.value.length);
		const text = this.target.value;
		const match = parseAutocompleteTrigger(text, caretPos, this.onlyType);
		if (!match) {
			this.close(false);
			return;
		}
		this.open(match);
	}

	private renderPopup(): ReactNode {
		const match = this.currentMatch;
		if (!match) return null;

		return h(PakkiAutocomplete, {
			type: match.type,
			q: match.query,
			textarea: this.hostElement,
			x: this.currentPos.x,
			y: this.currentPos.y,
			recentUsers: this.runtimeHooks.recentUsers,
			pinnedUsers: this.runtimeHooks.pinnedUsers,
			searchUsers: this.runtimeHooks.searchUsers,
			searchHashtags: this.runtimeHooks.searchHashtags,
			selectUser: this.runtimeHooks.selectUser,
			close: () => this.close(true),
			onDone: (res) => this.complete(res),
		} as Parameters<typeof PakkiAutocomplete>[0]);
	}

	private open(match: PakkiAutocompleteMatch): void {
		if (match.type === 'emoji' || match.type === 'emojiComplete') {
			warmPakkiEmojiSearchIntent();
		}
		if (this.currentMatch && this.currentMatch.type !== match.type) {
			this.close(false);
		}
		this.currentMatch = match;
		this.currentPos = this.computeAnchorCoordinates();

		if (this.overlayHandle) {
			this.overlayHandle.update(() => this.renderPopup());
			return;
		}

		this.overlayHandle = mountPakkiOverlay(() => this.renderPopup());
	}

	public close(refocus = true): void {
		if (!this.overlayHandle) {
			this.currentMatch = null;
			return;
		}
		const handle = this.overlayHandle;
		this.overlayHandle = null;
		this.currentMatch = null;
		handle.dispose();
		if (refocus) {
			this.target.focus({ preventScroll: true });
		}
	}

	private complete(result: PakkiAutocompleteCompletionResult): void {
		const caret = Number(this.target.selectionStart ?? this.getText().length);
		const source = this.target.value || this.getText();
		this.close(false);

		const applied = applyAutocompleteCompletion(source, caret, result, {
			emojiAutoSpacing: this.runtimeHooks.emojiAutoSpacing,
		});
		this.setText(applied.text);
		this.runtimeHooks.onTextChange?.(applied.text);

		const restoreFocusAndCaret = () => {
			if (isNativeAutocompleteInput(this.target) && this.target.value !== applied.text) {
				this.target.value = applied.text;
			}
			this.target.focus({ preventScroll: true });
			this.target.setSelectionRange(applied.caret, applied.caret);
		};
		void Promise.resolve().then(restoreFocusAndCaret);
	}
}
