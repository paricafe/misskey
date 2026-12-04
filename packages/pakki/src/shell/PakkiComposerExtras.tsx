/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo } from 'react';
import { i18n } from '@/core/i18n.js';
import type { PakkiAttachedFile, PakkiNoteVisibility, PakkiPollDraft, PakkiUserLite } from '@/core/types.js';
import { cx } from '@/shell/h.js';
import composerStyles from '@/shell/pakki-composer.module.scss';

type PakkiComposerExtrasProps = {
	attachedFiles: PakkiAttachedFile[];
	uploadingCount: number;
	poll: PakkiPollDraft | null;
	visibility: PakkiNoteVisibility;
	visibleUsers: PakkiUserLite[];
	submitting: boolean;
	onToggleSensitive: (fileId: string) => void;
	onEditCaption: (fileId: string) => void;
	onRemoveFile: (fileId: string) => void;
	onChangePoll: (next: PakkiPollDraft | null) => void;
	onAddRecipient: () => void;
	onRemoveRecipient: (userId: string) => void;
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
	submitting,
	onToggleSensitive,
	onEditCaption,
	onRemoveFile,
	onChangePoll,
	onAddRecipient,
	onRemoveRecipient,
}) => {
	const hasContent = visibility === 'specified'
		|| attachedFiles.length > 0
		|| uploadingCount > 0
		|| poll != null;
	if (!hasContent) return null;

	return (
		<>
			{visibility === 'specified' && (
				<div className={composerStyles.composerMetaRow}>
					<span className={composerStyles.metaLabel}>{`${i18n.ts.recipient}:`}</span>
					{visibleUsers.map((u) => (
						<span key={u.id} className={composerStyles.composerChip}>
							<span>{u.host ? `@${u.username}@${u.host}` : `@${u.username}`}</span>
							<button
								type="button"
								disabled={submitting}
								className={composerStyles.chipRemoveBtn}
								aria-label={i18n.ts.remove}
								title={i18n.ts.remove}
								onClick={() => onRemoveRecipient(u.id)}
							>
								<i className="ti ti-x" />
							</button>
						</span>
					))}
					<button
						type="button"
						disabled={submitting}
						className={composerStyles.pillToggle}
						aria-label={`${i18n.ts.recipient}: ${i18n.ts.add}`}
						onClick={onAddRecipient}
					>
						<i className="ti ti-plus" />
						<span>{i18n.ts.add}</span>
					</button>
				</div>
			)}

			{(attachedFiles.length > 0 || uploadingCount > 0) && (
				<div className={composerStyles.attachmentsStrip} data-pakki-attachments="true">
					{attachedFiles.map((file) => (
						<div key={file.id} className={composerStyles.attachmentCard}>
							{file.type.startsWith('image/')
								? (
									<img
										src={file.thumbnailUrl ?? file.url}
										alt={file.comment ?? file.name}
										className={cx(composerStyles.attachmentThumb, file.isSensitive && composerStyles.attachmentThumbBlurred)}
									/>
								)
								: (
									<div className={composerStyles.attachmentFileTile}>
										<i className={file.type.startsWith('video/') ? 'ti ti-video' : file.type.startsWith('audio/') ? 'ti ti-music' : 'ti ti-file'} />
										<span className={composerStyles.attachmentFileName}>{file.name}</span>
									</div>
								)}
							<div className={composerStyles.attachmentActions}>
								<button
									type="button"
									disabled={submitting}
									className={cx(composerStyles.attachmentActionBtn, file.isSensitive && composerStyles.attachmentActionBtnActive)}
									aria-label={file.isSensitive ? i18n.ts.unmarkAsSensitive : i18n.ts.markAsSensitive}
									aria-pressed={file.isSensitive}
									title={file.isSensitive ? i18n.ts.unmarkAsSensitive : i18n.ts.markAsSensitive}
									onClick={() => onToggleSensitive(file.id)}
								>
									<i className={file.isSensitive ? 'ti ti-eye-off' : 'ti ti-eye'} />
								</button>
								<button
									type="button"
									disabled={submitting}
									className={cx(composerStyles.attachmentActionBtn, Boolean(file.comment) && composerStyles.attachmentActionBtnActive)}
									aria-label={i18n.ts.describeFile}
									title={file.comment ? `${i18n.ts.describeFile}: ${file.comment}` : i18n.ts.describeFile}
									onClick={() => onEditCaption(file.id)}
								>
									ALT
								</button>
								<button
									type="button"
									disabled={submitting}
									className={composerStyles.attachmentActionBtn}
									aria-label={i18n.ts.remove}
									title={i18n.ts.remove}
									onClick={() => onRemoveFile(file.id)}
								>
									<i className="ti ti-x" />
								</button>
							</div>
						</div>
					))}
					{uploadingCount > 0 && (
						<div className={composerStyles.uploadingCard}>
							<i className="ti ti-refresh" />
							<span>{`${i18n.ts.upload} (${uploadingCount})`}</span>
						</div>
					)}
				</div>
			)}

			{poll && (
				<div className={composerStyles.pollEditor} data-pakki-poll-editor="true">
					<div className={composerStyles.pollEditorHeader}>
						<span className={composerStyles.pollEditorTitle}>
							<i className="ti ti-chart-arrows" />
							<span>{i18n.ts.poll}</span>
						</span>
						<button
							type="button"
							disabled={submitting}
							className={composerStyles.chipRemoveBtn}
							aria-label={i18n.ts.remove}
							title={i18n.ts.remove}
							onClick={() => onChangePoll(null)}
						>
							<i className="ti ti-x" />
						</button>
					</div>
					<div className={composerStyles.pollChoicesList}>
						{poll.choices.map((choice, idx) => (
							<div key={idx} className={composerStyles.pollChoiceRow}>
								<input
									type="text"
									value={choice}
									disabled={submitting}
									className={composerStyles.pollChoiceInput}
									placeholder={i18n.tsx._poll.choiceN({ n: idx + 1 })}
									aria-label={i18n.tsx._poll.choiceN({ n: idx + 1 })}
									onChange={(ev) => {
										const nextChoices = [...poll.choices];
										nextChoices[idx] = ev.target.value;
										onChangePoll({ ...poll, choices: nextChoices });
									}}
								/>
								{poll.choices.length > 2 && (
									<button
										type="button"
										disabled={submitting}
										className={composerStyles.chipRemoveBtn}
										aria-label={i18n.ts.remove}
										onClick={() => onChangePoll({
											...poll,
											choices: poll.choices.filter((_, i) => i !== idx),
										})}
									>
										<i className="ti ti-x" />
									</button>
								)}
							</div>
						))}
					</div>
					<div className={composerStyles.pollFooter}>
						{poll.choices.length < 10 && (
							<button
								type="button"
								disabled={submitting}
								className={composerStyles.pillToggle}
								onClick={() => onChangePoll({ ...poll, choices: [...poll.choices, ''] })}
							>
								<i className="ti ti-plus" />
								<span>{i18n.ts.add}</span>
							</button>
						)}
						<label className={composerStyles.pollCheckLabel}>
							<input
								type="checkbox"
								checked={poll.multiple}
								disabled={submitting}
								onChange={(ev) => onChangePoll({ ...poll, multiple: ev.target.checked })}
							/>
							<span>{i18n.ts._poll.canMultipleVote}</span>
						</label>
						<select
							value={String(poll.expiredAfter ?? 0)}
							disabled={submitting}
							className={composerStyles.compactSelect}
							aria-label={i18n.ts._poll.expiration}
							onChange={(ev) => {
								const ms = Number(ev.target.value);
								onChangePoll({ ...poll, expiredAfter: ms > 0 ? ms : null });
							}}
						>
							{POLL_EXPIRY_OPTIONS.map((opt) => (
								<option key={opt.value} value={opt.value}>{opt.label()}</option>
							))}
						</select>
					</div>
				</div>
			)}
		</>
	);
});
