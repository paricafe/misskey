/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { nextTick, ref, defineAsyncComponent } from 'vue';
import { getTextareaCaretCoordinates } from '@@/js/textarea-caret.js';
import { consumeClosingEmojiTail } from '@@/js/post-form-emoji-editor.js';
import { toASCII } from 'punycode.js';
import type { Ref } from 'vue';
import type { CompleteInfo } from '@/components/MkAutocomplete.vue';
import { popup } from '@/os.js';
import { prefer } from '@/preferences.js';
import { warmClassicEmojiSearchIntent } from '@/utility/emoji-warmup.js';

/** 末尾が `$[タグ名.引数` の形になっているかを判定する。1: タグ名, 2: 引数部分 */
const MFM_PARAM_QUERY_REGEX = /\$\[([a-zA-Z0-9]+)\.([^\s\]]*)$/;

export type SuggestionType = 'user' | 'hashtag' | 'emoji' | 'mfmTag' | 'mfmParam';

export type EditableAutocompleteTarget = {
	readonly element: HTMLElement;
	readonly value: string;
	readonly selectionStart: number | null;
	focus: () => void;
	setSelectionRange: (start: number, end: number) => void;
	getCaretClientRect?: () => { x: number; y: number } | null;
};

export type AutocompleteTarget = HTMLInputElement | HTMLTextAreaElement | EditableAutocompleteTarget;

function isNativeTextInput(target: AutocompleteTarget): target is HTMLInputElement | HTMLTextAreaElement {
	return 'tagName' in target;
}

type CompleteProps<T extends keyof CompleteInfo> = {
	type: T;
	value: CompleteInfo[T]['payload'];
};

function isCompleteType<T extends keyof CompleteInfo>(expectedType: T, props: CompleteProps<keyof CompleteInfo>): props is CompleteProps<T> {
	return props.type === expectedType;
}

export class Autocomplete {
	private suggestion: {
		x: Ref<number>;
		y: Ref<number>;
		q: Ref<unknown>;
		close: () => void;
	} | null;
	private textarea: AutocompleteTarget;
	private readonly hostElement: HTMLElement;
	private currentType: keyof CompleteInfo | undefined;
	private textRef: Ref<string | number | null>;
	private opening: boolean;
	private onlyType: SuggestionType[];

	private get text(): string {
		return this.textarea.value;
	}

	private set text(text: string) {
		this.textRef.value = text;
	}

	constructor(textarea: AutocompleteTarget, textRef: Ref<string | number | null>, onlyType?: SuggestionType[]) {
		this.onInput = this.onInput.bind(this);
		this.onEmojiIntent = this.onEmojiIntent.bind(this);
		this.complete = this.complete.bind(this);
		this.close = this.close.bind(this);

		this.suggestion = null;
		this.textarea = textarea;
		this.hostElement = isNativeTextInput(textarea) ? textarea : textarea.element;
		this.textRef = textRef;
		this.opening = false;
		this.onlyType = onlyType ?? ['user', 'hashtag', 'emoji', 'mfmTag', 'mfmParam'];

		this.attach();
	}

	private onEmojiIntent() {
		warmClassicEmojiSearchIntent();
	}

	public attach() {
		this.hostElement.addEventListener('input', this.onInput);
		if (this.onlyType.includes('emoji')) {
			this.hostElement.addEventListener('focusin', this.onEmojiIntent);
			this.hostElement.addEventListener('pointerenter', this.onEmojiIntent);
		}
	}

	public detach() {
		this.hostElement.removeEventListener('input', this.onInput);
		if (this.onlyType.includes('emoji')) {
			this.hostElement.removeEventListener('focusin', this.onEmojiIntent);
			this.hostElement.removeEventListener('pointerenter', this.onEmojiIntent);
		}
		this.close();
	}

