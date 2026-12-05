/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { CSSProperties, ReactNode } from 'react';
import { useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiSystemIcon } from '../../overlays/PakkiSystemIcon.js';
import type { PakkiSystemIconType } from '../../overlays/PakkiSystemIcon.js';
import { cx, h } from '../../shell/h.js';
import styles from './pakki-pages-shared.module.scss';

export type PakkiResultType = 'empty' | 'notFound' | 'error';

export type PakkiResultProps = {
	type: PakkiResultType;
	text?: string;
	children?: ReactNode;
	className?: string;
	style?: CSSProperties;
};

const ICON_TYPE_BY_RESULT: Record<PakkiResultType, PakkiSystemIconType> = {
	empty: 'info',
	notFound: 'question',
	error: 'error',
};

export function PakkiResult({
	type,
	text,
	children,
	className,
	style,
}: PakkiResultProps) {
	const snapshot = useOptionalPakkiSnapshot();

	const customImageUrl = type === 'empty'
		? snapshot?.infoImageUrl
		: type === 'notFound'
			? snapshot?.notFoundImageUrl
			: snapshot?.serverErrorImageUrl;

	const defaultText = type === 'empty'
		? pakkiI18n.ts.nothing
		: type === 'notFound'
			? pakkiI18n.ts.notFound
			: pakkiI18n.ts.somethingHappened;

	return h('div', {
		className: cx('_gaps', styles.resultRoot, className),
		style,
		'data-pakki-result': type,
	},
	customImageUrl
		? h('img', {
			src: customImageUrl,
			alt: '',
			draggable: false,
			className: styles.resultImg,
		})
		: h(PakkiSystemIcon, {
			type: ICON_TYPE_BY_RESULT[type],
			className: styles.resultIcon,
		}),
	h('div', { className: styles.resultText }, text ?? defaultText),
	children,
	);
}
