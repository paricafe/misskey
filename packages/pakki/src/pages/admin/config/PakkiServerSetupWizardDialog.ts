/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { PakkiModalWindow } from '../../../overlays/PakkiModalWindow.js';
import { mountPakkiOverlay, pakkiAlert, pakkiWaiting } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiRadios } from '../../../ui/PakkiRadios.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import {
	extractAdminApiErrorCode,
	extractAdminApiErrorMessage,
	useRefreshInstanceMeta,
} from './admin-config-helpers.js';
import styles from './pakki-admin-config.module.scss';
import type { PakkiModalWindowHandle } from '../../../overlays/PakkiModalWindow.js';
import type * as Misskey from 'misskey-js';

type UseMode = 'single' | 'group' | 'open';
type ScaleMode = 'small' | 'medium' | 'large';
type YesNo = 'yes' | 'no';

export type PakkiServerSetupWizardDialogProps = {
	token?: string;
	onFinished?: () => void;
	onClosed?: () => void;
};

function computeWizardServerSettings(opts: {
	useMode: UseMode;
	scale: ScaleMode;
	federation: YesNo;
	remoteContentsCleaning: boolean;
}): Misskey.entities.AdminUpdateMetaRequest {
	const enableReactionsBuffering = opts.useMode === 'single' ? false : opts.scale !== 'small';
	return {
		singleUserMode: opts.useMode === 'single',
		disableRegistration: opts.useMode !== 'open',
		emailRequiredForSignup: opts.useMode === 'open',
		enableIpLogging: opts.useMode === 'open',
		federation: opts.federation === 'yes' ? 'all' : 'none',
		enableRemoteNotesCleaning: opts.remoteContentsCleaning,
		enableFanoutTimeline: true,
		enableFanoutTimelineDbFallback: opts.useMode === 'single',
		enableReactionsBuffering,
		clientOptions: {
			entrancePageStyle: opts.useMode === 'open' ? 'classic' : 'simple',
		},
	};
}

function computeWizardDefaultPolicies(
	useMode: UseMode,
	scale: ScaleMode,
): Partial<Misskey.entities.RolePolicies> {
	const driveCapacityMb = useMode === 'single' ? 8192 : useMode === 'group' ? 1000 : 100;
	const rateLimitFactor = useMode === 'single'
		? 0.3
		: useMode === 'group'
			? 0.7
			: scale === 'small'
				? 1
				: scale === 'medium'
					? 1.25
					: 1.5;
	const userListLimit = useMode === 'single' ? 100 : useMode === 'group' ? 5 : 3;
	const antennaLimit = useMode === 'single' ? 100 : useMode === 'group' ? 5 : 0;
	const webhookLimit = useMode === 'single' ? 100 : 0;
	const canImport = useMode === 'single';

	return {
		rateLimitFactor,
		driveCapacityMb,
		userListLimit,
		antennaLimit,
		webhookLimit,
		canImportFollowing: canImport,
		canImportMuting: canImport,
		canImportBlocking: canImport,
		canImportUserLists: canImport,
		canImportAntennas: canImport,
	};
}

