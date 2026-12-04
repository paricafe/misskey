/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, createElement, type CSSProperties } from 'react';
import { pakkiIcons, type PakkiIconAstNode } from 'virtual:pakki-icons';
import { cx } from '@/shell/h.js';
import styles from '@/ui/icon.module.scss';

export type PakkiIconMotion = 'none' | 'pop' | 'ring' | 'nudge' | 'spin';

export type IconProps = {
	name: string;
	filled?: boolean;
	size?: number | string;
	strokeWidth?: number;
	motion?: PakkiIconMotion;
	spin?: boolean;
	title?: string;
	className?: string;
	style?: CSSProperties;
};

export function normalizeIconSlug(raw: string): string {
	let slug = raw.trim();
	for (const part of slug.split(/\s+/)) {
		if (part.startsWith('ti-') && part !== 'ti-fw' && part !== 'ti-lg' && part !== 'ti-spin') {
			slug = part.slice(3);
			break;
		}
	}
	if (slug.startsWith('ti-')) slug = slug.slice(3);
	return slug || 'circle';
}

function opticalStrokeForSize(size: number | string | undefined, explicit?: number): number {
	if (explicit != null) return explicit;
	if (typeof size === 'number') {
		if (size <= 16) return 2.1;
		if (size <= 20) return 1.9;
		return 1.75;
	}
	return 1.9;
}

const ATTR_MAP: Record<string, string> = {
	'stroke-width': 'strokeWidth',
	'stroke-linecap': 'strokeLinecap',
	'stroke-linejoin': 'strokeLinejoin',
	'fill-rule': 'fillRule',
	'clip-rule': 'clipRule',
};

function renderAstNodes(nodes: readonly PakkiIconAstNode[], isFilled: boolean) {
	return nodes.map(([tag, attrs], index) => {
		const normalized: Record<string, string | number> = { key: index };
		for (const [k, v] of Object.entries(attrs)) {
			if (isFilled && (k === 'stroke' || k === 'stroke-width')) continue;
			const reactKey = ATTR_MAP[k] ?? k;
			normalized[reactKey] = v;
		}
		if (isFilled && attrs.fill == null && tag === 'path') {
			normalized.fill = 'currentColor';
		}
		return createElement(tag, normalized);
	});
}

export const Icon = memo(({
	name,
	filled = false,
	size = '1.08em',
	strokeWidth,
	motion = 'none',
	spin = false,
	title,
	className,
	style,
}: IconProps) => {
	const rawSlug = normalizeIconSlug(name);
	const wantsFilled = filled || rawSlug.endsWith('-filled');
	const baseSlug = rawSlug.endsWith('-filled') ? rawSlug.slice(0, -'-filled'.length) : rawSlug;
	const entry = pakkiIcons[rawSlug] ?? pakkiIcons[baseSlug];
	const filledNodes = entry?.[1];
	const outlineNodes = entry?.[0];
	const useFilled = wantsFilled && Boolean(filledNodes);
	const nodes = (useFilled ? filledNodes : outlineNodes) ?? null;

	const resolvedStroke = opticalStrokeForSize(size, strokeWidth);
	const motionClass = spin || motion === 'spin'
		? styles.iconSpin
		: motion === 'pop'
			? styles.iconMotionPop
			: motion === 'ring'
				? styles.iconMotionRing
				: motion === 'nudge'
					? styles.iconMotionNudge
					: undefined;

	const svgStyle: CSSProperties = {
		width: typeof size === 'number' ? `${size}px` : size,
		height: typeof size === 'number' ? `${size}px` : size,
		...style,
	};

	return (
		<svg
			viewBox="0 0 24 24"
			width={typeof size === 'number' ? size : undefined}
			height={typeof size === 'number' ? size : undefined}
			fill={useFilled ? 'currentColor' : 'none'}
			stroke={useFilled ? 'none' : 'currentColor'}
			strokeWidth={useFilled ? undefined : resolvedStroke}
			strokeLinecap={useFilled ? undefined : 'round'}
			strokeLinejoin={useFilled ? undefined : 'round'}
			className={cx(styles.icon, motionClass, className)}
			style={svgStyle}
			data-pakki-icon={baseSlug}
			data-pakki-icon-filled={useFilled ? 'true' : 'false'}
			aria-hidden={title ? undefined : 'true'}
			role={title ? 'img' : undefined}
		>
			{title && <title>{title}</title>}
			{nodes ? renderAstNodes(nodes, useFilled) : <circle cx="12" cy="12" r="7" />}
		</svg>
	);
});
