/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo } from 'react';
import { pakkiI18n } from '../../../core/runtime.js';
import { pakkiApiWithDialog } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiRadios } from '../../../ui/PakkiRadios.js';
import { PakkiRange } from '../../../ui/PakkiRange.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../../ui/PakkiTextarea.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { PakkiSearchMarker } from '../../settings/shell/PakkiSearchMarker.js';
import { usePakkiForm } from '../shared/usePakkiForm.js';
import { PakkiBotProtectionSection } from './PakkiBotProtectionSection.js';
import {
	AdminBetaBadge,
	AdminFormFooter,
	normalizeNullableNumber,
	renderAdminLoadFallback,
	useAdminMeta,
	useRefreshInstanceMeta,
} from './admin-config-helpers.js';
import styles from './pakki-admin-config.module.scss';
import type * as Misskey from 'misskey-js';

type SensitiveMediaDetectionMode = Misskey.entities.AdminMetaResponse['sensitiveMediaDetection'];
type SensitivityName = Misskey.entities.AdminMetaResponse['sensitiveMediaDetectionSensitivity'];

const SENSITIVITY_TO_NUMBER: Record<SensitivityName, number> = {
	veryLow: 0,
	low: 1,
	medium: 2,
	high: 3,
	veryHigh: 4,
};

const NUMBER_TO_SENSITIVITY: readonly SensitivityName[] = [
	'veryLow',
	'low',
	'medium',
	'high',
	'veryHigh',
];

