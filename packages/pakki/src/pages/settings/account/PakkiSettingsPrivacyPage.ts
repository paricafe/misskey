/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails, usePakkiSettingsBridge } from '../../../core/settings-context.js';
import { pakkiAlert, pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiDisableSection, PakkiFormSection, PakkiFormSlot } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import {
	FOLLOW_APPROVAL_MAX_SECONDS,
	FOLLOW_APPROVAL_UNIT_SECONDS,
	followApprovalPeriodFromSeconds,
	followApprovalPeriodToSeconds,
} from './follow-approval.js';
import styles from './pakki-settings-account.module.scss';
import type { FollowApprovalPeriodUnit } from './follow-approval.js';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import type * as Misskey from 'misskey-js';

export type PakkiSettingsPrivacyPageProps = {
	onNavigate?: (path: string) => void;
};

type FollowApprovalKey = 'followApprovalLocalSeconds' | 'followApprovalRemoteSeconds';
type FollowApprovalMode = 'default' | 'disabled' | 'custom';

type FollowApprovalSettingState = {
	key: FollowApprovalKey;
	mode: FollowApprovalMode;
	amount: number | null;
	unit: FollowApprovalPeriodUnit;
};

type PrivacySnapshot = {
	isLocked: boolean;
	autoAcceptFollowed: boolean;
	noCrawle: boolean;
	preventAiLearning: boolean;
	isExplorable: boolean;
	requireSigninToViewContents: boolean;
	makeNotesFollowersOnlyBefore: number | null;
	makeNotesHiddenBefore: number | null;
	hideOnlineStatus: boolean;
	publicReactions: boolean;
	followingVisibility: 'public' | 'followers' | 'private';
	followersVisibility: 'public' | 'followers' | 'private';
	chatScope: 'everyone' | 'followers' | 'following' | 'mutual' | 'none';
};

const RELATIVE_PRESET_VALUES = new Set([-3600, -86400, -259200, -604800, -2592000, -7776000, -31104000]);

function createFollowApprovalState(
	key: FollowApprovalKey,
	seconds: number | null | undefined,
): FollowApprovalSettingState {
	const mode: FollowApprovalMode = seconds == null ? 'default' : seconds === 0 ? 'disabled' : 'custom';
	const parsed = followApprovalPeriodFromSeconds(seconds || 7 * 86400);
	return {
		key,
		mode,
		amount: parsed.amount,
		unit: parsed.unit,
	};
}

function buildInitialPrivacySnapshot(account: ReturnType<typeof usePakkiAccountDetails>): PrivacySnapshot {
	return {
		isLocked: Boolean(account?.isLocked),
		autoAcceptFollowed: Boolean(account?.autoAcceptFollowed),
		noCrawle: Boolean(account?.noCrawle),
		preventAiLearning: Boolean(account?.preventAiLearning),
		isExplorable: Boolean(account?.isExplorable),
		requireSigninToViewContents: Boolean(account?.requireSigninToViewContents),
		makeNotesFollowersOnlyBefore: account?.makeNotesFollowersOnlyBefore ?? null,
		makeNotesHiddenBefore: account?.makeNotesHiddenBefore ?? null,
		hideOnlineStatus: Boolean(account?.hideOnlineStatus),
		publicReactions: Boolean(account?.publicReactions),
		followingVisibility: account?.followingVisibility ?? 'public',
		followersVisibility: account?.followersVisibility ?? 'public',
		chatScope: account?.chatScope ?? 'everyone',
	};
}

function formatUnixSecondsToDateInput(unixSeconds: number): string {
	const date = new Date(unixSeconds * 1000);
	if (Number.isNaN(date.getTime())) return '';
	const yyyy = String(date.getFullYear()).padStart(4, '0');
	const mm = String(date.getMonth() + 1).padStart(2, '0');
	const dd = String(date.getDate()).padStart(2, '0');
	return `${yyyy}-${mm}-${dd}`;
}

function parseDateInputToUnixSeconds(raw: string): number | null {
	if (!raw) return null;
	const ms = new Date(raw).getTime();
	if (!Number.isFinite(ms)) return null;
	return Math.floor(ms / 1000);
}

