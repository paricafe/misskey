/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo } from 'react';
import { cx, Fragment, h } from './h.js';
import composerStyles from './pakki-composer.module.scss';
import type {
	PakkiAttachedFile,
	PakkiChannelSummary,
	PakkiNoteVisibility,
	PakkiPollDraft,
	PakkiUserLite,
} from './types.js';
import { i18n } from '@/i18n.js';

type PakkiComposerExtrasProps = {
	attachedFiles: PakkiAttachedFile[];
	uploadingCount: number;
	poll: PakkiPollDraft | null;
	visibility: PakkiNoteVisibility;
	visibleUsers: PakkiUserLite[];
	selectedChannel: PakkiChannelSummary | null;
	submitting: boolean;
	onToggleSensitive: (fileId: string) => void;
	onEditCaption: (fileId: string) => void;
	onRemoveFile: (fileId: string) => void;
	onChangePoll: (next: PakkiPollDraft | null) => void;
	onAddRecipient: () => void;
	onRemoveRecipient: (userId: string) => void;
	onClearChannel: () => void;
};

const POLL_EXPIRY_OPTIONS: ReadonlyArray<{ value: string; label: () => string }> = [
	{ value: '0', label: () => i18n.ts._poll.infinite },
	{ value: '3600000', label: () => `1 ${i18n.ts._time.hour}` },
	{ value: '21600000', label: () => `6 ${i18n.ts._time.hour}` },
	{ value: '86400000', label: () => `1 ${i18n.ts._time.day}` },
	{ value: '259200000', label: () => `3 ${i18n.ts._time.day}` },
	{ value: '604800000', label: () => `7 ${i18n.ts._time.day}` },
];

