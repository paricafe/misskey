/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { CSSProperties } from 'react';
import { cx, h } from '../shell/h.js';
import styles from './pakki-overlays.module.scss';

export type PakkiSystemIconType = 'info' | 'question' | 'success' | 'warn' | 'error' | 'waiting';

export function PakkiSystemIcon({
	type,
	className,
	style,
}: {
	type: PakkiSystemIconType;
	className?: string;
	style?: CSSProperties;
}) {
	if (type === 'info') {
		return h('svg', { className: cx(styles.sysIcon, styles.sysIconInfo, className), style, viewBox: '0 0 160 160' },
			h('path', { d: 'M80,108L80,72', pathLength: 1, className: cx(styles.sysIconLine, styles.sysIconAnimLine) }),
			h('path', { d: 'M80,52L80,52', className: cx(styles.sysIconLine, styles.sysIconAnimFade) }),
			h('circle', { cx: 80, cy: 80, r: 56, pathLength: 1, className: cx(styles.sysIconLine, styles.sysIconAnimCircle) }),
		);
	}
	if (type === 'question') {
		return h('svg', { className: cx(styles.sysIcon, styles.sysIconQuestion, className), style, viewBox: '0 0 160 160' },
			h('path', { d: 'M80,92L79.991,84C88.799,83.98 96,76.962 96,68C96,59.038 88.953,52 79.991,52C71.03,52 64,59.038 64,68', pathLength: 1, className: cx(styles.sysIconLine, styles.sysIconAnimLine) }),
			h('path', { d: 'M80,108L80,108', className: cx(styles.sysIconLine, styles.sysIconAnimFade) }),
			h('circle', { cx: 80, cy: 80, r: 56, pathLength: 1, className: cx(styles.sysIconLine, styles.sysIconAnimCircle) }),
		);
	}
	if (type === 'success') {
		return h('svg', { className: cx(styles.sysIcon, styles.sysIconSuccess, className), style, viewBox: '0 0 160 160' },
			h('path', { d: 'M62,80L74,92L98,68', pathLength: 1, className: cx(styles.sysIconLine, styles.sysIconAnimLine) }),
			h('circle', { cx: 80, cy: 80, r: 56, pathLength: 1, className: cx(styles.sysIconLine, styles.sysIconAnimCircle) }),
		);
	}
	if (type === 'warn') {
		return h('svg', { className: cx(styles.sysIcon, styles.sysIconWarn, className), style, viewBox: '0 0 160 160' },
			h('path', { d: 'M80,64L80,88', pathLength: 1, className: cx(styles.sysIconLine, styles.sysIconAnimLine) }),
			h('path', { d: 'M80,108L80,108', className: cx(styles.sysIconLine, styles.sysIconAnimFade) }),
			h('path', { d: 'M92,28L144,116C148.709,124.65 144.083,135.82 136,136L24,136C15.917,135.82 11.291,124.65 16,116L68,28C73.498,19.945 86.771,19.945 92,28Z', pathLength: 1, className: cx(styles.sysIconLine, styles.sysIconAnimLine) }),
		);
	}
	if (type === 'error') {
		return h('svg', { className: cx(styles.sysIcon, styles.sysIconError, className), style, viewBox: '0 0 160 160' },
			h('path', { d: 'M63,63L96,96', pathLength: 1, style: { animationDuration: '0.3s' }, className: cx(styles.sysIconLine, styles.sysIconAnimLine) }),
			h('path', { d: 'M96,63L63,96', pathLength: 1, style: { animationDuration: '0.3s', animationDelay: '0.2s' }, className: cx(styles.sysIconLine, styles.sysIconAnimLine) }),
			h('circle', { cx: 80, cy: 80, r: 56, pathLength: 1, className: cx(styles.sysIconLine, styles.sysIconAnimCircle) }),
		);
	}
	return h('svg', { className: cx(styles.sysIcon, styles.sysIconWaiting, className), style, viewBox: '0 0 160 160' },
		h('circle', { cx: 80, cy: 80, r: 56, pathLength: 1, className: cx(styles.sysIconLine, styles.sysIconAnimWaiting) }),
		h('circle', { cx: 80, cy: 80, r: 56, style: { opacity: 0.25 }, className: styles.sysIconLine }),
	);
}

export function PakkiEllipsis({ isStatic = false }: { isStatic?: boolean } = {}) {
	return h('span', { className: cx(styles.ellipsisRoot, isStatic && styles.ellipsisStatic) },
		h('span', { className: styles.ellipsisDot }, '.'),
		h('span', { className: styles.ellipsisDot }, '.'),
		h('span', { className: styles.ellipsisDot }, '.'),
	);
}