function isCustomRelativeValue(value: number | null): boolean {
	return value != null && value < 0 && !RELATIVE_PRESET_VALUES.has(value);
}

export function PakkiSettingsPrivacyPage(_props: PakkiSettingsPrivacyPageProps) {
	const bridge = usePakkiSettingsBridge();
	const account = usePakkiAccountDetails();

	const [privacy, setPrivacy] = useState<PrivacySnapshot>(() => buildInitialPrivacySnapshot(account));
	const latestPrivacyRef = useRef<PrivacySnapshot>(privacy);
	latestPrivacyRef.current = privacy;

	const [followersOnlyCustomMode, setFollowersOnlyCustomMode] = useState(() =>
		isCustomRelativeValue(account?.makeNotesFollowersOnlyBefore ?? null),
	);
	const [hiddenCustomMode, setHiddenCustomMode] = useState(() =>
		isCustomRelativeValue(account?.makeNotesHiddenBefore ?? null),
	);

	const [followApproval, setFollowApproval] = useState<Record<FollowApprovalKey, FollowApprovalSettingState>>(() => ({
		followApprovalLocalSeconds: createFollowApprovalState('followApprovalLocalSeconds', account?.followApprovalLocalSeconds),
		followApprovalRemoteSeconds: createFollowApprovalState('followApprovalRemoteSeconds', account?.followApprovalRemoteSeconds),
	}));
	const latestFollowApprovalRef = useRef(followApproval);
	latestFollowApprovalRef.current = followApproval;

	const followApprovalTimersRef = useRef<Map<FollowApprovalKey, number>>(new Map());

	const syncedAccountIdRef = useRef<string | null>(account?.id ?? null);
	useEffect(() => {
		const nextId = account?.id ?? null;
		if (nextId === syncedAccountIdRef.current) return;
		syncedAccountIdRef.current = nextId;
		const nextPrivacy = buildInitialPrivacySnapshot(account);
		latestPrivacyRef.current = nextPrivacy;
		setPrivacy(nextPrivacy);
		setFollowersOnlyCustomMode(isCustomRelativeValue(nextPrivacy.makeNotesFollowersOnlyBefore));
		setHiddenCustomMode(isCustomRelativeValue(nextPrivacy.makeNotesHiddenBefore));
		const nextApproval = {
			followApprovalLocalSeconds: createFollowApprovalState('followApprovalLocalSeconds', account?.followApprovalLocalSeconds),
			followApprovalRemoteSeconds: createFollowApprovalState('followApprovalRemoteSeconds', account?.followApprovalRemoteSeconds),
		};
		latestFollowApprovalRef.current = nextApproval;
		setFollowApproval(nextApproval);
	}, [account]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.privacy,
		icon: 'ti ti-lock-open',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const saveFollowApproval = useCallback((setting: FollowApprovalSettingState) => {
		const existingTimer = followApprovalTimersRef.current.get(setting.key);
		if (existingTimer != null) {
			window.clearTimeout(existingTimer);
			followApprovalTimersRef.current.delete(setting.key);
		}
		const seconds = followApprovalPeriodToSeconds(setting.amount, setting.unit);
		if (setting.mode === 'custom' && seconds == null) {
			return;
		}
		const resolvedValue = setting.mode === 'default' ? null : setting.mode === 'disabled' ? 0 : seconds;
		void pakkiApi<Misskey.entities.MeDetailed>('i/update', {
			[setting.key]: resolvedValue,
		}).then((res) => {
			bridge.account.updateLocally({
				[setting.key]: res?.[setting.key] !== undefined ? res[setting.key] : resolvedValue,
			});
		}).catch((err: unknown) => {
			const apiErr = (err && typeof err === 'object' ? err : {}) as { code?: string; message?: string };
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.error,
				text: apiErr.code === 'RATE_LIMIT_EXCEEDED'
					? pakkiI18n.ts.cannotPerformTemporaryDescription
					: (apiErr.message ?? pakkiI18n.ts.somethingHappened),
			});
		});
	}, [bridge]);

	const scheduleFollowApprovalSave = useCallback((key: FollowApprovalKey) => {
		const existingTimer = followApprovalTimersRef.current.get(key);
		if (existingTimer != null) {
			window.clearTimeout(existingTimer);
		}
		const timerId = window.setTimeout(() => {
			followApprovalTimersRef.current.delete(key);
			saveFollowApproval(latestFollowApprovalRef.current[key]);
		}, 1000);
		followApprovalTimersRef.current.set(key, timerId);
	}, [saveFollowApproval]);

	useEffect(() => () => {
		for (const [key, timerId] of Array.from(followApprovalTimersRef.current.entries())) {
			window.clearTimeout(timerId);
			followApprovalTimersRef.current.delete(key);
			saveFollowApproval(latestFollowApprovalRef.current[key]);
		}
	}, [saveFollowApproval]);

	const commitPrivacyPatch = useCallback((patch: Partial<PrivacySnapshot>) => {
		const nextState: PrivacySnapshot = {
			...latestPrivacyRef.current,
			...patch,
		};
		latestPrivacyRef.current = nextState;
		setPrivacy(nextState);
		void pakkiApi<Misskey.entities.MeDetailed>('i/update', nextState)
			.then((res) => {
				if (res && typeof res === 'object') {
					bridge.account.updateLocally(res);
				} else {
					bridge.account.updateLocally(patch);
				}
			})
			.catch(() => {});
	}, [bridge]);

	const handleRequireSigninChange = useCallback(async (next: boolean) => {
		if (next && bridge.instanceInfo.federation !== 'none') {
			const { canceled } = await pakkiConfirm({
				type: 'warning',
				text: pakkiI18n.ts.acknowledgeNotesAndEnable,
			});
			if (canceled) return;
		}
		commitPrivacyPatch({ requireSigninToViewContents: next });
	}, [bridge.instanceInfo.federation, commitPrivacyPatch]);

	const followApprovalModes = useMemo<readonly PakkiSelectItem<FollowApprovalMode>[]>(() => [
		{ label: pakkiI18n.ts._followApproval.useDefault, value: 'default' },
		{ label: pakkiI18n.ts.disabled, value: 'disabled' },
		{ label: pakkiI18n.ts._followApproval.custom, value: 'custom' },
	], []);

	const followApprovalUnits = useMemo<readonly PakkiSelectItem<FollowApprovalPeriodUnit>[]>(() => [
		{ label: pakkiI18n.ts._time.hour, value: 'hour' },
		{ label: pakkiI18n.ts._time.day, value: 'day' },
	], []);

	const visibilityItems = useMemo<readonly PakkiSelectItem<'public' | 'followers' | 'private'>[]>(() => [
		{ label: pakkiI18n.ts.public, value: 'public' },
		{ label: pakkiI18n.ts.followers, value: 'followers' },
		{ label: pakkiI18n.ts.private, value: 'private' },
	], []);

	const chatScopeItems = useMemo<readonly PakkiSelectItem<PrivacySnapshot['chatScope']>[]>(() => [
		{ label: pakkiI18n.ts._chat._chatAllowedUsers.everyone, value: 'everyone' },
		{ label: pakkiI18n.ts._chat._chatAllowedUsers.followers, value: 'followers' },
		{ label: pakkiI18n.ts._chat._chatAllowedUsers.following, value: 'following' },
		{ label: pakkiI18n.ts._chat._chatAllowedUsers.mutual, value: 'mutual' },
		{ label: pakkiI18n.ts._chat._chatAllowedUsers.none, value: 'none' },
	], []);

	const noteRetentionTypeItems = useMemo<readonly PakkiSelectItem<'relative' | 'absolute' | null>[]>(() => [
		{ label: pakkiI18n.ts.none, value: null },
		{ label: pakkiI18n.ts._accountSettings.notesHavePassedSpecifiedPeriod, value: 'relative' },
		{ label: pakkiI18n.ts._accountSettings.notesOlderThanSpecifiedDateAndTime, value: 'absolute' },
	], []);

	const noteRetentionPresetItems = useMemo<readonly PakkiSelectItem<number | 'custom'>[]>(() => [
		{ label: pakkiI18n.ts.oneHour, value: -3600 },
		{ label: pakkiI18n.ts.oneDay, value: -86400 },
		{ label: pakkiI18n.ts.threeDays, value: -259200 },
		{ label: pakkiI18n.ts.oneWeek, value: -604800 },
		{ label: pakkiI18n.ts.oneMonth, value: -2592000 },
		{ label: pakkiI18n.ts.threeMonths, value: -7776000 },
		{ label: pakkiI18n.ts.oneYear, value: -31104000 },
		{ label: pakkiI18n.ts.custom, value: 'custom' },
	], []);

	if (!account) {
		return h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.signinRequired });
	}

	const renderFollowApprovalRow = (
		key: FollowApprovalKey,
		label: string,
		caption: string,
	) => {
		const setting = followApproval[key];
		const invalidPeriod = setting.mode === 'custom'
			&& followApprovalPeriodToSeconds(setting.amount, setting.unit) == null;

		return h('div', { key, className: styles.sectionGapSm, 'data-pakki-follow-approval': key },
			h(PakkiSelect<FollowApprovalMode>, {
				value: setting.mode,
				items: followApprovalModes,
				label,
				caption,
				onChange: (nextMode) => {
					const updated: FollowApprovalSettingState = { ...setting, mode: nextMode };
					latestFollowApprovalRef.current = { ...latestFollowApprovalRef.current, [key]: updated };
					setFollowApproval((prev) => ({ ...prev, [key]: updated }));
					saveFollowApproval(updated);
				},
			}),
			setting.mode === 'custom' && h(PakkiInput, {
				type: 'number',
				value: setting.amount,
				min: 1 / FOLLOW_APPROVAL_UNIT_SECONDS[setting.unit],
				max: FOLLOW_APPROVAL_MAX_SECONDS / FOLLOW_APPROVAL_UNIT_SECONDS[setting.unit],
				step: 'any',
				label: pakkiI18n.ts._followApproval.period,
				suffix: setting.unit === 'day' ? pakkiI18n.ts._time.day : pakkiI18n.ts._time.hour,
				caption: invalidPeriod
					? h('span', {
						'data-pakki-keep-caption': 'true',
						className: styles.inlineStatusError,
					}, pakkiI18n.ts._followApproval.invalidPeriod)
					: undefined,
				onChange: (nextAmount) => {
					const num = typeof nextAmount === 'number' ? nextAmount : Number.parseFloat(String(nextAmount));
					const updated: FollowApprovalSettingState = {
						...setting,
						amount: Number.isFinite(num) ? num : null,
					};
					latestFollowApprovalRef.current = { ...latestFollowApprovalRef.current, [key]: updated };
					setFollowApproval((prev) => ({ ...prev, [key]: updated }));
					scheduleFollowApprovalSave(key);
				},
			}),
			setting.mode === 'custom' && h(PakkiSelect<FollowApprovalPeriodUnit>, {
				value: setting.unit,
				items: followApprovalUnits,
				label: pakkiI18n.ts._followApproval.unit,
				onChange: (nextUnit) => {
					const updated: FollowApprovalSettingState = { ...setting, unit: nextUnit };
					latestFollowApprovalRef.current = { ...latestFollowApprovalRef.current, [key]: updated };
					setFollowApproval((prev) => ({ ...prev, [key]: updated }));
					saveFollowApproval(updated);
				},
			}),
		);
	};

	const renderLockdownThresholdControl = (
		field: 'makeNotesFollowersOnlyBefore' | 'makeNotesHiddenBefore',
		label: string,
		description: string,
		isCustomMode: boolean,
		setCustomMode: (next: boolean) => void,
	) => {
		const rawValue = privacy[field];
		const modeType: 'relative' | 'absolute' | null = rawValue == null
			? null
			: rawValue >= 0
				? 'absolute'
				: 'relative';
		const selectionValue: number | 'custom' | null = isCustomMode ? 'custom' : rawValue;
		const customMonths = rawValue != null ? Math.abs(rawValue) / (30 * 24 * 60 * 60) : null;

		return h(PakkiFormSlot, {
			label,
			caption: description,
		},
		h('div', { className: styles.sectionGapSm, 'data-pakki-lockdown-field': field },
			h(PakkiSelect<'relative' | 'absolute' | null>, {
				value: modeType,
				items: noteRetentionTypeItems,
				ariaLabel: label,
				onChange: (nextType) => {
					setCustomMode(false);
					if (nextType === 'relative') {
						commitPrivacyPatch({ [field]: -604800 });
					} else if (nextType === 'absolute') {
						commitPrivacyPatch({ [field]: Math.floor(Date.now() / 1000) });
					} else {
						commitPrivacyPatch({ [field]: null });
					}
				},
			}),
			modeType === 'relative' && h(PakkiSelect<number | 'custom'>, {
				value: selectionValue ?? -604800,
				items: noteRetentionPresetItems,
				onChange: (nextSel) => {
					if (nextSel === 'custom') {
						setCustomMode(true);
					} else {
						setCustomMode(false);
						commitPrivacyPatch({ [field]: nextSel });
					}
				},
			}),
			modeType === 'relative' && isCustomMode && h(PakkiInput, {
				type: 'number',
				value: customMonths,
				min: 1,
				suffix: pakkiI18n.ts._time.month,
				onChange: (nextMonths) => {
					const n = typeof nextMonths === 'number' ? nextMonths : Number.parseFloat(String(nextMonths));
					if (Number.isFinite(n) && n > 0) {
						commitPrivacyPatch({ [field]: -Math.abs(Math.floor(n)) * 30 * 24 * 60 * 60 });
					}
				},
			}),
			modeType === 'absolute' && rawValue != null && h(PakkiInput, {
				type: 'date',
				value: formatUnixSecondsToDateInput(rawValue),
				manualSave: true,
				onChange: (nextDateStr) => {
					const unix = parseDateInputToUnixSeconds(String(nextDateStr));
					if (unix != null) {
						commitPrivacyPatch({ [field]: unix });
					}
				},
			}),
		),
		);
	};

	return h('div', { className: styles.pageRoot, 'data-pakki-settings-page': 'privacy' },
		h(PakkiFormSection, {
			first: true,
			label: pakkiI18n.ts._followApproval.groupTitle,
		},
		h('div', { className: styles.sectionGap },
			h(PakkiSwitch, {
				checked: privacy.isLocked,
				label: pakkiI18n.ts.makeFollowManuallyApprove,
				caption: pakkiI18n.ts.lockedAccountInfo,
				onChange: (next) => commitPrivacyPatch({ isLocked: next }),
			}),
			h(PakkiFormSlot, {
				label: pakkiI18n.ts._followApproval.title,
			},
			h('div', { className: styles.sectionGap },
				h('div', null, pakkiI18n.ts._followApproval.description),
				privacy.isLocked && h(PakkiInfo, null, pakkiI18n.ts._followApproval.inactiveDescription),
				h(PakkiDisableSection, { disabled: privacy.isLocked },
					h('div', { className: styles.sectionGap },
						renderFollowApprovalRow(
							'followApprovalLocalSeconds',
							pakkiI18n.ts._followApproval.local,
							pakkiI18n.ts._followApproval.localDescription,
						),
						renderFollowApprovalRow(
							'followApprovalRemoteSeconds',
							pakkiI18n.ts._followApproval.remote,
							pakkiI18n.ts._followApproval.remoteDescription,
						),
					),
				),
			),
			),
			h(PakkiSwitch, {
				checked: privacy.autoAcceptFollowed,
				label: pakkiI18n.ts.autoAcceptFollowed,
				caption: pakkiI18n.ts._followApproval.autoAcceptDescription,
				onChange: (next) => commitPrivacyPatch({ autoAcceptFollowed: next }),
			}),
		),
		),
		h(PakkiSwitch, {
			checked: privacy.publicReactions,
			label: pakkiI18n.ts.makeReactionsPublic,
			caption: pakkiI18n.ts.makeReactionsPublicDescription,
			onChange: (next) => commitPrivacyPatch({ publicReactions: next }),
		}),
		h(PakkiSelect<'public' | 'followers' | 'private'>, {
			value: privacy.followingVisibility,
			items: visibilityItems,
			label: pakkiI18n.ts.followingVisibility,
			onChange: (next) => commitPrivacyPatch({ followingVisibility: next }),
		}),
		h(PakkiSelect<'public' | 'followers' | 'private'>, {
			value: privacy.followersVisibility,
			items: visibilityItems,
			label: pakkiI18n.ts.followersVisibility,
			onChange: (next) => commitPrivacyPatch({ followersVisibility: next }),
		}),
		h(PakkiSwitch, {
			checked: privacy.hideOnlineStatus,
			label: pakkiI18n.ts.hideOnlineStatus,
			caption: pakkiI18n.ts.hideOnlineStatusDescription,
			onChange: (next) => commitPrivacyPatch({ hideOnlineStatus: next }),
		}),
		h(PakkiSwitch, {
			checked: privacy.noCrawle,
			label: pakkiI18n.ts.noCrawle,
			caption: pakkiI18n.ts.noCrawleDescription,
			onChange: (next) => commitPrivacyPatch({ noCrawle: next }),
		}),
		h(PakkiSwitch, {
			checked: privacy.preventAiLearning,
			label: pakkiI18n.ts.preventAiLearning,
			caption: pakkiI18n.ts.preventAiLearningDescription,
			onChange: (next) => commitPrivacyPatch({ preventAiLearning: next }),
		}),
		h(PakkiSwitch, {
			checked: privacy.isExplorable,
			label: pakkiI18n.ts.makeExplorable,
			caption: pakkiI18n.ts.makeExplorableDescription,
			onChange: (next) => commitPrivacyPatch({ isExplorable: next }),
		}),
		h(PakkiFormSection, {
			label: pakkiI18n.ts.directMessage,
		},
		h('div', { className: styles.sectionGap },
			account.policies?.chatAvailability === 'unavailable' && h(PakkiInfo, null,
				pakkiI18n.ts._chat.chatNotAvailableForThisAccountOrServer,
			),
			h(PakkiSelect<PrivacySnapshot['chatScope']>, {
				value: privacy.chatScope,
				items: chatScopeItems,
				label: pakkiI18n.ts._chat.chatAllowedUsers,
				caption: pakkiI18n.ts._chat.chatAllowedUsers_note,
				onChange: (next) => commitPrivacyPatch({ chatScope: next }),
			}),
		),
		),
		h(PakkiFormSection, {
			label: pakkiI18n.ts.lockdown,
		},
		h('div', { className: styles.sectionGap },
			h(PakkiSwitch, {
				checked: privacy.requireSigninToViewContents,
				label: pakkiI18n.ts._accountSettings.requireSigninToViewContents,
				caption: h('span', { className: styles.captionStack },
					h('span', { className: styles.captionLine }, pakkiI18n.ts._accountSettings.requireSigninToViewContentsDescription1),
					h('span', { className: styles.captionLine },
						h('i', { className: cxLikeWarnIcon(), 'aria-hidden': true }),
						' ',
						pakkiI18n.ts._accountSettings.requireSigninToViewContentsDescription2,
					),
				),
				onChange: (next) => {
					void handleRequireSigninChange(next);
				},
			}),
			renderLockdownThresholdControl(
				'makeNotesFollowersOnlyBefore',
				pakkiI18n.ts._accountSettings.makeNotesFollowersOnlyBefore,
				pakkiI18n.ts._accountSettings.makeNotesFollowersOnlyBeforeDescription,
				followersOnlyCustomMode,
				setFollowersOnlyCustomMode,
			),
			renderLockdownThresholdControl(
				'makeNotesHiddenBefore',
				pakkiI18n.ts._accountSettings.makeNotesHiddenBefore,
				pakkiI18n.ts._accountSettings.makeNotesHiddenBeforeDescription,
				hiddenCustomMode,
				setHiddenCustomMode,
			),
			h(PakkiInfo, { warn: true }, pakkiI18n.ts._accountSettings.mayNotEffectSomeSituations),
		),
		),
	);
}

function cxLikeWarnIcon(): string {
	return `ti ti-alert-triangle ${styles.inlineStatusWarn}`;
}
