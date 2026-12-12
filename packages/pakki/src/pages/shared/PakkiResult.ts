/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useState } from 'react';
import { useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiSystemIcon } from '../../overlays/PakkiSystemIcon.js';
import { cx, h } from '../../shell/h.js';
import styles from './pakki-pages-shared.module.scss';
import type { PakkiEmptyIconType } from '../../overlays/PakkiSystemIcon.js';
import type { CSSProperties, ReactNode } from 'react';

export type PakkiResultType = 'empty' | 'notFound' | 'error';

export type PakkiResultProps = {
	type: PakkiResultType;
	emptyIcon?: PakkiEmptyIconType;
	text?: string;
	children?: ReactNode;
	className?: string;
	style?: CSSProperties;
};

export function PakkiResult({
	type,
	emptyIcon = 'empty',
	text,
	children,
	className,
	style,
}: PakkiResultProps) {
	const snapshot = useOptionalPakkiSnapshot();
	const [failedImage, setFailedImage] = useState<string>();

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

	const icon = h(PakkiSystemIcon, {
		type: type === 'empty' ? emptyIcon : type,
		className: styles.resultIcon,
	});

	return h('div', {
		className: cx('_gaps', styles.resultRoot, className),
		style,
		'data-pakki-result': type,
	},
	customImageUrl
		? h('div', { className: styles.resultArtwork },
			customImageUrl === failedImage
				? icon
				: h('img', {
					src: customImageUrl,
					onError: () => setFailedImage(customImageUrl),
					alt: '',
					draggable: false,
					className: styles.resultImg,
				}),
		)
		: icon,
	h('div', { className: styles.resultText }, text ?? defaultText),
	children,
	);
}