export const PakkiComposerExtras = memo<PakkiComposerExtrasProps>(({
	attachedFiles,
	uploadingCount,
	poll,
	visibility,
	visibleUsers,
	selectedChannel,
	submitting,
	onToggleSensitive,
	onEditCaption,
	onRemoveFile,
	onChangePoll,
	onAddRecipient,
	onRemoveRecipient,
	onClearChannel,
}) => {
	const hasContent = selectedChannel != null
		|| visibility === 'specified'
		|| attachedFiles.length > 0
		|| uploadingCount > 0
		|| poll != null;
	if (!hasContent) return null;

	return h(Fragment, null,
		selectedChannel && h('div', { className: composerStyles.composerMetaRow },
			h('span', { className: composerStyles.composerChip },
				h('span', {
					className: composerStyles.channelSwatch,
					style: { backgroundColor: selectedChannel.color !== '' ? selectedChannel.color : 'var(--MI_THEME-fg)' },
				}),
				h('i', { className: 'ti ti-device-tv' }),
				h('span', null, selectedChannel.name),
				h('button', {
					type: 'button',
					disabled: submitting,
					className: composerStyles.chipRemoveBtn,
					'aria-label': i18n.ts.remove,
					title: i18n.ts.remove,
					onClick: onClearChannel,
				}, h('i', { className: 'ti ti-x' })),
			),
		),

		!selectedChannel && visibility === 'specified' && h('div', { className: composerStyles.composerMetaRow },
			h('span', { className: composerStyles.metaLabel }, `${i18n.ts.recipient}:`),
			visibleUsers.map((u) => h('span', { key: u.id, className: composerStyles.composerChip },
				h('span', null, u.host ? `@${u.username}@${u.host}` : `@${u.username}`),
				h('button', {
					type: 'button',
					disabled: submitting,
					className: composerStyles.chipRemoveBtn,
					'aria-label': i18n.ts.remove,
					title: i18n.ts.remove,
					onClick: () => onRemoveRecipient(u.id),
				}, h('i', { className: 'ti ti-x' })),
			)),
			h('button', {
				type: 'button',
				disabled: submitting,
				className: composerStyles.pillToggle,
				'aria-label': `${i18n.ts.recipient}: ${i18n.ts.add}`,
				onClick: onAddRecipient,
			},
			h('i', { className: 'ti ti-plus' }),
			h('span', null, i18n.ts.add),
			),
		),

		(attachedFiles.length > 0 || uploadingCount > 0) && h('div', {
			className: composerStyles.attachmentsStrip,
			'data-pakki-attachments': 'true',
		},
		attachedFiles.map((file) => h('div', {
			key: file.id,
			className: composerStyles.attachmentCard,
		},
		file.type.startsWith('image/')
			? h('img', {
				src: file.thumbnailUrl ?? file.url,
				alt: file.comment ?? file.name,
				className: cx(composerStyles.attachmentThumb, file.isSensitive && composerStyles.attachmentThumbBlurred),
			})
			: h('div', { className: composerStyles.attachmentFileTile },
				h('i', { className: file.type.startsWith('video/') ? 'ti ti-video' : file.type.startsWith('audio/') ? 'ti ti-music' : 'ti ti-file' }),
				h('span', { className: composerStyles.attachmentFileName }, file.name),
			),
		h('div', { className: composerStyles.attachmentActions },
			h('button', {
				type: 'button',
				disabled: submitting,
				className: cx(composerStyles.attachmentActionBtn, file.isSensitive && composerStyles.attachmentActionBtnActive),
				'aria-label': file.isSensitive ? i18n.ts.unmarkAsSensitive : i18n.ts.markAsSensitive,
				'aria-pressed': file.isSensitive,
				title: file.isSensitive ? i18n.ts.unmarkAsSensitive : i18n.ts.markAsSensitive,
				onClick: () => onToggleSensitive(file.id),
			}, h('i', { className: file.isSensitive ? 'ti ti-eye-off' : 'ti ti-eye' })),
			h('button', {
				type: 'button',
				disabled: submitting,
				className: cx(composerStyles.attachmentActionBtn, Boolean(file.comment) && composerStyles.attachmentActionBtnActive),
				'aria-label': i18n.ts.describeFile,
				title: file.comment ? `${i18n.ts.describeFile}: ${file.comment}` : i18n.ts.describeFile,
				onClick: () => onEditCaption(file.id),
			}, 'ALT'),
			h('button', {
				type: 'button',
				disabled: submitting,
				className: composerStyles.attachmentActionBtn,
				'aria-label': i18n.ts.remove,
				title: i18n.ts.remove,
				onClick: () => onRemoveFile(file.id),
			}, h('i', { className: 'ti ti-x' })),
		),
		)),
		uploadingCount > 0 && h('div', { className: composerStyles.uploadingCard },
			h('i', { className: 'ti ti-refresh' }),
			h('span', null, `${i18n.ts.upload} (${uploadingCount})`),
		),
		),

		poll && h('div', { className: composerStyles.pollEditor, 'data-pakki-poll-editor': 'true' },
			h('div', { className: composerStyles.pollEditorHeader },
				h('span', { className: composerStyles.pollEditorTitle },
					h('i', { className: 'ti ti-chart-arrows' }),
					h('span', null, i18n.ts.poll),
				),
				h('button', {
					type: 'button',
					disabled: submitting,
					className: composerStyles.chipRemoveBtn,
					'aria-label': i18n.ts.remove,
					title: i18n.ts.remove,
					onClick: () => onChangePoll(null),
				}, h('i', { className: 'ti ti-x' })),
			),
			h('div', { className: composerStyles.pollChoicesList },
				poll.choices.map((choice, idx) => h('div', { key: idx, className: composerStyles.pollChoiceRow },
					h('input', {
						type: 'text',
						value: choice,
						disabled: submitting,
						className: composerStyles.pollChoiceInput,
						placeholder: i18n.tsx._poll.choiceN({ n: idx + 1 }),
						'aria-label': i18n.tsx._poll.choiceN({ n: idx + 1 }),
						onChange: (ev) => {
							const nextChoices = [...poll.choices];
							nextChoices[idx] = ev.target.value;
							onChangePoll({ ...poll, choices: nextChoices });
						},
					}),
					poll.choices.length > 2 && h('button', {
						type: 'button',
						disabled: submitting,
						className: composerStyles.chipRemoveBtn,
						'aria-label': i18n.ts.remove,
						onClick: () => onChangePoll({
							...poll,
							choices: poll.choices.filter((_, i) => i !== idx),
						}),
					}, h('i', { className: 'ti ti-x' })),
				)),
			),
			h('div', { className: composerStyles.pollFooter },
				poll.choices.length < 10 && h('button', {
					type: 'button',
					disabled: submitting,
					className: composerStyles.pillToggle,
					onClick: () => onChangePoll({ ...poll, choices: [...poll.choices, ''] }),
				},
				h('i', { className: 'ti ti-plus' }),
				h('span', null, i18n.ts.add),
				),
				h('label', { className: composerStyles.pollCheckLabel },
					h('input', {
						type: 'checkbox',
						checked: poll.multiple,
						disabled: submitting,
						onChange: (ev) => onChangePoll({ ...poll, multiple: ev.target.checked }),
					}),
					h('span', null, i18n.ts._poll.canMultipleVote),
				),
				h('select', {
					value: String(poll.expiredAfter ?? 0),
					disabled: submitting,
					className: composerStyles.compactSelect,
					'aria-label': i18n.ts._poll.expiration,
					onChange: (ev) => {
						const ms = Number(ev.target.value);
						onChangePoll({ ...poll, expiredAfter: ms > 0 ? ms : null });
					},
				},
				POLL_EXPIRY_OPTIONS.map((opt) => h('option', { key: opt.value, value: opt.value }, opt.label())),
				),
			),
		),
	);
});
