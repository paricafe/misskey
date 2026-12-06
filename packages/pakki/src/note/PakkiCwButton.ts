/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo } from 'react';
import { pakkiI18n } from '../core/runtime.js';
import { cx, h } from '../shell/h.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import styles from './pakki-cw-button.module.scss';
import type * as Misskey from 'misskey-js';
import type { CSSProperties } from 'react';

export type PakkiCwButtonProps = {
	modelValue: boolean;
	onUpdateModelValue: (value: boolean) => void;
	text: string | null;
	renote?: Misskey.entities.Note | null;
	files?: Misskey.entities.DriveFile[];
	poll?: Misskey.entities.Note['poll'] | Record<string, unknown> | null;
	className?: string;
	style?: CSSProperties;
};

export function PakkiCwButton({
	modelValue,
	onUpdateModelValue,
	text,
	renote,
	files,
	poll,
	className,
	style,
}: PakkiCwButtonProps) {
	const label = useMemo(() => {
		const parts: string[] = [];
		if (text) parts.push(pakkiI18n.tsx._cw.chars({ count: text.length }));
		if (renote) parts.push(pakkiI18n.ts.quote);
		if (files && files.length !== 0) parts.push(pakkiI18n.tsx._cw.files({ count: files.length }));
		if (poll != null) parts.push(pakkiI18n.ts.poll);
		return parts.join(' / ');
	}, [files, poll, renote, text]);

	return h(PakkiButton, {
		rounded: true,
		full: true,
		small: true,
		className: cx(className),
		style,
		onClick: (ev) => {
			ev.stopPropagation();
			onUpdateModelValue(!modelValue);
		},
	},
	h('b', null, modelValue ? pakkiI18n.ts._cw.hide : pakkiI18n.ts._cw.show),
	!modelValue && h('span', { className: styles.label }, label),
	);
}