export function PakkiServerSetupWizardDialog({
	token,
	onFinished,
	onClosed,
}: PakkiServerSetupWizardDialogProps) {
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	const refreshInstanceMeta = useRefreshInstanceMeta();

	const [serverName, setServerName] = useState('');
	const [useMode, setUseMode] = useState<UseMode>('single');
	const [scale, setScale] = useState<ScaleMode>('small');
	const [federation, setFederation] = useState<YesNo>('no');
	const [remoteContentsCleaning, setRemoteContentsCleaning] = useState(true);
	const [adminName, setAdminName] = useState('');
	const [adminEmail, setAdminEmail] = useState('');
	const [applying, setApplying] = useState(false);

	const serverSettings = useMemo(
		() => computeWizardServerSettings({ useMode, scale, federation, remoteContentsCleaning }),
		[federation, remoteContentsCleaning, scale, useMode],
	);

	const defaultPolicies = useMemo(
		() => computeWizardDefaultPolicies(useMode, scale),
		[scale, useMode],
	);

	const yesNoLabel = (val: boolean | undefined) => (val ? pakkiI18n.ts.yes : pakkiI18n.ts.no);

	const summaryRows: ReadonlyArray<readonly [string, string]> = [
		[pakkiI18n.ts._serverSettings.singleUserMode, yesNoLabel(serverSettings.singleUserMode)],
		[pakkiI18n.ts._serverSettings.openRegistration, yesNoLabel(!serverSettings.disableRegistration)],
		[pakkiI18n.ts.emailRequiredForSignup, yesNoLabel(serverSettings.emailRequiredForSignup)],
		[pakkiI18n.ts._pakki.adminLogIp, yesNoLabel(serverSettings.enableIpLogging)],
		[pakkiI18n.ts.federation, serverSettings.federation === 'none' ? pakkiI18n.ts.no : pakkiI18n.ts.all],
		[pakkiI18n.ts._serverSettings.remoteNotesCleaning, yesNoLabel(serverSettings.enableRemoteNotesCleaning)],
		['FTT', yesNoLabel(serverSettings.enableFanoutTimeline)],
		[`FTT/${pakkiI18n.ts._serverSettings.fanoutTimelineDbFallback}`, yesNoLabel(serverSettings.enableFanoutTimelineDbFallback)],
		['RBT', yesNoLabel(serverSettings.enableReactionsBuffering)],
		[pakkiI18n.ts._serverSettings.entrancePageStyle, String(serverSettings.clientOptions?.entrancePageStyle ?? 'simple')],
		[`${pakkiI18n.ts._role.baseRole}/${pakkiI18n.ts._role._options.rateLimitFactor}`, String(defaultPolicies.rateLimitFactor)],
		[`${pakkiI18n.ts._role.baseRole}/${pakkiI18n.ts._role._options.driveCapacity}`, `${defaultPolicies.driveCapacityMb} MB`],
		[`${pakkiI18n.ts._role.baseRole}/${pakkiI18n.ts._role._options.userListMax}`, String(defaultPolicies.userListLimit)],
		[`${pakkiI18n.ts._role.baseRole}/${pakkiI18n.ts._role._options.antennaMax}`, String(defaultPolicies.antennaLimit)],
		[`${pakkiI18n.ts._role.baseRole}/${pakkiI18n.ts._role._options.webhookMax}`, String(defaultPolicies.webhookLimit)],
		[`${pakkiI18n.ts._role.baseRole}/${pakkiI18n.ts._role._options.canImportFollowing}`, yesNoLabel(defaultPolicies.canImportFollowing)],
		[`${pakkiI18n.ts._role.baseRole}/${pakkiI18n.ts._role._options.canImportMuting}`, yesNoLabel(defaultPolicies.canImportMuting)],
		[`${pakkiI18n.ts._role.baseRole}/${pakkiI18n.ts._role._options.canImportBlocking}`, yesNoLabel(defaultPolicies.canImportBlocking)],
		[`${pakkiI18n.ts._role.baseRole}/${pakkiI18n.ts._role._options.canImportUserLists}`, yesNoLabel(defaultPolicies.canImportUserLists)],
		[`${pakkiI18n.ts._role.baseRole}/${pakkiI18n.ts._role._options.canImportAntennas}`, yesNoLabel(defaultPolicies.canImportAntennas)],
	];

	const applySettings = useCallback(async () => {
		if (applying) return;
		setApplying(true);
		const closeWaiting = pakkiWaiting();
		try {
			await Promise.all([
				pakkiApi('admin/update-meta', {
					...serverSettings,
					name: serverName === '' ? undefined : serverName,
					maintainerName: adminName === '' ? undefined : adminName,
					maintainerEmail: adminEmail === '' ? undefined : adminEmail,
				}, undefined, token),
				pakkiApi('admin/roles/update-default-policies', {
					policies: defaultPolicies,
				}, undefined, token),
			]);
			await refreshInstanceMeta();
			onFinished?.();
			modalRef.current?.close();
		} catch (err) {
			void pakkiAlert({
				type: 'error',
				title: extractAdminApiErrorCode(err),
				text: extractAdminApiErrorMessage(err),
			});
		} finally {
			setApplying(false);
			closeWaiting();
		}
	}, [
		adminEmail,
		adminName,
		applying,
		defaultPolicies,
		onFinished,
		refreshInstanceMeta,
		serverName,
		serverSettings,
		token,
	]);

	return h(PakkiModalWindow, {
		ref: modalRef,
		withOkButton: false,
		okButtonDisabled: false,
		width: 500,
		height: 600,
		onClose: () => modalRef.current?.close(),
		onClosed: () => onClosed?.(),
		header: h('span', null, pakkiI18n.ts._pakki.adminSetup),
	},
	h('div', {
		className: `_spacer ${styles.wizardSpacer}`,
		'data-pakki-server-setup-wizard': 'true',
	},
	h('div', { className: '_gaps_m' },
		h(PakkiInput, {
			value: serverName,
			label: pakkiI18n.ts.instanceName,
			onChange: (next) => setServerName(String(next ?? '')),
		}),
		h(PakkiFolder, {
			defaultOpen: true,
			label: pakkiI18n.ts._serverSetupWizard.howWillYouUseMisskey,
			icon: h('i', { className: 'ti ti-settings-question', 'aria-hidden': true }),
		},
		h('div', { className: '_gaps_s' },
			h(PakkiRadios<UseMode>, {
				value: useMode,
				vertical: true,
				onChange: setUseMode,
				options: [
					{ value: 'single', label: pakkiI18n.ts._serverSetupWizard._use.single, icon: 'ti ti-user', caption: pakkiI18n.ts._serverSetupWizard._use.single_description },
					{ value: 'group', label: pakkiI18n.ts._serverSetupWizard._use.group, icon: 'ti ti-lock', caption: pakkiI18n.ts._serverSetupWizard._use.group_description },
					{ value: 'open', label: pakkiI18n.ts._serverSetupWizard._use.open, icon: 'ti ti-world', caption: pakkiI18n.ts._serverSetupWizard._use.open_description },
				],
			}),
			useMode === 'single' && h(PakkiInfo, null, pakkiI18n.ts._serverSetupWizard._use.single_youCanCreateMultipleAccounts),
			useMode === 'open' && h(PakkiInfo, { warn: true }, h('strong', null, `${pakkiI18n.ts.advice}:`), ' ', pakkiI18n.ts._serverSetupWizard.openServerAdvice),
			useMode === 'open' && h(PakkiInfo, { warn: true }, h('strong', null, `${pakkiI18n.ts.advice}:`), ' ', pakkiI18n.ts._serverSetupWizard.openServerAntiSpamAdvice),
		),
		),
		useMode !== 'single' && h(PakkiFolder, {
			defaultOpen: true,
			label: pakkiI18n.ts._serverSetupWizard.howManyUsersDoYouExpect,
			icon: h('i', { className: 'ti ti-users', 'aria-hidden': true }),
		},
		h('div', { className: '_gaps_s' },
			h(PakkiRadios<ScaleMode>, {
				value: scale,
				vertical: true,
				onChange: setScale,
				options: [
					{ value: 'small', label: pakkiI18n.ts._serverSetupWizard._scale.small, icon: 'ti ti-user' },
					{ value: 'medium', label: pakkiI18n.ts._serverSetupWizard._scale.medium, icon: 'ti ti-users' },
					{ value: 'large', label: pakkiI18n.ts._serverSetupWizard._scale.large, icon: 'ti ti-users-group' },
				],
			}),
			scale === 'large' && h(PakkiInfo, null, h('strong', null, `${pakkiI18n.ts.advice}:`), ' ', pakkiI18n.ts._serverSetupWizard.largeScaleServerAdvice),
		),
		),
		h(PakkiFolder, {
			defaultOpen: true,
			label: pakkiI18n.ts._serverSetupWizard.doYouConnectToFediverse,
			icon: h('i', { className: 'ti ti-planet', 'aria-hidden': true }),
		},
		h('div', { className: '_gaps_s' },
			h('div', null,
				pakkiI18n.ts._serverSetupWizard.doYouConnectToFediverse_description1,
				h('br'),
				pakkiI18n.ts._serverSetupWizard.doYouConnectToFediverse_description2,
				h('br'),
				h('a', {
					href: 'https://wikipedia.org/wiki/Fediverse',
					target: '_blank',
					rel: 'noopener noreferrer',
					className: '_link',
				}, pakkiI18n.ts.learnMore),
			),
			h(PakkiRadios<YesNo>, {
				value: federation,
				vertical: true,
				onChange: setFederation,
				options: [
					{ value: 'yes', label: pakkiI18n.ts.yes },
					{ value: 'no', label: pakkiI18n.ts.no },
				],
			}),
			federation === 'yes' && h(PakkiInfo, null, pakkiI18n.ts._serverSetupWizard.youCanConfigureMoreFederationSettingsLater),
			federation === 'yes' && h(PakkiSwitch, {
				checked: remoteContentsCleaning,
				label: pakkiI18n.ts._serverSetupWizard.remoteContentsCleaning,
				caption: pakkiI18n.ts._serverSetupWizard.remoteContentsCleaning_description,
				onChange: setRemoteContentsCleaning,
			}),
		),
		),
		(useMode === 'open' || federation === 'yes') && h(PakkiFolder, {
			defaultOpen: true,
			label: pakkiI18n.ts._serverSetupWizard.adminInfo,
			icon: h('i', { className: 'ti ti-mail', 'aria-hidden': true }),
		},
		h('div', { className: '_gaps_s' },
			h('div', null, pakkiI18n.ts._serverSetupWizard.adminInfo_description),
			h(PakkiInfo, { warn: true }, pakkiI18n.ts._serverSetupWizard.adminInfo_mustBeFilled),
			h(PakkiInput, {
				value: adminName,
				label: pakkiI18n.ts.maintainerName,
				onChange: (next) => setAdminName(String(next ?? '')),
			}),
			h(PakkiInput, {
				value: adminEmail,
				type: 'email',
				label: pakkiI18n.ts.maintainerEmail,
				onChange: (next) => setAdminEmail(String(next ?? '')),
			}),
		),
		),
		h(PakkiFolder, {
			defaultOpen: true,
			maxHeight: 300,
			label: pakkiI18n.ts._serverSetupWizard.followingSettingsAreRecommended,
			icon: h('i', { className: 'ti ti-adjustments-alt', 'aria-hidden': true }),
			footer: h('div', { className: styles.wizardFooterCenter },
				h(PakkiButton, {
					gradate: true,
					large: true,
					rounded: true,
					disabled: applying,
					wait: applying,
					dataTestId: 'server-setup-wizard-apply',
					onClick: () => {
						void applySettings();
					},
				}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', pakkiI18n.ts._serverSetupWizard.applyTheseSettings),
			),
		},
		h('div', { className: '_gaps_s' },
			summaryRows.map(([k, v]) => h('div', { key: k, className: styles.wizardSummaryRow },
				h('div', { className: styles.wizardSummaryKey }, `${k}:`),
				h('div', { className: styles.wizardSummaryValue }, v),
			)),
		),
		),
	),
	),
	);
}

export function showPakkiServerSetupWizardDialog(opts: { token?: string } = {}): Promise<void> {
	return new Promise((resolve) => {
		let settled = false;
		const finish = () => {
			if (settled) return;
			settled = true;
			resolve();
		};
		mountPakkiOverlay((dispose) => h(PakkiServerSetupWizardDialog, {
			token: opts.token,
			onFinished: finish,
			onClosed: () => {
				finish();
				dispose();
			},
		}));
	});
}
