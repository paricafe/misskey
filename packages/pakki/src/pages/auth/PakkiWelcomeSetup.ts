/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import { host as configHost, version as configVersion } from '@@/js/config.js';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { pakkiAlert, pakkiWaiting } from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiRadios } from '../../ui/PakkiRadios.js';
import { PakkiSwitch } from '../../ui/PakkiSwitch.js';
import {
	extractApiErrorCode,
	extractApiErrorMessage,
	resolveDisplayUnicodeHost,
} from './auth-helpers.js';
import styles from './pakki-auth.module.scss';
import type * as Misskey from 'misskey-js';
import type { FormEvent } from 'react';

type UseMode = 'single' | 'group' | 'open';
type ScaleMode = 'small' | 'medium' | 'large';
type YesNo = 'yes' | 'no';

function computeServerSettings(opts: {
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

function computeDefaultPolicies(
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

export function PakkiWelcomeSetup() {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();

	const [setupPassword, setSetupPassword] = useState('');
	const [username, setUsername] = useState('');
	const [password, setPassword] = useState('');
	const [accountCreating, setAccountCreating] = useState(false);
	const [accountCreated, setAccountCreated] = useState(false);
	const [adminToken, setAdminToken] = useState<string | null>(null);
	const [step, setStep] = useState(0);

	const [serverName, setServerName] = useState('');
	const [useMode, setUseMode] = useState<UseMode>('single');
	const [scale, setScale] = useState<ScaleMode>('small');
	const [federation, setFederation] = useState<YesNo>('no');
	const [remoteCleaning, setRemoteCleaning] = useState(true);
	const [adminName, setAdminName] = useState('');
	const [adminEmail, setAdminEmail] = useState('');
	const [applying, setApplying] = useState(false);

	const unicodeHost = useMemo(
		() => resolveDisplayUnicodeHost(snapshot?.localHost ?? configHost, bridge),
		[bridge, snapshot?.localHost],
	);

	const version = snapshot?.instanceVersion ?? configVersion;

	const serverSettings = useMemo(
		() => computeServerSettings({ useMode, scale, federation, remoteContentsCleaning: remoteCleaning }),
		[federation, remoteCleaning, scale, useMode],
	);
	const defaultPolicies = useMemo(
		() => computeDefaultPolicies(useMode, scale),
		[scale, useMode],
	);

	const handleCreateAccount = useCallback(async (ev: FormEvent<HTMLFormElement>) => {
		ev.preventDefault();
		if (accountCreating) return;
		setAccountCreating(true);
		const closeWaiting = pakkiWaiting();

		try {
			const res = await pakkiApi<{ token: string }>('admin/accounts/create', {
				username: username.trim(),
				password,
				setupPassword: setupPassword === '' ? null : setupPassword,
			});
			setAdminToken(res.token);
			setAccountCreated(true);
		} catch (err) {
			const code = extractApiErrorCode(err);
			let title = pakkiI18n.ts.somethingHappened;
			let text = extractApiErrorMessage(err, pakkiI18n.ts.somethingHappened);
			if (code === 'ACCESS_DENIED') {
				title = pakkiI18n.ts.permissionDeniedError;
				text = pakkiI18n.ts.operationForbidden;
			} else if (code === 'INCORRECT_INITIAL_PASSWORD') {
				title = pakkiI18n.ts.permissionDeniedError;
				text = pakkiI18n.ts.incorrectPassword;
			}
			void pakkiAlert({ type: 'error', title, text });
		} finally {
			setAccountCreating(false);
			closeWaiting();
		}
	}, [accountCreating, password, setupPassword, username]);

	const handleApplySettings = useCallback(async () => {
		if (!adminToken || applying) return;
		setApplying(true);
		const closeWaiting = pakkiWaiting();

		try {
			await Promise.all([
				pakkiApi('admin/update-meta', {
					...serverSettings,
					...(serverName.trim() !== '' ? { name: serverName.trim() } : {}),
					...(adminName.trim() !== '' ? { maintainerName: adminName.trim() } : {}),
					...(adminEmail.trim() !== '' ? { maintainerEmail: adminEmail.trim() } : {}),
				}, undefined, adminToken),
				pakkiApi('admin/roles/update-default-policies', {
					policies: defaultPolicies,
				}, undefined, adminToken),
			]);
			setStep(2);
		} catch (err) {
			const code = extractApiErrorCode(err);
			void pakkiAlert({
				type: 'error',
				title: code ?? pakkiI18n.ts.somethingHappened,
				text: extractApiErrorMessage(err, pakkiI18n.ts.somethingHappened),
			});
		} finally {
			setApplying(false);
			closeWaiting();
		}
	}, [adminEmail, adminName, adminToken, applying, defaultPolicies, serverName, serverSettings]);

	const handleFinish = useCallback(() => {
		if (!adminToken) return;
		void bridge?.actions.loginWithToken?.(adminToken);
	}, [adminToken, bridge]);

	const yesNoLabel = (val: boolean | undefined) => (val ? pakkiI18n.ts.yes : pakkiI18n.ts.no);

	const summaryRows: Array<[string, string]> = [
		[pakkiI18n.ts._serverSettings.singleUserMode, yesNoLabel(serverSettings.singleUserMode)],
		[pakkiI18n.ts._serverSettings.openRegistration, yesNoLabel(!serverSettings.disableRegistration)],
		[pakkiI18n.ts.emailRequiredForSignup, yesNoLabel(serverSettings.emailRequiredForSignup)],
		['Log IP', yesNoLabel(serverSettings.enableIpLogging)],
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

	return h('div', {
		className: styles.pageShell,
		'data-pakki-welcome-setup': 'true',
	},
	h('div', { className: cx(styles.authCard, styles.authCardSetup) },
		h('div', { className: styles.setupHeader },
			h('div', { className: styles.setupTitle }, pakkiI18n.ts._pakki.welcomeToMisskey),
			h('div', { className: styles.setupVersion }, `v${version}`),
		),
		h('div', { className: styles.cardBody },
			!accountCreated && h('form', {
				className: styles.formStack,
				'data-testid': 'setup-account-form',
				onSubmit: handleCreateAccount,
			},
			h('div', { className: styles.centerText },
				h('div', { style: { fontWeight: 700 } }, pakkiI18n.ts._serverSetupWizard.installCompleted),
				h('div', { className: styles.mutedText }, pakkiI18n.ts._serverSetupWizard.firstCreateAccount),
			),
			h(PakkiInput, {
				value: setupPassword,
				onChange: (next) => setSetupPassword(String(next ?? '')),
				type: 'password',
				withPasswordToggle: true,
				label: pakkiI18n.ts.initialPasswordForSetup,
				caption: pakkiI18n.ts.initialPasswordForSetupDescription,
				prefix: h('i', { className: 'ti ti-lock', 'aria-hidden': true }),
				name: 'setupPassword',
				ariaLabel: pakkiI18n.ts.initialPasswordForSetup,
			}),
			h(PakkiInput, {
				value: username,
				onChange: (next) => setUsername(String(next ?? '')),
				type: 'text',
				pattern: '^[a-zA-Z0-9_]{1,20}$',
				spellcheck: false,
				required: true,
				label: pakkiI18n.ts.username,
				caption: pakkiI18n.ts.usernameInfo,
				prefix: '@',
				suffix: unicodeHost ? `@${unicodeHost}` : undefined,
				name: 'adminUsername',
				ariaLabel: pakkiI18n.ts.username,
			}),
			h(PakkiInput, {
				value: password,
				onChange: (next) => setPassword(String(next ?? '')),
				type: 'password',
				withPasswordToggle: true,
				required: true,
				label: pakkiI18n.ts.password,
				prefix: h('i', { className: 'ti ti-lock', 'aria-hidden': true }),
				name: 'adminPassword',
				ariaLabel: pakkiI18n.ts.password,
			}),
			h('div', { className: styles.centerRow },
				h(PakkiButton, {
					type: 'submit',
					gradate: true,
					large: true,
					rounded: true,
					disabled: accountCreating,
					dataTestId: 'admin-ok',
				}, accountCreating ? `${pakkiI18n.ts.processing}...` : pakkiI18n.ts.next),
			),
			),
			accountCreated && step === 0 && h('div', { className: styles.formStack, 'data-testid': 'setup-account-created' },
				h('div', { className: styles.centerText, style: { fontWeight: 700 } }, pakkiI18n.ts._serverSetupWizard.accountCreated),
				h('div', { className: styles.centerRow },
					h(PakkiButton, {
						gradate: true,
						large: true,
						rounded: true,
						dataTestId: 'setup-step0-next',
						onClick: () => setStep(1),
					}, pakkiI18n.ts.next),
				),
			),
			accountCreated && step === 1 && h('div', { className: styles.formStack, 'data-testid': 'setup-wizard-step' },
				h('div', { className: styles.centerText },
					h('div', { style: { fontSize: '1.1rem', fontWeight: 700 } }, pakkiI18n.ts._serverSetupWizard.serverSetting),
					h('div', { className: styles.mutedText }, pakkiI18n.ts._serverSetupWizard.youCanEasilyConfigureOptimalServerSettingsWithThisWizard),
					h('div', { className: styles.mutedText }, pakkiI18n.ts._serverSetupWizard.settingsYouMakeHereCanBeChangedLater),
				),
				h(PakkiInput, {
					value: serverName,
					onChange: (next) => setServerName(String(next ?? '')),
					label: pakkiI18n.ts.instanceName,
					name: 'serverName',
				}),
				h(PakkiFolder, {
					defaultOpen: true,
					label: pakkiI18n.ts._serverSetupWizard.howWillYouUseMisskey,
					icon: h('i', { className: 'ti ti-settings-question', 'aria-hidden': true }),
				},
				h('div', { className: styles.formStack },
					h(PakkiRadios<UseMode>, {
						value: useMode,
						onChange: setUseMode,
						vertical: true,
						options: [
							{ value: 'single', label: pakkiI18n.ts._serverSetupWizard._use.single, icon: 'ti ti-user', caption: pakkiI18n.ts._serverSetupWizard._use.single_description },
							{ value: 'group', label: pakkiI18n.ts._serverSetupWizard._use.group, icon: 'ti ti-lock', caption: pakkiI18n.ts._serverSetupWizard._use.group_description },
							{ value: 'open', label: pakkiI18n.ts._serverSetupWizard._use.open, icon: 'ti ti-world', caption: pakkiI18n.ts._serverSetupWizard._use.open_description },
						],
					}),
					useMode === 'single' && h(PakkiInfo, null, pakkiI18n.ts._serverSetupWizard._use.single_youCanCreateMultipleAccounts),
					useMode === 'open' && h(PakkiInfo, { warn: true }, h('strong', null, pakkiI18n.ts.advice, ': '), pakkiI18n.ts._serverSetupWizard.openServerAdvice),
					useMode === 'open' && h(PakkiInfo, { warn: true }, h('strong', null, pakkiI18n.ts.advice, ': '), pakkiI18n.ts._serverSetupWizard.openServerAntiSpamAdvice),
				),
				),
				useMode !== 'single' && h(PakkiFolder, {
					defaultOpen: true,
					label: pakkiI18n.ts._serverSetupWizard.howManyUsersDoYouExpect,
					icon: h('i', { className: 'ti ti-users', 'aria-hidden': true }),
				},
				h('div', { className: styles.formStack },
					h(PakkiRadios<ScaleMode>, {
						value: scale,
						onChange: setScale,
						vertical: true,
						options: [
							{ value: 'small', label: pakkiI18n.ts._serverSetupWizard._scale.small, icon: 'ti ti-user' },
							{ value: 'medium', label: pakkiI18n.ts._serverSetupWizard._scale.medium, icon: 'ti ti-users' },
							{ value: 'large', label: pakkiI18n.ts._serverSetupWizard._scale.large, icon: 'ti ti-users-group' },
						],
					}),
					scale === 'large' && h(PakkiInfo, null, h('strong', null, pakkiI18n.ts.advice, ': '), pakkiI18n.ts._serverSetupWizard.largeScaleServerAdvice),
				),
				),
				h(PakkiFolder, {
					defaultOpen: true,
					label: pakkiI18n.ts._serverSetupWizard.doYouConnectToFediverse,
					icon: h('i', { className: 'ti ti-planet', 'aria-hidden': true }),
				},
				h('div', { className: styles.formStack },
					h('div', { className: styles.mutedText },
						pakkiI18n.ts._serverSetupWizard.doYouConnectToFediverse_description1,
						h('br'),
						pakkiI18n.ts._serverSetupWizard.doYouConnectToFediverse_description2,
						h('br'),
						h('a', { href: 'https://wikipedia.org/wiki/Fediverse', target: '_blank', rel: 'noopener noreferrer', className: '_link' }, pakkiI18n.ts.learnMore),
					),
					h(PakkiRadios<YesNo>, {
						value: federation,
						onChange: setFederation,
						vertical: true,
						options: [
							{ value: 'yes', label: pakkiI18n.ts.yes },
							{ value: 'no', label: pakkiI18n.ts.no },
						],
					}),
					federation === 'yes' && h(PakkiInfo, null, pakkiI18n.ts._serverSetupWizard.youCanConfigureMoreFederationSettingsLater),
					federation === 'yes' && h(PakkiSwitch, {
						checked: remoteCleaning,
						onChange: setRemoteCleaning,
						label: pakkiI18n.ts._serverSetupWizard.remoteContentsCleaning,
						caption: pakkiI18n.ts._serverSetupWizard.remoteContentsCleaning_description,
					}),
				),
				),
				(useMode === 'open' || federation === 'yes') && h(PakkiFolder, {
					defaultOpen: true,
					label: pakkiI18n.ts._serverSetupWizard.adminInfo,
					icon: h('i', { className: 'ti ti-mail', 'aria-hidden': true }),
				},
				h('div', { className: styles.formStack },
					h('div', { className: styles.mutedText }, pakkiI18n.ts._serverSetupWizard.adminInfo_description),
					h(PakkiInfo, { warn: true }, pakkiI18n.ts._serverSetupWizard.adminInfo_mustBeFilled),
					h(PakkiInput, {
						value: adminName,
						onChange: (next) => setAdminName(String(next ?? '')),
						label: pakkiI18n.ts.maintainerName,
					}),
					h(PakkiInput, {
						value: adminEmail,
						onChange: (next) => setAdminEmail(String(next ?? '')),
						type: 'email',
						label: pakkiI18n.ts.maintainerEmail,
					}),
				),
				),
				h(PakkiFolder, {
					defaultOpen: true,
					maxHeight: 300,
					label: pakkiI18n.ts._serverSetupWizard.followingSettingsAreRecommended,
					icon: h('i', { className: 'ti ti-adjustments-alt', 'aria-hidden': true }),
					footer: h(PakkiButton, {
						gradate: true,
						large: true,
						rounded: true,
						disabled: applying,
						dataTestId: 'server-setup-wizard-apply',
						onClick: () => {
							void handleApplySettings();
						},
					}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', pakkiI18n.ts._serverSetupWizard.applyTheseSettings),
				},
				h('div', { className: styles.setupSummaryList },
					summaryRows.map(([k, v]) => h('div', { key: k, className: styles.setupSummaryRow },
						h('span', { style: { fontWeight: 600 } }, k),
						h('span', { className: styles.tabularNums }, v),
					)),
				),
				),
				h('div', { className: styles.centerRow },
					h(PakkiButton, {
						rounded: true,
						dataTestId: 'setup-skip-settings',
						onClick: () => setStep(2),
					}, pakkiI18n.ts._serverSetupWizard.skipSettings),
				),
			),
			accountCreated && step === 2 && h('div', { className: styles.formStack, 'data-testid': 'setup-complete-step' },
				h('div', { className: styles.centerText },
					h('div', { style: { fontWeight: 700 } }, pakkiI18n.ts._serverSetupWizard.settingsCompleted),
					h('div', { className: styles.mutedText }, pakkiI18n.ts._serverSetupWizard.settingsCompleted_description),
					h('div', { className: styles.mutedText }, pakkiI18n.ts._serverSetupWizard.settingsCompleted_description2),
				),
				h('div', { className: styles.donationBox },
					h('div', { style: { fontWeight: 700 } }, pakkiI18n.ts._serverSetupWizard.donationRequest),
					h('div', { className: styles.mutedText },
						pakkiI18n.ts._serverSetupWizard._donationRequest.text1,
						h('br'),
						pakkiI18n.ts._serverSetupWizard._donationRequest.text2,
						h('br'),
						pakkiI18n.ts._serverSetupWizard._donationRequest.text3,
					),
					h('a', {
						href: 'https://misskey-hub.net/docs/donate/',
						target: '_blank',
						rel: 'noopener noreferrer',
						className: '_link',
					}, pakkiI18n.ts.learnMore),
				),
				h('div', { className: styles.centerRow },
					h(PakkiButton, {
						gradate: true,
						large: true,
						rounded: true,
						dataTestId: 'setup-finish',
						onClick: handleFinish,
					}, pakkiI18n.ts.start),
				),
			),
		),
	),
	);
}
