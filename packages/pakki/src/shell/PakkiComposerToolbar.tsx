/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo } from 'react';
import { i18n } from '@/core/i18n.js';
import type { PakkiNoteVisibility, PakkiReactionAcceptance } from '@/core/types.js';
import { cx } from '@/shell/h.js';
import composerStyles from '@/shell/pakki-composer.module.scss';

const RING_RADIUS = 10;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function getVisibilityInfo(visibility: PakkiNoteVisibility): { icon: string; label: string } {
	switch (visibility) {
		case 'public': return { icon: 'ti ti-world', label: i18n.ts._visibility.public };
		case 'home': return { icon: 'ti ti-home', label: i18n.ts._visibility.home };
		case 'followers': return { icon: 'ti ti-lock', label: i18n.ts._visibility.followers };
		case 'specified': return { icon: 'ti ti-mail', label: i18n.ts._visibility.specified };
	}
}

type PakkiComposerToolbarProps = {
	submitting: boolean;
	hasPoll: boolean;
	cwOpen: boolean;
	showAdvancedTools: boolean;
	visibility: PakkiNoteVisibility;
	localOnly: boolean;
	reactionAcceptance: PakkiReactionAcceptance;
	maxLength: number;
	textLength: number;
	canSubmit: boolean;
	onClickUpload: () => void;
	onPickDrive: () => void;
	onTogglePoll: () => void;
	onPickEmoji: (anchorEl: HTMLElement | null) => void;
	onToggleCw: () => void;
	onToggleAdvancedTools: () => void;
	onCycleVisibility: () => void;
	onToggleLocalOnly: () => void;
	onChangeReactionAcceptance: (value: PakkiReactionAcceptance) => void;
	onOpenFullEditor?: () => void;
	submitLabel?: string;
	onSubmit: () => void;
};

