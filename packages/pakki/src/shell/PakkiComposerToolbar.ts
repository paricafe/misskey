/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo } from 'react';
import { PakkiAttachmentButton } from '../composer/PakkiAttachmentButton.js';
import { PakkiPostFormTextCounter } from '../composer/PakkiPostFormTextCounter.js';
import { i18n } from '../core/runtime.js';
import { cx, h } from './h.js';
import composerStyles from './pakki-composer.module.scss';
import type { ChangeEvent } from 'react';
import type {
	PakkiNoteVisibility,
	PakkiReactionAcceptance,
} from '../core/types.js';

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
	canExpand: boolean;
	needsFullEditor: boolean;
	visibility: PakkiNoteVisibility;
	localOnly: boolean;
	reactionAcceptance: PakkiReactionAcceptance;
	maxLength: number;
	textLength: number;
	canSubmit: boolean;
	onClickUpload: () => void;
	onPickDrive: () => void | Promise<void>;
	onAttachmentOpenChange?: (open: boolean) => void;
	onTogglePoll: () => void;
	onPickEmoji: (anchorEl: HTMLElement | null) => void;
	onToggleCw: () => void;
	onToggleAdvancedTools: () => void;
	onPickVisibility: (anchorEl: HTMLElement | null) => void;
	onToggleLocalOnly: () => void;
	onChangeReactionAcceptance: (value: PakkiReactionAcceptance) => void;
	onOpenFullEditor: () => void;
	onSubmit: () => void;
};

export const PakkiComposerToolbar = memo<PakkiComposerToolbarProps>(({
	submitting,
	hasPoll,
	cwOpen,
	showAdvancedTools,
	canExpand,
	needsFullEditor,
	visibility,
	localOnly,
	reactionAcceptance,
	maxLength,
	textLength,
	canSubmit,
	onClickUpload,
	onPickDrive,
	onAttachmentOpenChange,
	onTogglePoll,
	onPickEmoji,
	onToggleCw,
	onToggleAdvancedTools,
	onPickVisibility,
	onToggleLocalOnly,
	onChangeReactionAcceptance,
	onOpenFullEditor,
	onSubmit,
}) => {
	const visInfo = getVisibilityInfo(visibility);

	return h('div', { className: composerStyles.composerToolbarStack },
		h('div', { className: composerStyles.composerToolbar },
			h('div', { className: composerStyles.composerTools },
				h(PakkiAttachmentButton, {
					disabled: submitting,
					className: composerStyles.pillToggle,
					onUpload: onClickUpload,
					onPickDrive,
					onOpenChange: onAttachmentOpenChange,
				}),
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
				}, h('i', { className: 'ti ti-mood-happy' })),
				h('button', {
					type: 'button',
					disabled: submitting,
					className: cx(composerStyles.pillToggle, composerStyles.pillToggleActive),
					'aria-haspopup': 'menu',
					'aria-label': `${i18n.ts.visibility}: ${visInfo.label}${localOnly ? ' ' + i18n.ts._visibility.disableFederation : ''}`,
					title: i18n.ts.visibility,
					onClick: (ev) => onPickVisibility(ev.currentTarget),
				},
				h('i', { className: visInfo.icon }),
				h('span', null, visInfo.label),
				localOnly && h('i', { className: 'ti ti-rocket-off', title: i18n.ts._visibility.disableFederation }),
				),
				h('button', {
					type: 'button',
					disabled: submitting,
					className: cx(composerStyles.pillToggle, showAdvancedTools && composerStyles.pillToggleActive,
						!showAdvancedTools && (cwOpen || reactionAcceptance != null) && composerStyles.hasOptions),
					'aria-expanded': showAdvancedTools,
					'aria-label': i18n.ts.options,
					title: i18n.ts.options,
					'data-pakki-composer-more': 'true',
					onClick: onToggleAdvancedTools,
				}, h('i', { className: 'ti ti-dots' })),
			),

			h('div', { className: composerStyles.composerSubmitGroup },
				h(PakkiPostFormTextCounter, { textLength, maxLength, variant: 'compact' }),
				h('button', {
					type: 'button',
					disabled: !canExpand,
					className: needsFullEditor ? composerStyles.postButton : composerStyles.pillToggle,
					title: i18n.ts._pakki.openFullComposer,
					'aria-label': i18n.ts._pakki.openFullComposer,
					onClick: onOpenFullEditor,
				}, h('i', { className: 'ti ti-maximize' }), needsFullEditor && i18n.ts._pakki.openFullComposer),
				!needsFullEditor && h('button', {
					type: 'button',
					disabled: !canSubmit,
					className: composerStyles.postButton,
					'data-pakki-quick-submit': 'true',
					onClick: onSubmit,
				}, i18n.ts.note, h('i', { className: 'ti ti-send', 'aria-hidden': true })),
			),
		),

		showAdvancedTools && h('div', { className: composerStyles.composerAdvancedRow },
			h('button', {
				type: 'button',
				disabled: submitting,
				className: cx(composerStyles.pillToggle, cwOpen && composerStyles.pillToggleActive),
				'aria-pressed': cwOpen,
				title: i18n.ts.useCw,
				'aria-label': i18n.ts.useCw,
				onClick: onToggleCw,
			}, h('i', { className: 'ti ti-eye-off' })),
			visibility !== 'specified' && h('button', {
				type: 'button',
				disabled: submitting,
				className: cx(composerStyles.pillToggle, localOnly && composerStyles.pillToggleActive),
				'aria-pressed': localOnly,
				title: i18n.ts._visibility.disableFederation,
				'aria-label': i18n.ts._visibility.disableFederation,
				onClick: onToggleLocalOnly,
			}, h('i', { className: localOnly ? 'ti ti-rocket-off' : 'ti ti-rocket' })),
			h('select', {
				value: reactionAcceptance ?? '',
				disabled: submitting,
				className: cx(composerStyles.compactSelect, reactionAcceptance != null && composerStyles.compactSelectActive),
				'aria-label': i18n.ts.reactionAcceptance,
				title: i18n.ts.reactionAcceptance,
				onChange: (ev: ChangeEvent<HTMLSelectElement>) => {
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
		),
	);
});
