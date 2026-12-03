/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo } from 'react';
import { cx, h } from './h.js';
import composerStyles from './pakki-composer.module.scss';
import type {
	PakkiChannelSummary,
	PakkiNoteVisibility,
	PakkiReactionAcceptance,
} from './types.js';
import { i18n } from '@/i18n.js';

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

type PakkiComposerToolbarProps = {
	submitting: boolean;
	hasPoll: boolean;
	cwOpen: boolean;
	showAdvancedTools: boolean;
	visibility: PakkiNoteVisibility;
	localOnly: boolean;
	selectedChannel: PakkiChannelSummary | null;
	channels: PakkiChannelSummary[];
	reactionAcceptance: PakkiReactionAcceptance;
	maxLength: number;
	textLength: number;
	canSubmit: boolean;
	onClickUpload: () => void;
	onPickDrive: () => void;
	onTogglePoll: () => void;
	onPickEmoji: (anchorEl: HTMLElement | null) => void;
	onMentionUser: () => void;
	onToggleCw: () => void;
	onToggleAdvancedTools: () => void;
	onCycleVisibility: () => void;
	onToggleLocalOnly: () => void;
	onFocusChannels: () => void;
	onSelectChannel: (channelId: string) => void;
	onChangeReactionAcceptance: (value: PakkiReactionAcceptance) => void;
	onOpenFullEditor: () => void;
	onSubmit: () => void;
};