function SecurityForms({ meta }: { meta: Misskey.entities.AdminMetaResponse }) {
	const refreshInstanceMeta = useRefreshInstanceMeta();

	const saveMeta = useCallback(async (payload: Misskey.entities.AdminUpdateMetaRequest) => {
		await pakkiApiWithDialog('admin/update-meta', payload as Record<string, unknown>);
		await refreshInstanceMeta();
	}, [refreshInstanceMeta]);

	const sensitiveMediaDetectionForm = usePakkiForm<{
		sensitiveMediaDetection: SensitiveMediaDetectionMode;
		sensitiveMediaDetectionSensitivity: number;
		setSensitiveFlagAutomatically: boolean;
		enableSensitiveMediaDetectionForVideos: boolean;
		sensitiveMediaDetectionApiUrl: string | null;
		sensitiveMediaDetectionApiKey: string | null;
		sensitiveMediaDetectionTimeout: number | null;
		sensitiveMediaDetectionMaxImagesPerRequest: number | null;
	}>({
		sensitiveMediaDetection: meta.sensitiveMediaDetection,
		sensitiveMediaDetectionSensitivity: SENSITIVITY_TO_NUMBER[meta.sensitiveMediaDetectionSensitivity] ?? 0,
		setSensitiveFlagAutomatically: meta.setSensitiveFlagAutomatically,
		enableSensitiveMediaDetectionForVideos: meta.enableSensitiveMediaDetectionForVideos,
		sensitiveMediaDetectionApiUrl: meta.sensitiveMediaDetectionApiUrl,
		sensitiveMediaDetectionApiKey: meta.sensitiveMediaDetectionApiKey,
		sensitiveMediaDetectionTimeout: meta.sensitiveMediaDetectionTimeout,
		sensitiveMediaDetectionMaxImagesPerRequest: meta.sensitiveMediaDetectionMaxImagesPerRequest,
	}, useCallback(async (state) => {
		await saveMeta({
			sensitiveMediaDetection: state.sensitiveMediaDetection,
			sensitiveMediaDetectionSensitivity: NUMBER_TO_SENSITIVITY[state.sensitiveMediaDetectionSensitivity] ?? 'veryLow',
			setSensitiveFlagAutomatically: state.setSensitiveFlagAutomatically,
			enableSensitiveMediaDetectionForVideos: state.enableSensitiveMediaDetectionForVideos,
			sensitiveMediaDetectionApiUrl: state.sensitiveMediaDetectionApiUrl,
			sensitiveMediaDetectionApiKey: state.sensitiveMediaDetectionApiKey,
			sensitiveMediaDetectionTimeout: state.sensitiveMediaDetectionTimeout ?? 1,
			sensitiveMediaDetectionMaxImagesPerRequest: state.sensitiveMediaDetectionMaxImagesPerRequest ?? 1,
		});
	}, [saveMeta]));

	const emailValidationForm = usePakkiForm({
		enableActiveEmailValidation: meta.enableActiveEmailValidation,
		enableVerifymailApi: meta.enableVerifymailApi,
		verifymailAuthKey: meta.verifymailAuthKey,
		enableTruemailApi: meta.enableTruemailApi,
		truemailInstance: meta.truemailInstance,
		truemailAuthKey: meta.truemailAuthKey,
	}, useCallback(async (state) => {
		await saveMeta({
			enableActiveEmailValidation: state.enableActiveEmailValidation,
			enableVerifymailApi: state.enableVerifymailApi,
			verifymailAuthKey: state.verifymailAuthKey,
			enableTruemailApi: state.enableTruemailApi,
			truemailInstance: state.truemailInstance,
			truemailAuthKey: state.truemailAuthKey,
		});
	}, [saveMeta]));

	const bannedEmailDomainsForm = usePakkiForm({
		bannedEmailDomains: meta.bannedEmailDomains?.join('\n') || '',
	}, useCallback(async (state) => {
		await saveMeta({
			bannedEmailDomains: state.bannedEmailDomains.split('\n'),
		});
	}, [saveMeta]));

	const ipLoggingForm = usePakkiForm({
		enableIpLogging: meta.enableIpLogging,
	}, useCallback(async (state) => {
		await saveMeta({
			enableIpLogging: state.enableIpLogging,
		});
	}, [saveMeta]));

	const smdSuffix = sensitiveMediaDetectionForm.saved.sensitiveMediaDetection === 'all'
		? pakkiI18n.ts.all
		: sensitiveMediaDetectionForm.saved.sensitiveMediaDetection === 'local'
			? pakkiI18n.ts.localOnly
			: sensitiveMediaDetectionForm.saved.sensitiveMediaDetection === 'remote'
				? pakkiI18n.ts.remoteOnly
				: pakkiI18n.ts.none;

	return h('div', { className: '_gaps_m' },
		h(PakkiBotProtectionSection),
		h(PakkiSearchMarker, {
			keywords: ['sensitive', 'media', 'detection'],
			children: ({ isParentOfTarget }) => h(PakkiFolder, {
				defaultOpen: isParentOfTarget,
				icon: h('i', { className: 'ti ti-eye-off', 'aria-hidden': true }),
				label: pakkiI18n.ts.sensitiveMediaDetection,
				suffix: smdSuffix,
				footer: sensitiveMediaDetectionForm.hasModified
					? h(AdminFormFooter, { form: sensitiveMediaDetectionForm })
					: undefined,
			},
			h('div', { className: '_gaps_m' },
				h('div', null, pakkiI18n.ts._sensitiveMediaDetection.description),
				h(PakkiInfo, { warn: true }, pakkiI18n.ts._sensitiveMediaDetection.externalServiceInfo),
				h(PakkiRadios<SensitiveMediaDetectionMode>, {
					value: sensitiveMediaDetectionForm.values.sensitiveMediaDetection,
					options: [
						{ value: 'none', label: pakkiI18n.ts.none },
						{ value: 'all', label: pakkiI18n.ts.all },
						{ value: 'local', label: pakkiI18n.ts.localOnly },
						{ value: 'remote', label: pakkiI18n.ts.remoteOnly },
					],
					onChange: (next) => sensitiveMediaDetectionForm.setField('sensitiveMediaDetection', next),
				}),
				h(PakkiSearchMarker, { keywords: ['api', 'url', 'endpoint', 'sensitive'] },
					h(PakkiInput, {
						type: 'url',
						value: sensitiveMediaDetectionForm.values.sensitiveMediaDetectionApiUrl,
						label: pakkiI18n.ts._sensitiveMediaDetection.apiUrl,
						caption: pakkiI18n.ts._sensitiveMediaDetection.apiUrlDescription,
						onChange: (next) => sensitiveMediaDetectionForm.setField('sensitiveMediaDetectionApiUrl', String(next ?? '')),
					}),
				),
				h(PakkiSearchMarker, { keywords: ['api', 'key', 'token', 'sensitive'] },
					h(PakkiInput, {
						type: 'password',
						autocomplete: 'new-password',
						value: sensitiveMediaDetectionForm.values.sensitiveMediaDetectionApiKey,
						prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
						label: pakkiI18n.ts._sensitiveMediaDetection.apiKey,
						caption: pakkiI18n.ts._sensitiveMediaDetection.apiKeyDescription,
						onChange: (next) => sensitiveMediaDetectionForm.setField('sensitiveMediaDetectionApiKey', String(next ?? '')),
					}),
				),
				h(PakkiSearchMarker, { keywords: ['timeout', 'sensitive'] },
					h(PakkiInput, {
						type: 'number',
						min: 1,
						value: sensitiveMediaDetectionForm.values.sensitiveMediaDetectionTimeout,
						label: pakkiI18n.ts._sensitiveMediaDetection.timeout,
						caption: pakkiI18n.ts._sensitiveMediaDetection.timeoutDescription,
						onChange: (next) => sensitiveMediaDetectionForm.setField('sensitiveMediaDetectionTimeout', normalizeNullableNumber(next)),
					}),
				),
				h(PakkiSearchMarker, { keywords: ['max', 'images', 'chunk', 'sensitive'] },
					h(PakkiInput, {
						type: 'number',
						min: 1,
						value: sensitiveMediaDetectionForm.values.sensitiveMediaDetectionMaxImagesPerRequest,
						label: pakkiI18n.ts._sensitiveMediaDetection.maxImagesPerRequest,
						caption: pakkiI18n.ts._sensitiveMediaDetection.maxImagesPerRequestDescription,
						onChange: (next) => sensitiveMediaDetectionForm.setField('sensitiveMediaDetectionMaxImagesPerRequest', normalizeNullableNumber(next)),
					}),
				),
				h(PakkiSearchMarker, { keywords: ['sensitivity'] },
					h(PakkiRange, {
						value: sensitiveMediaDetectionForm.values.sensitiveMediaDetectionSensitivity,
						min: 0,
						max: 4,
						step: 1,
						textConverter: (v) => `${v + 1}`,
						label: pakkiI18n.ts._sensitiveMediaDetection.sensitivity,
						caption: pakkiI18n.ts._sensitiveMediaDetection.sensitivityDescription,
						onChange: (next) => sensitiveMediaDetectionForm.setField('sensitiveMediaDetectionSensitivity', next),
					}),
				),
				h(PakkiSearchMarker, { keywords: ['video', 'analyze'] },
					h(PakkiSwitch, {
						checked: sensitiveMediaDetectionForm.values.enableSensitiveMediaDetectionForVideos,
						label: h('span', null, pakkiI18n.ts._sensitiveMediaDetection.analyzeVideos, h(AdminBetaBadge)),
						caption: pakkiI18n.ts._sensitiveMediaDetection.analyzeVideosDescription,
						onChange: (next) => sensitiveMediaDetectionForm.setField('enableSensitiveMediaDetectionForVideos', next),
					}),
				),
				h(PakkiSearchMarker, { keywords: ['flag', 'automatically'] },
					h(PakkiSwitch, {
						checked: sensitiveMediaDetectionForm.values.setSensitiveFlagAutomatically,
						label: `${pakkiI18n.ts._sensitiveMediaDetection.setSensitiveFlagAutomatically} (${pakkiI18n.ts.notRecommended})`,
						caption: pakkiI18n.ts._sensitiveMediaDetection.setSensitiveFlagAutomaticallyDescription,
						onChange: (next) => sensitiveMediaDetectionForm.setField('setSensitiveFlagAutomatically', next),
					}),
				),
			),
			),
		}),
		h(PakkiSearchMarker, {
			keywords: ['email', 'validation'],
			children: ({ isParentOfTarget }) => h(PakkiFolder, {
				defaultOpen: isParentOfTarget,
				label: pakkiI18n.ts._pakki.adminEmailValidation,
				suffix: emailValidationForm.saved.enableActiveEmailValidation ? pakkiI18n.ts.enabled : pakkiI18n.ts.disabled,
				footer: emailValidationForm.hasModified
					? h(AdminFormFooter, { form: emailValidationForm })
					: undefined,
			},
			h('div', { className: '_gaps_m' },
				h('div', null, pakkiI18n.ts.activeEmailValidationDescription),
				h(PakkiSearchMarker, null,
					h(PakkiSwitch, {
						checked: emailValidationForm.values.enableActiveEmailValidation,
						label: pakkiI18n.ts.enable,
						onChange: (next) => emailValidationForm.setField('enableActiveEmailValidation', next),
					}),
				),
				h(PakkiSearchMarker, null,
					h(PakkiSwitch, {
						checked: emailValidationForm.values.enableVerifymailApi,
						label: pakkiI18n.ts._pakki.adminUseVerify,
						onChange: (next) => emailValidationForm.setField('enableVerifymailApi', next),
					}),
				),
				h(PakkiSearchMarker, null,
					h(PakkiInput, {
						value: emailValidationForm.values.verifymailAuthKey,
						prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
						label: `Verifymail.io API ${pakkiI18n.ts._pakki.adminAuthKey}`,
						onChange: (next) => emailValidationForm.setField('verifymailAuthKey', String(next ?? '')),
					}),
				),
				h(PakkiSearchMarker, null,
					h(PakkiSwitch, {
						checked: emailValidationForm.values.enableTruemailApi,
						label: pakkiI18n.ts._pakki.adminUseTrueMail,
						onChange: (next) => emailValidationForm.setField('enableTruemailApi', next),
					}),
				),
				h(PakkiSearchMarker, null,
					h(PakkiInput, {
						value: emailValidationForm.values.truemailInstance,
						prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
						label: pakkiI18n.ts._pakki.adminTrueMailInstance,
						onChange: (next) => emailValidationForm.setField('truemailInstance', String(next ?? '')),
					}),
				),
				h(PakkiSearchMarker, null,
					h(PakkiInput, {
						value: emailValidationForm.values.truemailAuthKey,
						prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
						label: `TrueMail API ${pakkiI18n.ts._pakki.adminAuthKey}`,
						onChange: (next) => emailValidationForm.setField('truemailAuthKey', String(next ?? '')),
					}),
				),
			),
			),
		}),
		h(PakkiSearchMarker, {
			keywords: ['banned', 'email', 'domains', 'blacklist'],
			children: ({ isParentOfTarget }) => h(PakkiFolder, {
				defaultOpen: isParentOfTarget,
				label: pakkiI18n.ts._pakki.adminBannedDomains,
				footer: bannedEmailDomainsForm.hasModified
					? h(AdminFormFooter, { form: bannedEmailDomainsForm })
					: undefined,
			},
			h('div', { className: '_gaps_m' },
				h(PakkiSearchMarker, null,
					h(PakkiTextarea, {
						value: bannedEmailDomainsForm.values.bannedEmailDomains,
						label: pakkiI18n.ts._pakki.adminBannedList,
						onChange: (next) => bannedEmailDomainsForm.setField('bannedEmailDomains', String(next ?? '')),
					}),
				),
			),
			),
		}),
		h(PakkiSearchMarker, {
			keywords: ['log', 'ipAddress'],
			children: ({ isParentOfTarget }) => h(PakkiFolder, {
				defaultOpen: isParentOfTarget,
				label: pakkiI18n.ts._pakki.adminLogIp,
				suffix: ipLoggingForm.saved.enableIpLogging ? pakkiI18n.ts.enabled : pakkiI18n.ts.disabled,
				footer: ipLoggingForm.hasModified
					? h(AdminFormFooter, { form: ipLoggingForm })
					: undefined,
			},
			h('div', { className: '_gaps_m' },
				h(PakkiSearchMarker, null,
					h(PakkiSwitch, {
						checked: ipLoggingForm.values.enableIpLogging,
						label: pakkiI18n.ts.enable,
						onChange: (next) => ipLoggingForm.setField('enableIpLogging', next),
					}),
				),
			),
			),
		}),
	);
}

export function PakkiAdminSecurityPage() {
	const { meta, loading, error, reload } = useAdminMeta();

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.security,
		icon: 'ti ti-lock',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const fallback = renderAdminLoadFallback({ loading, error, onRetry: reload });

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: [],
		actions: [],
	},
	h('div', {
		className: `_spacer ${styles.pageSpacer}`,
		'data-pakki-admin-page': 'security',
	},
	h(PakkiSearchMarker, {
		path: '/admin/security',
		label: pakkiI18n.ts.security,
		keywords: ['security'],
		icon: 'ti ti-lock',
		inlining: ['botProtection'],
	},
	fallback ?? (meta && h(SecurityForms, { meta })),
	),
	),
	);
}
