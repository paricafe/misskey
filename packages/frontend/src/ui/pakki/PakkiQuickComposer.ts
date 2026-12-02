/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { cx, h } from './h.js';
import styles from './pakki-components.module.scss';
import type { PakkiBridgeActions, PakkiNoteVisibility, PakkiSnapshot } from './types.js';
import { i18n } from '@/i18n.js';

type PakkiQuickComposerProps = {
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
};

const VISIBILITY_CYCLE: readonly PakkiNoteVisibility[] = ['public', 'home', 'followers'];
const RING_RADIUS = 10;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function getVisibilityInfo(visibility: PakkiNoteVisibility): { icon: string; label: string } {
	switch (visibility) {
		case 'public':
			return { icon: 'ti ti-world', label: i18n.ts._visibility.public };
		case 'home':
			return { icon: 'ti ti-home', label: i18n.ts._visibility.home };
		case 'followers':
			return { icon: 'ti ti-lock', label: i18n.ts._visibility.followers };
		case 'specified':
			return { icon: 'ti ti-mail', label: i18n.ts._visibility.specified };
	}
}

export const PakkiQuickComposer = memo<PakkiQuickComposerProps>(({ snapshot, actions }) => {
	const user = snapshot.user;
	const [expandedMobile, setExpandedMobile] = useState(false);
	const [text, setText] = useState('');
	const [cwOpen, setCwOpen] = useState(false);
	const [cw, setCw] = useState('');
	const [visibility, setVisibility] = useState<PakkiNoteVisibility>(snapshot.defaultVisibility);
	const [localOnly, setLocalOnly] = useState(snapshot.defaultLocalOnly);
	const [submitting, setSubmitting] = useState(false);
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);

	useEffect(() => {
		setVisibility(snapshot.defaultVisibility);
	}, [snapshot.defaultVisibility]);

	useEffect(() => {
		setLocalOnly(snapshot.defaultLocalOnly);
	}, [snapshot.defaultLocalOnly]);

	useEffect(() => {
		const el = textareaRef.current;
		if (!el) return;
		el.style.height = 'auto';
		el.style.height = `${Math.min(el.scrollHeight, 280)}px`;
	}, [text]);

	const openFullEditor = useCallback(() => {
		void actions.openCompose({
			initialText: text || undefined,
			initialCw: cwOpen && cw ? cw : undefined,
			initialVisibility: visibility,
			initialLocalOnly: localOnly,
		});
	}, [actions, cw, cwOpen, localOnly, text, visibility]);

	const handleCycleVisibility = useCallback(() => {
		const idx = VISIBILITY_CYCLE.indexOf(visibility);
		const next = VISIBILITY_CYCLE[(idx + 1) % VISIBILITY_CYCLE.length];
		setVisibility(next);
	}, [visibility]);

	const remaining = snapshot.maxNoteTextLength - text.length;
	const canSubmit = !submitting && text.trim().length > 0 && remaining >= 0;

	const submitNote = useCallback(async () => {
		if (!canSubmit) return;
		setSubmitting(true);
		const ok = await actions.publishQuickNote({
			text,
			cw: cwOpen && cw.trim().length > 0 ? cw : null,
			visibility,
			localOnly,
		});
		setSubmitting(false);
		if (ok) {
			setText('');
			setCw('');
			setCwOpen(false);
		}
	}, [actions, canSubmit, cw, cwOpen, localOnly, text, visibility]);

	if (!snapshot.isTimelineRoute || !user) {
		return null;
	}

	if (snapshot.viewport === 'mobile' && !expandedMobile) {
		return h('button', {
			type: 'button',
			className: styles.composerCompactPill,
			onClick: () => setExpandedMobile(true),
		},
		h('img', {
			src: user.avatarUrl,
			alt: user.name ?? user.username,
			className: styles.composerAvatar,
		}),
		h('span', null, i18n.ts._postForm._placeholders.a),
		);
	}

	const ratio = Math.min(1, text.length / Math.max(1, snapshot.maxNoteTextLength));
	const dashOffset = RING_CIRCUMFERENCE * (1 - ratio);
	const visInfo = getVisibilityInfo(visibility);
	const ringColor = remaining < 0
		? 'var(--MI_THEME-error)'
		: remaining <= 50
			? 'var(--MI_THEME-warn)'
			: 'var(--MI_THEME-fg)';

	return h('section', {
		className: styles.composer,
		'aria-label': i18n.ts.note,
	},
	h('img', {
		src: user.avatarUrl,
		alt: user.name ?? user.username,
		className: styles.composerAvatar,
	}),
	h('div', { className: styles.composerBody },
		h('div', { className: cx(styles.cwReveal, cwOpen && styles.cwRevealOpen) },
			h('div', { className: styles.cwInner },
				h('input', {
					type: 'text',
					value: cw,
					disabled: submitting,
					className: styles.cwInput,
					placeholder: i18n.ts.annotation,
					'aria-label': i18n.ts.annotation,
					onChange: (ev) => setCw(ev.target.value),
				}),
			),
		),

		h('textarea', {
			ref: textareaRef,
			value: text,
			disabled: submitting,
			rows: 2,
			className: styles.composerTextarea,
			placeholder: i18n.ts._postForm._placeholders.a,
			'aria-label': i18n.ts.note,
			'data-pakki-quick-composer-input': 'true',
			onChange: (ev) => setText(ev.target.value),
			onKeyDown: (ev) => {
				if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
					ev.preventDefault();
					void submitNote();
				}
			},
		}),

		h('div', { className: styles.composerToolbar },
			h('div', { className: styles.composerTools },
				h('button', {
					type: 'button',
					className: cx(styles.pillToggle, styles.pillToggleActive),
					'aria-label': `${i18n.ts.visibility}: ${visInfo.label}`,
					title: i18n.ts.visibility,
					onClick: handleCycleVisibility,
				},
				h('i', { className: visInfo.icon }),
				h('span', null, visInfo.label),
				),
				h('button', {
					type: 'button',
					className: cx(styles.pillToggle, localOnly && styles.pillToggleActive),
					'aria-pressed': localOnly,
					title: i18n.ts._visibility.disableFederation,
					onClick: () => setLocalOnly((prev) => !prev),
				},
				h('i', { className: localOnly ? 'ti ti-rocket-off' : 'ti ti-rocket' }),
				),
				h('button', {
					type: 'button',
					className: cx(styles.pillToggle, cwOpen && styles.pillToggleActive),
					'aria-pressed': cwOpen,
					title: i18n.ts.useCw,
					onClick: () => setCwOpen((prev) => !prev),
				},
				h('i', { className: 'ti ti-eye-off' }),
				),
				h('button', {
					type: 'button',
					className: styles.pillToggle,
					title: i18n.ts._pakki.openFullComposer,
					'aria-label': i18n.ts._pakki.openFullComposer,
					onClick: openFullEditor,
				},
				h('i', { className: 'ti ti-arrows-diagonal' }),
				),
			),

			h('div', { className: styles.composerSubmitGroup },
				text.length > 0 && h('div', { className: styles.charRingWrap },
					remaining <= 120 && h('span', {
						className: cx(
							styles.charCount,
							remaining <= 50 && remaining >= 0 && styles.charCountWarn,
							remaining < 0 && styles.charCountOver,
						),
					}, String(remaining)),
					h('svg', {
						width: 24,
						height: 24,
						viewBox: '0 0 24 24',
						'aria-hidden': true,
					},
					h('circle', {
						cx: 12,
						cy: 12,
						r: RING_RADIUS,
						fill: 'none',
						stroke: 'var(--pakki-border-strong)',
						strokeWidth: 2,
					}),
					h('circle', {
						cx: 12,
						cy: 12,
						r: RING_RADIUS,
						fill: 'none',
						stroke: ringColor,
						strokeWidth: 2,
						strokeLinecap: 'round',
						strokeDasharray: String(RING_CIRCUMFERENCE),
						strokeDashoffset: String(dashOffset),
						transform: 'rotate(-90 12 12)',
					}),
					),
				),
				snapshot.viewport === 'mobile' && h('button', {
					type: 'button',
					className: styles.pillToggle,
					onClick: () => setExpandedMobile(false),
				}, i18n.ts.close),
				h('button', {
					type: 'button',
					disabled: !canSubmit,
					className: styles.postButton,
					'data-pakki-quick-submit': 'true',
					onClick: () => void submitNote(),
				}, i18n.ts.note),
			),
		),
	),
	);
});