export const PakkiComposerToolbar = memo<PakkiComposerToolbarProps>(({
	submitting,
	hasPoll,
	cwOpen,
	showAdvancedTools,
	visibility,
	localOnly,
	selectedChannel,
	channels,
	reactionAcceptance,
	maxLength,
	textLength,
	canSubmit,
	onClickUpload,
	onPickDrive,
	onTogglePoll,
	onPickEmoji,
	onMentionUser,
	onToggleCw,
	onToggleAdvancedTools,
	onCycleVisibility,
	onToggleLocalOnly,
	onFocusChannels,
	onSelectChannel,
	onChangeReactionAcceptance,
	onOpenFullEditor,
	onSubmit,
}) => {
	const remaining = maxLength - textLength;
	const ratio = Math.min(1, textLength / Math.max(1, maxLength));
	const dashOffset = RING_CIRCUMFERENCE * (1 - ratio);
	const visInfo = getVisibilityInfo(visibility);
	const ringColor = remaining < 0
		? 'var(--MI_THEME-error)'
		: remaining <= 50
			? 'var(--MI_THEME-warn)'
			: 'var(--MI_THEME-fg)';

	return h('div', { className: composerStyles.composerToolbarStack },
		h('div', { className: composerStyles.composerToolbar },
			h('div', { className: composerStyles.composerTools },
				h('button', {
					type: 'button',
					disabled: submitting,
					className: composerStyles.pillToggle,
					title: `${i18n.ts.attachFile} (${i18n.ts.upload})`,
					'aria-label': `${i18n.ts.attachFile} (${i18n.ts.upload})`,
					onClick: onClickUpload,
				}, h('i', { className: 'ti ti-upload' })),
				h('button', {
					type: 'button',
					disabled: submitting,
					className: cx(composerStyles.pillToggle, hasPoll && composerStyles.pillToggleActive),
					'aria-pressed': hasPoll,
					title: i18n.ts.poll,
					'aria-label': i18n.ts.poll,
					onClick: onTogglePoll,
				}, h('i', { className: 'ti ti-chart-arrows' })),
				h('button', {
					type: 'button',
					disabled: submitting,
					className: composerStyles.pillToggle,
					title: i18n.ts.emoji,
					'aria-label': i18n.ts.emoji,
					onClick: (ev) => onPickEmoji(ev.currentTarget),
				}, h('i', { className: 'ti ti-mood-smile' })),
				!selectedChannel && h('button', {
					type: 'button',
					disabled: submitting,
					className: cx(composerStyles.pillToggle, composerStyles.pillToggleActive),
					'aria-label': `${i18n.ts.visibility}: ${visInfo.label}`,
					title: i18n.ts.visibility,
					onClick: onCycleVisibility,
				},
				h('i', { className: visInfo.icon }),
				h('span', null, visInfo.label),
				),
				h('button', {
					type: 'button',
					disabled: submitting,
					className: cx(composerStyles.pillToggle, showAdvancedTools && composerStyles.pillToggleActive),
					'aria-expanded': showAdvancedTools,
					'aria-label': i18n.ts.more,
					title: i18n.ts.more,
					'data-pakki-composer-more': 'true',
					onClick: onToggleAdvancedTools,
				}, h('i', { className: 'ti ti-dots' })),
			),

			h('div', { className: composerStyles.composerSubmitGroup },
				textLength > 0 && h('div', { className: composerStyles.charRingWrap },
					remaining <= 120 && h('span', {
						className: cx(
							composerStyles.charCount,
							remaining <= 50 && remaining >= 0 && composerStyles.charCountWarn,
							remaining < 0 && composerStyles.charCountOver,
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
				h('button', {
					type: 'button',
					disabled: !canSubmit,
					className: composerStyles.postButton,
					'data-pakki-quick-submit': 'true',
					onClick: onSubmit,
				}, i18n.ts.note),
			),
		),

		showAdvancedTools && h('div', { className: composerStyles.composerAdvancedRow },
			h('button', {
				type: 'button',
				disabled: submitting,
				className: composerStyles.pillToggle,
				title: `${i18n.ts.attachFile} (${i18n.ts.fromDrive})`,
				'aria-label': `${i18n.ts.attachFile} (${i18n.ts.fromDrive})`,
				onClick: onPickDrive,
			}, h('i', { className: 'ti ti-cloud' })),
			h('button', {
				type: 'button',
				disabled: submitting,
				className: composerStyles.pillToggle,
				title: i18n.ts.mention,
				'aria-label': i18n.ts.mention,
				onClick: onMentionUser,
			}, h('i', { className: 'ti ti-at' })),
			h('button', {
				type: 'button',
				disabled: submitting,
				className: cx(composerStyles.pillToggle, cwOpen && composerStyles.pillToggleActive),
				'aria-pressed': cwOpen,
				title: i18n.ts.useCw,
				'aria-label': i18n.ts.useCw,
				onClick: onToggleCw,
			}, h('i', { className: 'ti ti-eye-off' })),
			!selectedChannel && visibility !== 'specified' && h('button', {
				type: 'button',
				disabled: submitting,
				className: cx(composerStyles.pillToggle, localOnly && composerStyles.pillToggleActive),
				'aria-pressed': localOnly,
				title: i18n.ts._visibility.disableFederation,
				'aria-label': i18n.ts._visibility.disableFederation,
				onClick: onToggleLocalOnly,
			}, h('i', { className: localOnly ? 'ti ti-rocket-off' : 'ti ti-rocket' })),
			h('select', {
				value: selectedChannel?.id ?? '',
				disabled: submitting,
				className: cx(composerStyles.compactSelect, Boolean(selectedChannel) && composerStyles.compactSelectActive),
				'aria-label': i18n.ts.channel,
				title: i18n.ts.channel,
				onFocus: onFocusChannels,
				onClick: onFocusChannels,
				onChange: (ev) => onSelectChannel(ev.target.value),
			},
			h('option', { value: '' }, i18n.ts.channel),
			channels.map((ch) => h('option', { key: ch.id, value: ch.id }, ch.name)),
			),
			h('select', {
				value: reactionAcceptance ?? '',
				disabled: submitting,
				className: cx(composerStyles.compactSelect, reactionAcceptance != null && composerStyles.compactSelectActive),
				'aria-label': i18n.ts.reactionAcceptance,
				title: i18n.ts.reactionAcceptance,
				onChange: (ev) => {
					const val = ev.target.value;
					onChangeReactionAcceptance(val === '' ? null : (val as Exclude<PakkiReactionAcceptance, null>));
				},
			},
			h('option', { value: '' }, i18n.ts.reactionAcceptance),
			h('option', { value: 'likeOnlyForRemote' }, i18n.ts.likeOnlyForRemote),
			h('option', { value: 'nonSensitiveOnly' }, i18n.ts.nonSensitiveOnly),
			h('option', { value: 'nonSensitiveOnlyForLocalLikeOnlyForRemote' }, i18n.ts.nonSensitiveOnlyForLocalLikeOnlyForRemote),
			h('option', { value: 'likeOnly' }, i18n.ts.likeOnly),
			),
			h('button', {
				type: 'button',
				className: composerStyles.pillToggle,
				title: i18n.ts._pakki.openFullComposer,
				'aria-label': i18n.ts._pakki.openFullComposer,
				onClick: onOpenFullEditor,
			}, h('i', { className: 'ti ti-maximize' })),
		),
	);
});
