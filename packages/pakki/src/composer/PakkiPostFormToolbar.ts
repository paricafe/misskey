/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { pakkiI18n } from '../core/runtime.js';
import { cx, h } from '../shell/h.js';
import { PakkiPostFormTextCounter } from './PakkiPostFormTextCounter.js';
import styles from './pakki-post-form.module.scss';
import type { PakkiPostFormPluginAction } from './composer-context.js';
import type { MouseEvent as ReactMouseEvent, RefObject } from 'react';

export type PakkiPostFormToolbarProps = {
	footerElRef: RefObject<HTMLElement | null>;
	updateMode: boolean;
	hasPoll: boolean;
	useCw: boolean;
	withHashtags: boolean;
	showPreview: boolean;
	showAddMfmFunction: boolean;
	postFormActions: readonly PakkiPostFormPluginAction[];
	textLength: number;
	maxTextLength: number;
	showTextManageButton: boolean;
	isUndoAvailable: boolean;
	onChooseFileFromPc: () => void;
	onChooseFileFromDrive: () => void;
	onTogglePoll: () => void;
	onToggleCw: () => void;
	onToggleHashtags: () => void;
	onInsertMention: () => void;
	onInsertEmoji: (ev: ReactMouseEvent<HTMLButtonElement>) => void;
	onInsertMfmFunction: (ev: ReactMouseEvent<HTMLButtonElement>) => void;
	onShowActions: (ev: ReactMouseEvent<HTMLButtonElement>) => void;
	onTogglePreview: () => void;
	onTextManageClick: () => void;
};

export function PakkiPostFormToolbar(props: PakkiPostFormToolbarProps) {
	const {
		footerElRef,
		updateMode,
		hasPoll,
		useCw,
		withHashtags,
		showPreview,
		showAddMfmFunction,
		postFormActions,
		textLength,
		maxTextLength,
		showTextManageButton,
		isUndoAvailable,
		onChooseFileFromPc,
		onChooseFileFromDrive,
		onTogglePoll,
		onToggleCw,
		onToggleHashtags,
		onInsertMention,
		onInsertEmoji,
		onInsertMfmFunction,
		onShowActions,
		onTogglePreview,
		onTextManageClick,
	} = props;

	return h('footer', { ref: footerElRef, className: styles.footer },
		h('div', { className: styles.footerLeft },
			h('button', {
				type: 'button',
				className: cx('_button', styles.footerButton),
				title: `${pakkiI18n.ts.attachFile} (${pakkiI18n.ts.upload})`,
				'aria-label': `${pakkiI18n.ts.attachFile} (${pakkiI18n.ts.upload})`,
				onClick: onChooseFileFromPc,
			}, h('i', { className: 'ti ti-photo-plus' })),
			h('button', {
				type: 'button',
				className: cx('_button', styles.footerButton),
				title: `${pakkiI18n.ts.attachFile} (${pakkiI18n.ts.fromDrive})`,
				'aria-label': `${pakkiI18n.ts.attachFile} (${pakkiI18n.ts.fromDrive})`,
				onClick: onChooseFileFromDrive,
			}, h('i', { className: 'ti ti-cloud-download' })),
			h('button', {
				type: 'button',
				className: cx('_button', styles.footerButton, hasPoll && styles.footerButtonActive),
				title: pakkiI18n.ts.poll,
				'aria-label': pakkiI18n.ts.poll,
				'aria-pressed': hasPoll,
				disabled: updateMode,
				'data-testid': 'post-form-poll-toggle',
				onClick: onTogglePoll,
			}, h('i', { className: 'ti ti-chart-arrows' })),
			h('button', {
				type: 'button',
				className: cx('_button', styles.footerButton, useCw && styles.footerButtonActive),
				title: pakkiI18n.ts.useCw,
				'aria-label': pakkiI18n.ts.useCw,
				'aria-pressed': useCw,
				'data-testid': 'post-form-cw-toggle',
				onClick: onToggleCw,
			}, h('i', { className: 'ti ti-eye-off' })),
			h('button', {
				type: 'button',
				className: cx('_button', styles.footerButton, withHashtags && styles.footerButtonActive),
				title: pakkiI18n.ts.hashtags,
				'aria-label': pakkiI18n.ts.hashtags,
				'aria-pressed': withHashtags,
				disabled: updateMode,
				'data-testid': 'post-form-hashtags-toggle',
				onClick: onToggleHashtags,
			}, h('i', { className: 'ti ti-hash' })),
			h('button', {
				type: 'button',
				className: cx('_button', styles.footerButton),
				title: pakkiI18n.ts.mention,
				'aria-label': pakkiI18n.ts.mention,
				onClick: onInsertMention,
			}, h('i', { className: 'ti ti-at' })),
			h('button', {
				type: 'button',
				className: cx('_button', styles.footerButton),
				title: pakkiI18n.ts.emoji,
				'aria-label': pakkiI18n.ts.emoji,
				onClick: onInsertEmoji,
			}, h('i', { className: 'ti ti-mood-happy' })),
			showAddMfmFunction && h('button', {
				type: 'button',
				className: cx('_button', styles.footerButton),
				title: pakkiI18n.ts.addMfmFunction,
				'aria-label': pakkiI18n.ts.addMfmFunction,
				onClick: onInsertMfmFunction,
			}, h('i', { className: 'ti ti-palette' })),
			postFormActions.length > 0 && h('button', {
				type: 'button',
				className: cx('_button', styles.footerButton),
				title: pakkiI18n.ts.plugins,
				'aria-label': pakkiI18n.ts.plugins,
				onClick: onShowActions,
			}, h('i', { className: 'ti ti-plug' })),
		),
		h('div', { className: styles.footerRight },
			h(PakkiPostFormTextCounter, {
				textLength,
				maxLength: maxTextLength,
				variant: 'compact',
			}),
			h('button', {
				type: 'button',
				className: cx('_button', styles.footerButton, showPreview && styles.previewButtonActive),
				title: pakkiI18n.ts.previewNoteText,
				'aria-label': pakkiI18n.ts.previewNoteText,
				'aria-pressed': showPreview,
				'data-testid': 'post-form-preview-toggle',
				onClick: onTogglePreview,
			}, h('i', { className: 'ti ti-eye' })),
			showTextManageButton && h('button', {
				type: 'button',
				className: cx('_button', styles.footerButton),
				title: isUndoAvailable ? pakkiI18n.ts.undoPostForm : pakkiI18n.ts.clearPostForm,
				'aria-label': isUndoAvailable ? pakkiI18n.ts.undoPostForm : pakkiI18n.ts.clearPostForm,
				'data-testid': 'post-form-undo-clear',
				onClick: onTextManageClick,
			}, h('i', { className: isUndoAvailable ? 'ti ti-arrow-back-up' : 'ti ti-trash' })),
		),
	);
}