	private onInput() {
		const caretPos = Number(this.textarea.selectionStart);
		const text = this.text.substring(0, caretPos).split('\n').pop()!;

		const mentionCandidate = text.split(/[^a-zA-Z0-9_@.\-]+/).pop()!;

		const mentionIndex = mentionCandidate.lastIndexOf('@');
		const hashtagIndex = text.lastIndexOf('#');
		const emojiIndex = text.lastIndexOf(':');
		const mfmTagIndex = text.lastIndexOf('$');

		const max = Math.max(
			mentionIndex,
			hashtagIndex,
			emojiIndex,
			mfmTagIndex);

		if (max === -1) {
			this.close();
			return;
		}

		// キャレットが `$[タグ名.引数` の引数部分にある場合のみ引数補完の対象とする
		const mfmParamMatch = MFM_PARAM_QUERY_REGEX.exec(text);

		const maybeMention = mentionIndex !== -1;
		const isHashtag = hashtagIndex !== -1;
		const isMfmParam = mfmParamMatch != null;
		const isMfmTag = mfmTagIndex !== -1 && !isMfmParam;
		const isEmoji = emojiIndex !== -1 && text.split(/:[a-z0-9_+\-]+:/).pop()!.includes(':');
		const isEmojiCompleteToUnicode = !isEmoji && emojiIndex === text.length - 1;

		let opened = false;

		if (maybeMention && this.onlyType.includes('user')) {
			const mentionIndexAlt = mentionCandidate.lastIndexOf('@', mentionIndex - 1);

			const mentionIndexLeft = (mentionIndexAlt !== -1 && mentionIndexAlt !== mentionIndex - 1) ? mentionIndexAlt : mentionIndex;

			const isMention = mentionIndexLeft === 0 || '_@.-'.includes(mentionCandidate[mentionIndexLeft - 1]);

			if (isMention) {
				const username = mentionCandidate.substring(mentionIndexLeft + 1);
				if (username !== '' && username.match(/^[a-zA-Z0-9_@.\-]+$/)) {
					this.open('user', username);
					opened = true;
				} else if (username === '') {
					this.open('user', null);
					opened = true;
				}
			}
		}

		if (isHashtag && !opened && this.onlyType.includes('hashtag')) {
			const hashtag = text.substring(hashtagIndex + 1);
			if (!hashtag.includes(' ')) {
				this.open('hashtag', hashtag);
				opened = true;
			}
		}

		if (isEmoji && !opened && this.onlyType.includes('emoji')) {
			const emoji = text.substring(emojiIndex + 1);
			if (!emoji.includes(' ')) {
				this.open('emoji', emoji);
				opened = true;
			}
		}

		if (isEmojiCompleteToUnicode && !opened && this.onlyType.includes('emoji')) {
			const emoji = text.substring(text.lastIndexOf(':', text.length - 2) + 1, text.length - 1);
			if (!emoji.includes(' ')) {
				this.open('emojiComplete', emoji);
				opened = true;
			}
		}

		if (isMfmTag && !opened && this.onlyType.includes('mfmTag')) {
			const mfmTag = text.substring(mfmTagIndex + 1);
			if (!mfmTag.includes(' ')) {
				this.open('mfmTag', mfmTag.replace('[', ''));
				opened = true;
			}
		}

		if (mfmParamMatch != null && !opened && this.onlyType.includes('mfmParam')) {
			this.open('mfmParam', {
				tag: mfmParamMatch[1],
				params: mfmParamMatch[2].split(','),
			});
			opened = true;
		}

		if (!opened) {
			this.close();
		}
	}

	private async open<T extends keyof CompleteInfo>(type: T, q: CompleteInfo[T]['query']) {
		if (type === 'emoji' || type === 'emojiComplete') {
			warmClassicEmojiSearchIntent();
		}
		if (type !== this.currentType) {
			this.close();
		}
		if (this.opening) return;
		this.opening = true;
		this.currentType = type;

		let x: number;
		let y: number;
		if (isNativeTextInput(this.textarea)) {
			const caretPosition = getTextareaCaretCoordinates(this.textarea, this.textarea.selectionStart ?? 0);
			const rect = this.textarea.getBoundingClientRect();
			x = rect.left + caretPosition.left - this.textarea.scrollLeft;
			y = rect.top + caretPosition.top - this.textarea.scrollTop;
		} else {
			const caretRect = this.textarea.getCaretClientRect?.();
			if (caretRect) {
				x = caretRect.x;
				y = caretRect.y;
			} else {
				const rect = this.hostElement.getBoundingClientRect();
				x = rect.left;
				y = rect.top;
			}
		}

		if (this.suggestion) {
			this.suggestion.x.value = x;
			this.suggestion.y.value = y;
			this.suggestion.q.value = q;

			this.opening = false;
		} else {
			const _x = ref(x);
			const _y = ref(y);
			const _q = ref(q);

			const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkAutocomplete.vue')), {
				textarea: this.hostElement,
				close: this.close,
				type: type,
				//@ts-expect-error popupは今のところジェネリック型のコンポーネントに対応していない
				q: _q,
				x: _x,
				y: _y,
			}, {
				done: (res) => {
					this.complete(res);
				},
			});

