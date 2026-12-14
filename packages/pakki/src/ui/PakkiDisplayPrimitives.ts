/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useOptionalPakkiBridge } from '../core/host-context.js';
import { pakkiI18n } from '../core/runtime.js';
import { formatPakkiNumber } from '../note/pakki-note-actions.js';
import { formatPakkiBytes } from '../note/note-context.js';
import { cx, h } from '../shell/h.js';
import styles from './pakki-display-primitives.module.scss';
import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactNode } from 'react';

export { formatPakkiBytes as formatPakkiFileBytes };

function isPlainObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isCollapsable(v: unknown): boolean {
	if (Array.isArray(v)) return v.length > 0;
	if (isPlainObject(v)) return Object.keys(v).length > 0;
	return false;
}

function ObjectValueNode({
	value,
	initialCollapsed = false,
}: {
	value: unknown;
	initialCollapsed?: boolean;
}): ReactNode {
	const [collapsedKeys, setCollapsedKeys] = useState<Record<string, boolean>>(() => {
		if (!isPlainObject(value)) return {};
		const init: Record<string, boolean> = {};
		for (const key of Object.keys(value)) {
			init[key] = initialCollapsed ? true : isCollapsable(value[key]);
		}
		return init;
	});

	const toggleKey = useCallback((key: string) => {
		setCollapsedKeys((prev) => ({
			...prev,
			[key]: !prev[key],
		}));
	}, []);

	if (value === null) {
		return h('div', { className: styles.nullVal }, 'null');
	}
	if (value === undefined) {
		return h('div', { className: styles.nullVal }, 'undefined');
	}
	if (typeof value === 'boolean') {
		return h('div', {
			className: cx(styles.booleanVal, value ? styles.booleanTrue : styles.booleanFalse),
		}, value ? 'true' : 'false');
	}
	if (typeof value === 'string') {
		return h('div', { className: styles.stringVal }, `"${value}"`);
	}
	if (typeof value === 'number') {
		return h('div', { className: styles.numberVal }, formatPakkiNumber(value));
	}
	if (Array.isArray(value)) {
		if (value.length === 0) {
			return h('div', { className: styles.emptyVal }, '[]');
		}
		return h('div', { className: styles.collection },
			value.map((item, idx) => h('div', { key: idx, className: styles.arrayElement },
				`${idx + 1}: `,
				h(ObjectValueNode, { value: item, initialCollapsed: true }),
			)),
		);
	}
	if (isPlainObject(value)) {
		const keys = Object.keys(value);
		if (keys.length === 0) {
			return h('div', { className: styles.emptyVal }, '{}');
		}
		return h('div', { className: styles.collection },
			keys.map((k) => {
				const child = value[k];
				const canCollapse = isCollapsable(child);
				const isCollapsed = Boolean(collapsedKeys[k]);
				const previewLabel = typeof child === 'string'
					? '"..."'
					: Array.isArray(child)
						? '[...]'
						: '{...}';

				return h('div', { key: k, className: styles.kvRow },
					h('button', {
						type: 'button',
						className: cx('_button', styles.kvToggle, canCollapse && styles.kvToggleVisible),
						'aria-expanded': canCollapse ? !isCollapsed : undefined,
						onClick: () => toggleKey(k),
					}, isCollapsed ? '+' : '-'),
					h('div', { className: styles.kvKey }, `${k}:`),
					isCollapsed
						? h('div', { className: styles.kvVal },
							h('button', {
								type: 'button',
								className: '_button',
								onClick: () => toggleKey(k),
							}, previewLabel),
						)
						: h('div', { className: styles.kvVal },
							h(ObjectValueNode, { value: child }),
						),
				);
			}),
		);
	}
	return h('div', { className: styles.nullVal }, String(value));
}

export type PakkiObjectViewProps = {
	value: Record<string, unknown> | unknown;
	className?: string;
	style?: CSSProperties;
};

export function PakkiObjectView({
	value,
	className,
	style,
}: PakkiObjectViewProps) {
	return h('div', {
		className: cx('_selectable', '_monospace', styles.objectView, className),
		style,
	}, h(ObjectValueNode, { value }));
}

export type PakkiOmitProps = {
	maxHeight?: number;
	children?: ReactNode;
	className?: string;
	style?: CSSProperties;
};

