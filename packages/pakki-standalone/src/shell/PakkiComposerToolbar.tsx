/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useRef, useState } from 'react';
import { i18n } from '@/core/i18n.js';
import type { PakkiNoteVisibility, PakkiReactionAcceptance } from '@/core/types.js';
import { cx } from '@/shell/h.js';
import { PakkiVisibilityPopover } from '@/shell/PakkiVisibilityPopover.js';
import composerStyles from '@/shell/pakki-composer.module.scss';
import { Icon, Select, type SelectOption } from '@/ui/index.js';

type ReactionAcceptanceValue = '' | Exclude<PakkiReactionAcceptance, null>;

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
	onChangeVisibility: (next: PakkiNoteVisibility) => void;
	disablePublic?: boolean;
	lockSpecified?: boolean;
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
	onChangeVisibility,
	disablePublic = false,
	lockSpecified = false,
	onToggleLocalOnly,
	onChangeReactionAcceptance,
	onOpenFullEditor,
	submitLabel,
	onSubmit,
}) => {
	const [visOpen, setVisOpen] = useState(false);
	const visBtnRef = useRef<HTMLButtonElement | null>(null);

	useEffect(() => {
		if (submitting) setVisOpen(false);
	}, [submitting]);

	const reactionOptions: SelectOption<ReactionAcceptanceValue>[] = [
		{ value: '', label: i18n.ts.reactionAcceptance },
		{ value: 'likeOnlyForRemote', label: i18n.ts.likeOnlyForRemote },
		{ value: 'nonSensitiveOnly', label: i18n.ts.nonSensitiveOnly },
		{ value: 'nonSensitiveOnlyForLocalLikeOnlyForRemote', label: i18n.ts.nonSensitiveOnlyForLocalLikeOnlyForRemote },
		{ value: 'likeOnly', label: i18n.ts.likeOnly },
	];

	const effectiveLocalOnly = visibility === 'specified' ? false : localOnly;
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
						<Icon name="upload" />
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
						<Icon name="chart-arrows" />
					</button>
					<button
						type="button"
						disabled={submitting}
						className={composerStyles.pillToggle}
						title={i18n.ts.emoji}
						aria-label={i18n.ts.emoji}
						onClick={(ev) => onPickEmoji(ev.currentTarget)}
					>
						<Icon name="mood-smile" />
					</button>
					<button
						ref={visBtnRef}
						type="button"
						disabled={submitting}
						className={cx(composerStyles.pillToggle, composerStyles.pillToggleActive, composerStyles.visTriggerBtn)}
						aria-haspopup="menu"
						aria-expanded={visOpen}
						aria-label={effectiveLocalOnly
							? `${i18n.ts.visibility}: ${visInfo.label} (${i18n.ts._visibility.disableFederation})`
							: `${i18n.ts.visibility}: ${visInfo.label}`}
						title={effectiveLocalOnly
							? `${i18n.ts.visibility}: ${visInfo.label} (${i18n.ts._visibility.disableFederation})`
							: i18n.ts.visibility}
						data-pakki-visibility-trigger="true"
						onClick={() => setVisOpen((prev) => !prev)}
						onKeyDown={(ev) => {
							if (!visOpen && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) {
								ev.preventDefault();
								setVisOpen(true);
							}
						}}
					>
						<Icon name={visInfo.icon} />
						<span>{visInfo.label}</span>
						{effectiveLocalOnly && (
							<Icon name="rocket-off" size={13} className={composerStyles.localOnlyBadgeIcon} />
						)}
						<Icon name="chevron-down" size={13} className={cx(composerStyles.visChevron, visOpen && composerStyles.visChevronOpen)} />
					</button>
					<PakkiVisibilityPopover
						open={visOpen}
						anchorEl={visBtnRef.current}
						visibility={visibility}
						localOnly={effectiveLocalOnly}
						disablePublic={disablePublic}
						lockSpecified={lockSpecified}
						onSelectVisibility={onChangeVisibility}
						onToggleLocalOnly={onToggleLocalOnly}
						onClose={() => setVisOpen(false)}
					/>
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
						<Icon name="dots" />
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
						<Icon name="cloud" />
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
						<Icon name="eye-off" />
					</button>
					<Select<ReactionAcceptanceValue>
						value={reactionAcceptance ?? ''}
						disabled={submitting}
						searchable={false}
						className={cx(composerStyles.composerSelect, reactionAcceptance != null && composerStyles.composerSelectActive)}
						options={reactionOptions}
						onChange={(val) => {
							onChangeReactionAcceptance(val === '' ? null : val);
						}}
					/>
					{onOpenFullEditor && (
						<button
							type="button"
							className={composerStyles.pillToggle}
							title={i18n.ts._pakki.openFullComposer}
							aria-label={i18n.ts._pakki.openFullComposer}
							onClick={onOpenFullEditor}
						>
							<Icon name="maximize" />
						</button>
					)}
				</div>
			)}
		</div>
	);
});