			this.suggestion = {
				q: _q,
				x: _x,
				y: _y,
				close: () => dispose(),
			};

			this.opening = false;
		}
	}

	private close() {
		if (this.suggestion == null) return;

		this.suggestion.close();
		this.suggestion = null;

		this.textarea.focus();
	}

	private complete<T extends keyof CompleteInfo>(props: CompleteProps<T>) {
		this.close();

		const caret = Number(this.textarea.selectionStart);

		if (isCompleteType('user', props)) {
			const source = this.text;

			const before = source.substring(0, caret ?? 0);
			const trimmedBefore = before.substring(0, before.lastIndexOf('@'));
			const after = source.substring(caret ?? 0);

			const acct = props.value.host === null ? props.value.username : `${props.value.username}@${toASCII(props.value.host)}`;

			this.text = `${trimmedBefore}@${acct} ${after}`;

			nextTick(() => {
				this.textarea.focus();
				const pos = trimmedBefore.length + (acct.length + 2);
				this.textarea.setSelectionRange(pos, pos);
			});
		} else if (isCompleteType('hashtag', props)) {
			const source = this.text;

			const before = source.substring(0, caret ?? 0);
			const trimmedBefore = before.substring(0, before.lastIndexOf('#'));
			const after = source.substring(caret ?? 0);

			this.text = `${trimmedBefore}#${props.value} ${after}`;

			nextTick(() => {
				this.textarea.focus();
				const pos = trimmedBefore.length + (props.value.length + 2);
				this.textarea.setSelectionRange(pos, pos);
			});
		} else if (isCompleteType('emoji', props)) {
			const source = this.text;
			const before = source.substring(0, caret ?? 0);
			const trimmedBefore = before.substring(0, before.lastIndexOf(':'));
			const after = consumeClosingEmojiTail(source.substring(caret ?? 0));

			if (prefer.s.emojiAutoSpacing) {
				const needSpaceBefore = trimmedBefore.length > 0 && !trimmedBefore.endsWith(' ');
				const needSpaceAfter = !after.startsWith(' ');

				this.text = trimmedBefore +
					(needSpaceBefore ? ' ' : '') +
					props.value +
					(needSpaceAfter ? ' ' : '') +
					after;

				nextTick(() => {
					this.textarea.focus();
					const pos = trimmedBefore.length +
						(needSpaceBefore ? 1 : 0) +
						props.value.length +
						(needSpaceAfter ? 1 : 0);
					this.textarea.setSelectionRange(pos, pos);
				});
			} else {
				this.text = trimmedBefore + props.value + after;

				nextTick(() => {
					this.textarea.focus();
					const pos = trimmedBefore.length + props.value.length;
					this.textarea.setSelectionRange(pos, pos);
				});
			}
		} else if (isCompleteType('emojiComplete', props)) {
			const source = this.text;

			const before = source.substring(0, caret);
			const trimmedBefore = before.substring(0, before.lastIndexOf(':', before.length - 2));
			const after = source.substring(caret);

			this.text = trimmedBefore + props.value + after;

			nextTick(() => {
				this.textarea.focus();
				const pos = trimmedBefore.length + props.value.length;
				this.textarea.setSelectionRange(pos, pos);
			});
		} else if (isCompleteType('mfmTag', props)) {
			const source = this.text;

			const before = source.substring(0, caret ?? 0);
			const trimmedBefore = before.substring(0, before.lastIndexOf('$'));
			const after = source.substring(caret ?? 0);

			this.text = `${trimmedBefore}$[${props.value} ]${after}`;

			nextTick(() => {
				this.textarea.focus();
				const pos = trimmedBefore.length + (props.value.length + 3);
				this.textarea.setSelectionRange(pos, pos);
			});
		} else if (isCompleteType('mfmParam', props)) {
			const source = this.text;

			const before = source.substring(0, caret);
			const mfmParamMatch = MFM_PARAM_QUERY_REGEX.exec(before);
			// 引数部分 (`$[タグ名.` より後ろ) を置き換える
			const trimmedBefore = mfmParamMatch != null
				? before.substring(0, before.length - mfmParamMatch[2].length)
				: before;
			const after = source.substring(caret);

			this.text = `${trimmedBefore}${props.value}${after}`;

			nextTick(() => {
				this.textarea.focus();
				const pos = trimmedBefore.length + props.value.length;
				this.textarea.setSelectionRange(pos, pos);
			});
		}
	}
}
