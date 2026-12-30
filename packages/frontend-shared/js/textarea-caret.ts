/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type CaretCoordinates = {
	top: number;
	left: number;
	height: number;
};

const MIRROR_STYLE_PROPS = [
	'direction',
	'boxSizing',
	'width',
	'height',
	'overflowX',
	'overflowY',
	'borderTopWidth',
	'borderRightWidth',
	'borderBottomWidth',
	'borderLeftWidth',
	'borderStyle',
	'paddingTop',
	'paddingRight',
	'paddingBottom',
	'paddingLeft',
	'fontStyle',
	'fontVariant',
	'fontWeight',
	'fontStretch',
	'fontSize',
	'fontSizeAdjust',
	'lineHeight',
	'fontFamily',
	'textAlign',
	'textTransform',
	'textIndent',
	'textDecoration',
	'letterSpacing',
	'wordSpacing',
	'tabSize',
	'MozTabSize',
] as const;

export function getTextareaCaretCoordinates(
	element: HTMLTextAreaElement | HTMLInputElement,
	position: number,
): CaretCoordinates {
	if (typeof window === 'undefined' || !window.document?.body) {
		return { top: 0, left: 0, height: 0 };
	}

	const isInput = element.nodeName === 'INPUT';
	const isFirefox = 'mozInnerScreenX' in window;
	const div = window.document.createElement('div');
	div.id = 'input-textarea-caret-position-mirror-div';
	window.document.body.appendChild(div);

	try {
		const style = div.style;
		const computed = window.getComputedStyle(element);

		style.whiteSpace = isInput ? 'nowrap' : 'pre-wrap';
		if (!isInput) {
			style.wordWrap = 'break-word';
		}
		style.position = 'absolute';
		style.visibility = 'hidden';

		const computedRecord = computed as unknown as Record<string, string>;
		const styleRecord = style as unknown as Record<string, string>;
		for (let i = 0; i < MIRROR_STYLE_PROPS.length; i++) {
			const prop = MIRROR_STYLE_PROPS[i]!;
			if (isInput && prop === 'lineHeight') {
				if (computed.boxSizing === 'border-box') {
					const height = Number.parseFloat(computed.height);
					const outerHeight =
						(Number.parseFloat(computed.paddingTop) || 0)
						+ (Number.parseFloat(computed.paddingBottom) || 0)
						+ (Number.parseFloat(computed.borderTopWidth) || 0)
						+ (Number.parseFloat(computed.borderBottomWidth) || 0);
					const targetHeight = outerHeight + (Number.parseFloat(computed.lineHeight) || 0);
					if (!Number.isFinite(height)) {
						style.lineHeight = computed.lineHeight;
					} else if (height > targetHeight) {
						style.lineHeight = `${height - outerHeight}px`;
					} else if (height === targetHeight) {
						style.lineHeight = computed.lineHeight;
					} else {
						style.lineHeight = '0';
					}
				} else {
					style.lineHeight = computed.height;
				}
			} else {
				const value = computedRecord[prop];
				if (typeof value === 'string') {
					styleRecord[prop] = value;
				}
			}
		}

		if (isFirefox) {
			const parsedHeight = Number.parseFloat(computed.height);
			if (Number.isFinite(parsedHeight) && element.scrollHeight > parsedHeight) {
				style.overflowY = 'scroll';
			}
		} else {
			style.overflow = 'hidden';
		}

		const safePos = Math.max(0, Math.min(position, element.value.length));
		div.textContent = element.value.substring(0, safePos);
		if (isInput) {
			div.textContent = div.textContent.replace(/\s/g, '\u00a0');
		}

		const span = window.document.createElement('span');
		span.textContent = element.value.substring(safePos) || '.';
		div.appendChild(span);

		const borderTop = Number.parseFloat(computed.borderTopWidth) || 0;
		const borderLeft = Number.parseFloat(computed.borderLeftWidth) || 0;
		const lineHeight = Number.parseFloat(computed.lineHeight)
			|| Number.parseFloat(computed.fontSize)
			|| 16;

		return {
			top: span.offsetTop + borderTop,
			left: span.offsetLeft + borderLeft,
			height: lineHeight,
		};
	} finally {
		div.remove();
	}
}