export const PakkiComposerToolbar = memo<PakkiComposerToolbarProps>(({
	submitting,
	hasPoll,
	cwOpen,
	showAdvancedTools,
	visibility,
	localOnly,
	reactionAcceptance,
	maxLength,
	textLength,
	canSubmit,
	onClickUpload,
	onPickDrive,
	onTogglePoll,
	onPickEmoji,
	onToggleCw,
	onToggleAdvancedTools,
	onCycleVisibility,
	onToggleLocalOnly,
	onChangeReactionAcceptance,
	onOpenFullEditor,
	submitLabel,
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

	return (
		<div className={composerStyles.composerToolbarStack}>
			<div className={composerStyles.composerToolbar}>
				<div className={composerStyles.composerTools}>
					<button
						type="button"
						disabled={submitting}
						className={composerStyles.pillToggle}
						title={`${i18n.ts.attachFile} (${i18n.ts.upload})`}
						aria-label={`${i18n.ts.attachFile} (${i18n.ts.upload})`}
						onClick={onClickUpload}
					>
						<i className="ti ti-upload" />
					</button>
					<button
						type="button"
						disabled={submitting}
						className={cx(composerStyles.pillToggle, hasPoll && composerStyles.pillToggleActive)}
						aria-pressed={hasPoll}
						title={i18n.ts.poll}
						aria-label={i18n.ts.poll}
						onClick={onTogglePoll}
					>
						<i className="ti ti-chart-arrows" />
					</button>
					<button
						type="button"
						disabled={submitting}
						className={composerStyles.pillToggle}
						title={i18n.ts.emoji}
						aria-label={i18n.ts.emoji}
						onClick={(ev) => onPickEmoji(ev.currentTarget)}
					>
						<i className="ti ti-mood-smile" />
					</button>
					<button
						type="button"
						disabled={submitting}
						className={cx(composerStyles.pillToggle, composerStyles.pillToggleActive)}
						aria-label={`${i18n.ts.visibility}: ${visInfo.label}`}
						title={i18n.ts.visibility}
						onClick={onCycleVisibility}
					>
						<i className={visInfo.icon} />
						<span>{visInfo.label}</span>
					</button>
					<button
						type="button"
						disabled={submitting}
						className={cx(composerStyles.pillToggle, showAdvancedTools && composerStyles.pillToggleActive)}
						aria-expanded={showAdvancedTools}
						aria-label={i18n.ts.options}
						title={i18n.ts.options}
						data-pakki-composer-more="true"
						onClick={onToggleAdvancedTools}
					>
						<i className="ti ti-dots" />
					</button>
				</div>

				<div className={composerStyles.composerSubmitGroup}>
					{textLength > 0 && (
						<div className={composerStyles.charRingWrap}>
							{remaining <= 120 && (
								<span
									className={cx(
										composerStyles.charCount,
										remaining <= 50 && remaining >= 0 && composerStyles.charCountWarn,
										remaining < 0 && composerStyles.charCountOver,
									)}
								>
									{String(remaining)}
								</span>
							)}
							<svg width={24} height={24} viewBox="0 0 24 24" aria-hidden={true}>
								<circle
									cx={12}
									cy={12}
									r={RING_RADIUS}
									fill="none"
									stroke="var(--pakki-border-strong)"
									strokeWidth={2}
								/>
								<circle
									cx={12}
									cy={12}
									r={RING_RADIUS}
									fill="none"
									stroke={ringColor}
									strokeWidth={2}
									strokeLinecap="round"
									strokeDasharray={String(RING_CIRCUMFERENCE)}
									strokeDashoffset={String(dashOffset)}
									transform="rotate(-90 12 12)"
								/>
							</svg>
						</div>
					)}
					<button
						type="button"
						disabled={!canSubmit}
						className={composerStyles.postButton}
						data-pakki-quick-submit="true"
						onClick={onSubmit}
					>
						{submitLabel ?? i18n.ts.note}
					</button>
				</div>
			</div>

			{showAdvancedTools && (
				<div className={composerStyles.composerAdvancedRow}>
					<button
						type="button"
						disabled={submitting}
						className={composerStyles.pillToggle}
						title={`${i18n.ts.attachFile} (${i18n.ts.fromDrive})`}
						aria-label={`${i18n.ts.attachFile} (${i18n.ts.fromDrive})`}
						onClick={onPickDrive}
					>
						<i className="ti ti-cloud" />
					</button>
					<button
						type="button"
						disabled={submitting}
						className={cx(composerStyles.pillToggle, cwOpen && composerStyles.pillToggleActive)}
						aria-pressed={cwOpen}
						title={i18n.ts.useCw}
						aria-label={i18n.ts.useCw}
						onClick={onToggleCw}
					>
						<i className="ti ti-eye-off" />
					</button>
					{visibility !== 'specified' && (
						<button
							type="button"
							disabled={submitting}
							className={cx(composerStyles.pillToggle, localOnly && composerStyles.pillToggleActive)}
							aria-pressed={localOnly}
							title={i18n.ts._visibility.disableFederation}
							aria-label={i18n.ts._visibility.disableFederation}
							onClick={onToggleLocalOnly}
						>
							<i className={localOnly ? 'ti ti-rocket-off' : 'ti ti-rocket'} />
						</button>
					)}
					<select
						value={reactionAcceptance ?? ''}
						disabled={submitting}
						className={cx(composerStyles.compactSelect, reactionAcceptance != null && composerStyles.compactSelectActive)}
						aria-label={i18n.ts.reactionAcceptance}
						title={i18n.ts.reactionAcceptance}
						onChange={(ev) => {
							const val = ev.target.value;
							onChangeReactionAcceptance(val === '' ? null : (val as Exclude<PakkiReactionAcceptance, null>));
						}}
					>
						<option value="">{i18n.ts.reactionAcceptance}</option>
						<option value="likeOnlyForRemote">{i18n.ts.likeOnlyForRemote}</option>
						<option value="nonSensitiveOnly">{i18n.ts.nonSensitiveOnly}</option>
						<option value="nonSensitiveOnlyForLocalLikeOnlyForRemote">
							{i18n.ts.nonSensitiveOnlyForLocalLikeOnlyForRemote}
						</option>
						<option value="likeOnly">{i18n.ts.likeOnly}</option>
					</select>
					{onOpenFullEditor && (
						<button
							type="button"
							className={composerStyles.pillToggle}
							title={i18n.ts._pakki.openFullComposer}
							aria-label={i18n.ts._pakki.openFullComposer}
							onClick={onOpenFullEditor}
						>
							<i className="ti ti-maximize" />
						</button>
					)}
				</div>
			)}
		</div>
	);
});