export function PakkiOmit({
	maxHeight = 200,
	children,
	className,
	style,
}: PakkiOmitProps) {
	const rootRef = useRef<HTMLDivElement | null>(null);
	const [omitted, setOmitted] = useState(false);
	const ignoreOmitRef = useRef(false);

	useEffect(() => {
		const el = rootRef.current;
		if (!el) return undefined;

		const check = () => {
			if (ignoreOmitRef.current) return;
			if (el.offsetHeight > maxHeight) {
				setOmitted(true);
			}
		};
		check();

		if (typeof window.ResizeObserver !== 'function') return undefined;
		const observer = new window.ResizeObserver(check);
		observer.observe(el);
		return () => observer.disconnect();
	}, [maxHeight, children]);

	const handleExpand = useCallback(() => {
		ignoreOmitRef.current = true;
		setOmitted(false);
	}, []);

	return h('div', {
		ref: rootRef,
		className: cx(styles.omitRoot, omitted && styles.omitCollapsed, className),
		style: omitted ? { ...style, maxHeight: `${maxHeight}px` } : style,
	},
	children,
	omitted && h('button', {
		type: 'button',
		className: cx('_button', styles.omitFade),
		onClick: handleExpand,
	}, h('span', { className: styles.omitFadeLabel }, pakkiI18n.ts.showMore)),
	);
}

export type PakkiRolePreviewItem = {
	id: string;
	name: string;
	color?: string | null;
	iconUrl?: string | null;
	description?: string | null;
	isAdministrator?: boolean;
	isModerator?: boolean;
	isPublic?: boolean;
	target?: string;
	usersCount?: number;
};

export type PakkiRolePreviewProps = {
	role: PakkiRolePreviewItem;
	forModeration?: boolean;
	detailed?: boolean;
	className?: string;
	style?: CSSProperties;
	onNavigate?: (path: string) => void;
};

export function PakkiRolePreview({
	role,
	forModeration = false,
	detailed = true,
	className,
	style,
	onNavigate,
}: PakkiRolePreviewProps) {
	const bridge = useOptionalPakkiBridge();
	const to = forModeration ? `/admin/roles/${role.id}` : `/roles/${role.id}`;

	const handleClick = useCallback((ev: ReactMouseEvent<HTMLAnchorElement>) => {
		if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		if (onNavigate) {
			ev.preventDefault();
			onNavigate(to);
		} else if (bridge) {
			ev.preventDefault();
			bridge.actions.navigate(to);
		}
	}, [bridge, onNavigate, to]);

	return h('a', {
		href: to,
		className: cx(styles.roleRoot, className),
		style: {
			...style,
			'--role-color': role.color ?? 'var(--MI_THEME-accent)',
		} as CSSProperties,
		tabIndex: -1,
		onClick: handleClick,
	},
	forModeration && h('i', {
		className: cx(
			'ti',
			role.isPublic ? 'ti-world' : 'ti-lock',
			styles.roleModIcon,
			role.isPublic ? styles.roleModPublic : styles.roleModPrivate,
		),
		'aria-hidden': true,
	}),
	h('div', { className: styles.roleBody },
		h('div', { className: styles.roleTitle },
			h('span', { className: styles.roleIcon },
				role.iconUrl
					? h('img', { className: styles.roleBadge, src: role.iconUrl, alt: '' })
					: role.isAdministrator
						? h('i', { className: 'ti ti-crown', style: { color: 'var(--MI_THEME-accent)' }, 'aria-hidden': true })
						: role.isModerator
							? h('i', { className: 'ti ti-shield', style: { color: 'var(--MI_THEME-accent)' }, 'aria-hidden': true })
							: h('i', { className: 'ti ti-user', style: { opacity: 0.7 }, 'aria-hidden': true }),
			),
			h('span', { className: styles.roleName }, role.name),
			detailed && role.target != null && (
				role.target === 'manual' && role.usersCount != null
					? h('span', { className: styles.roleUsers }, pakkiI18n.tsx.nUsers({ n: role.usersCount }))
					: role.target === 'conditional'
						? h('span', { className: styles.roleUsers }, pakkiI18n.tsx.nUsers({ n: '?' }))
						: null
			),
		),
		role.description != null && role.description !== '' && h('div', { className: styles.roleDescription }, role.description),
	),
	);
}
