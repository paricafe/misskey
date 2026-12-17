/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createDefaultEventTabConfig } from '@@/js/events/event-tab.js';
import type { EventTabIcon } from '@@/js/events/event-tab.js';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { PakkiMfm } from '../../../mfm/PakkiMfm.js';
import { pakkiApiWithDialog, pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiFormSplit } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiRadios } from '../../../ui/PakkiRadios.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../../ui/PakkiTextarea.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';
import { PakkiSearchMarker } from '../../settings/shell/PakkiSearchMarker.js';
import { genAdminLocalId } from '../shared/admin-format.js';
import { usePakkiForm } from '../shared/usePakkiForm.js';
import { showPakkiServerSetupWizardDialog } from './PakkiServerSetupWizardDialog.js';
import {
	AdminFormFooter,
	AdminModifiedBadge,
	extractAdminApiErrorMessage,
	normalizeNullableNumber,
	renderAdminLoadFallback,
	useRefreshInstanceMeta,
} from './admin-config-helpers.js';
import styles from './pakki-admin-config.module.scss';
import type * as Misskey from 'misskey-js';

type DeliverSuspendedSoftwareDraft = {
	_key: string;
	software: string;
	versionRange: string;
};

type SettingsFormsProps = {
	meta: Misskey.entities.AdminMetaResponse;
	proxyDescription: string;
	providesTarball: boolean;
};

function SettingsForms({ meta, proxyDescription, providesTarball }: SettingsFormsProps) {
	const refreshInstanceMeta = useRefreshInstanceMeta();

	const saveMeta = useCallback(async (payload: Misskey.entities.AdminUpdateMetaRequest) => {
		await pakkiApiWithDialog('admin/update-meta', payload as Record<string, unknown>);
		await refreshInstanceMeta();
	}, [refreshInstanceMeta]);

	const infoForm = usePakkiForm({
		name: meta.name ?? '',
		shortName: meta.shortName ?? '',
		description: meta.description ?? '',
		maintainerName: meta.maintainerName ?? '',
		maintainerEmail: meta.maintainerEmail ?? '',
		tosUrl: meta.tosUrl ?? '',
		privacyPolicyUrl: meta.privacyPolicyUrl ?? '',
		inquiryUrl: meta.inquiryUrl ?? '',
		repositoryUrl: meta.repositoryUrl ?? '',
		impressumUrl: meta.impressumUrl ?? '',
	}, useCallback(async (state) => {
		await saveMeta({
			name: state.name,
			shortName: state.shortName === '' ? null : state.shortName,
			description: state.description,
			maintainerName: state.maintainerName,
			maintainerEmail: state.maintainerEmail,
			tosUrl: state.tosUrl,
			privacyPolicyUrl: state.privacyPolicyUrl,
			inquiryUrl: state.inquiryUrl,
			repositoryUrl: state.repositoryUrl,
			impressumUrl: state.impressumUrl,
		});
	}, [saveMeta]));

	const pinnedUsersForm = usePakkiForm({
		pinnedUsers: (meta.pinnedUsers ?? []).join('\n'),
	}, useCallback(async (state) => {
		await saveMeta({
			pinnedUsers: state.pinnedUsers.split('\n'),
		});
	}, [saveMeta]));

	const serviceWorkerForm = usePakkiForm({
		enableServiceWorker: meta.enableServiceWorker,
		swPublicKey: meta.swPublickey ?? '',
		swPrivateKey: meta.swPrivateKey ?? '',
	}, useCallback(async (state) => {
		await saveMeta({
			enableServiceWorker: state.enableServiceWorker,
			swPublicKey: state.swPublicKey,
			swPrivateKey: state.swPrivateKey,
		});
	}, [saveMeta]));

	const adForm = usePakkiForm<{ notesPerOneAd: number | null }>({
		notesPerOneAd: meta.notesPerOneAd,
	}, useCallback(async (state) => {
		await saveMeta({
			notesPerOneAd: state.notesPerOneAd ?? 0,
		});
	}, [saveMeta]));

	const urlPreviewForm = usePakkiForm<{
		urlPreviewEnabled: boolean;
		urlPreviewAllowRedirect: boolean;
		urlPreviewTimeout: number | null;
		urlPreviewMaximumContentLength: number | null;
		urlPreviewRequireContentLength: boolean;
		urlPreviewUserAgent: string;
		urlPreviewSummaryProxyUrl: string;
		urlPreviewSensitiveList: string;
	}>({
		urlPreviewEnabled: meta.urlPreviewEnabled,
		urlPreviewAllowRedirect: meta.urlPreviewAllowRedirect,
		urlPreviewTimeout: meta.urlPreviewTimeout,
		urlPreviewMaximumContentLength: meta.urlPreviewMaximumContentLength,
		urlPreviewRequireContentLength: meta.urlPreviewRequireContentLength,
		urlPreviewUserAgent: meta.urlPreviewUserAgent ?? '',
		urlPreviewSummaryProxyUrl: meta.urlPreviewSummaryProxyUrl ?? '',
		urlPreviewSensitiveList: (meta.urlPreviewSensitiveList ?? []).join('\n'),
	}, useCallback(async (state) => {
		await saveMeta({
			urlPreviewEnabled: state.urlPreviewEnabled,
			urlPreviewAllowRedirect: state.urlPreviewAllowRedirect,
			urlPreviewTimeout: state.urlPreviewTimeout ?? 0,
			urlPreviewMaximumContentLength: state.urlPreviewMaximumContentLength ?? 0,
			urlPreviewRequireContentLength: state.urlPreviewRequireContentLength,
			urlPreviewUserAgent: state.urlPreviewUserAgent,
			urlPreviewSummaryProxyUrl: state.urlPreviewSummaryProxyUrl,
			urlPreviewSensitiveList: state.urlPreviewSensitiveList.split('\n'),
		});
	}, [saveMeta]));

	const federationForm = usePakkiForm<{
		federation: Misskey.entities.AdminMetaResponse['federation'];
		federationHosts: string;
		deliverSuspendedSoftware: DeliverSuspendedSoftwareDraft[];
		signToActivityPubGet: boolean;
		proxyRemoteFiles: boolean;
		allowExternalApRedirect: boolean;
		cacheRemoteFiles: boolean;
		cacheRemoteSensitiveFiles: boolean;
	}>({
		federation: meta.federation,
		federationHosts: (meta.federationHosts ?? []).join('\n'),
		deliverSuspendedSoftware: (meta.deliverSuspendedSoftware ?? []).map((item) => ({
			_key: genAdminLocalId(),
			software: item.software,
			versionRange: item.versionRange,
		})),
		signToActivityPubGet: meta.signToActivityPubGet,
		proxyRemoteFiles: meta.proxyRemoteFiles,
		allowExternalApRedirect: meta.allowExternalApRedirect,
		cacheRemoteFiles: meta.cacheRemoteFiles,
		cacheRemoteSensitiveFiles: meta.cacheRemoteSensitiveFiles,
	}, useCallback(async (state) => {
		await saveMeta({
			federation: state.federation,
			federationHosts: state.federationHosts.split('\n'),
			deliverSuspendedSoftware: state.deliverSuspendedSoftware.map(({ software, versionRange }) => ({
				software,
				versionRange,
			})),
			signToActivityPubGet: state.signToActivityPubGet,
			proxyRemoteFiles: state.proxyRemoteFiles,
			allowExternalApRedirect: state.allowExternalApRedirect,
			cacheRemoteFiles: state.cacheRemoteFiles,
			cacheRemoteSensitiveFiles: state.cacheRemoteSensitiveFiles,
		});
	}, [saveMeta]));

	const proxyAccountForm = usePakkiForm({
		description: proxyDescription,
	}, useCallback(async (state) => {
		await pakkiApiWithDialog('admin/update-proxy-account', {
			description: state.description,
		});
		await refreshInstanceMeta();
	}, [refreshInstanceMeta]));

	const initialEventTab = meta.activeEventTab ?? createDefaultEventTabConfig();
	const eventTabForm = usePakkiForm({
		enabled: initialEventTab.enabled,
		id: initialEventTab.id,
		icon: initialEventTab.icon as EventTabIcon,
		title: initialEventTab.title,
		localOnly: initialEventTab.localOnly,
	}, useCallback(async (state) => {
		const trimmedId = state.id.trim();
		const trimmedTitle = state.title.trim() || trimmedId || 'Pari Cafe';
		await saveMeta({
			activeEventTab: trimmedId ? {
				id: trimmedId,
				enabled: state.enabled,
				icon: state.icon,
				title: trimmedTitle,
				localOnly: state.localOnly,
			} : null,
		});
	}, [saveMeta]));

	const openSetupWizard = useCallback(async () => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			title: pakkiI18n.ts._serverSettings.restartServerSetupWizardConfirm_title,
			text: pakkiI18n.ts._serverSettings.restartServerSetupWizardConfirm_text,
		});
		if (canceled) return;
		await showPakkiServerSetupWizardDialog();
	}, []);

	const federationSuffix = federationForm.saved.federation === 'all'
		? pakkiI18n.ts.all
		: federationForm.saved.federation === 'specified'
			? pakkiI18n.ts.specifyHost
			: pakkiI18n.ts.none;

	const notesPerOneAdVal = adForm.values.notesPerOneAd ?? 0;

	return h('div', { className: '_gaps_m' },
		h(PakkiSearchMarker, { keywords: ['information', 'meta'] },
			h(PakkiFolder, {
				defaultOpen: true,
				icon: h('i', { className: 'ti ti-info-circle', 'aria-hidden': true }),
				label: pakkiI18n.ts.info,
				footer: infoForm.hasModified ? h(AdminFormFooter, { form: infoForm }) : undefined,
			},
			h('div', { className: '_gaps' },
				h(PakkiSearchMarker, { keywords: ['name'] },
					h(PakkiInput, {
						value: infoForm.values.name,
						label: h('span', null, pakkiI18n.ts.instanceName, h(AdminModifiedBadge, { modified: infoForm.modifiedStates.name })),
						onChange: (next) => infoForm.setField('name', String(next ?? '')),
					}),
				),
				h(PakkiSearchMarker, { keywords: ['shortName'] },
					h(PakkiInput, {
						value: infoForm.values.shortName,
						label: h('span', null, `${pakkiI18n.ts._serverSettings.shortName} (${pakkiI18n.ts.optional})`, h(AdminModifiedBadge, { modified: infoForm.modifiedStates.shortName })),
						caption: pakkiI18n.ts._serverSettings.shortNameDescription,
						onChange: (next) => infoForm.setField('shortName', String(next ?? '')),
					}),
				),
				h(PakkiSearchMarker, { keywords: ['description'] },
					h(PakkiTextarea, {
						value: infoForm.values.description,
						label: h('span', null, pakkiI18n.ts.instanceDescription, h(AdminModifiedBadge, { modified: infoForm.modifiedStates.description })),
						onChange: (next) => infoForm.setField('description', String(next ?? '')),
					}),
				),
				h(PakkiFormSplit, { minWidth: 300, className: styles.splitMobileSafeWide },
					h(PakkiSearchMarker, { keywords: ['maintainer', 'name'] },
						h(PakkiInput, {
							value: infoForm.values.maintainerName,
							label: h('span', null, pakkiI18n.ts.maintainerName, h(AdminModifiedBadge, { modified: infoForm.modifiedStates.maintainerName })),
							onChange: (next) => infoForm.setField('maintainerName', String(next ?? '')),
						}),
					),
					h(PakkiSearchMarker, { keywords: ['maintainer', 'email', 'contact'] },
						h(PakkiInput, {
							type: 'email',
							value: infoForm.values.maintainerEmail,
							prefix: h('i', { className: 'ti ti-mail', 'aria-hidden': true }),
							label: h('span', null, pakkiI18n.ts.maintainerEmail, h(AdminModifiedBadge, { modified: infoForm.modifiedStates.maintainerEmail })),
							onChange: (next) => infoForm.setField('maintainerEmail', String(next ?? '')),
						}),
					),
				),
				h(PakkiSearchMarker, { keywords: ['tos', 'termsOfService'] },
					h(PakkiInput, {
						type: 'url',
						value: infoForm.values.tosUrl,
						prefix: h('i', { className: 'ti ti-link', 'aria-hidden': true }),
						label: h('span', null, pakkiI18n.ts.tosUrl, h(AdminModifiedBadge, { modified: infoForm.modifiedStates.tosUrl })),
						onChange: (next) => infoForm.setField('tosUrl', String(next ?? '')),
					}),
				),
				h(PakkiSearchMarker, { keywords: ['privacyPolicy'] },
					h(PakkiInput, {
						type: 'url',
						value: infoForm.values.privacyPolicyUrl,
						prefix: h('i', { className: 'ti ti-link', 'aria-hidden': true }),
						label: h('span', null, pakkiI18n.ts.privacyPolicyUrl, h(AdminModifiedBadge, { modified: infoForm.modifiedStates.privacyPolicyUrl })),
						onChange: (next) => infoForm.setField('privacyPolicyUrl', String(next ?? '')),
					}),
				),
				h(PakkiSearchMarker, { keywords: ['inquiry', 'contact'] },
					h(PakkiInput, {
						type: 'url',
						value: infoForm.values.inquiryUrl,
						prefix: h('i', { className: 'ti ti-link', 'aria-hidden': true }),
						label: h('span', null, pakkiI18n.ts._serverSettings.inquiryUrl, h(AdminModifiedBadge, { modified: infoForm.modifiedStates.inquiryUrl })),
						caption: pakkiI18n.ts._serverSettings.inquiryUrlDescription,
						onChange: (next) => infoForm.setField('inquiryUrl', String(next ?? '')),
					}),
				),
				h(PakkiSearchMarker, { keywords: ['repository', 'url'] },
					h(PakkiInput, {
						type: 'url',
						value: infoForm.values.repositoryUrl,
						prefix: h('i', { className: 'ti ti-link', 'aria-hidden': true }),
						label: h('span', null, pakkiI18n.ts.repositoryUrl, h(AdminModifiedBadge, { modified: infoForm.modifiedStates.repositoryUrl })),
						caption: pakkiI18n.ts.repositoryUrlDescription,
						onChange: (next) => infoForm.setField('repositoryUrl', String(next ?? '')),
					}),
				),
				!providesTarball && !infoForm.values.repositoryUrl && h(PakkiInfo, { warn: true },
					pakkiI18n.ts.repositoryUrlOrTarballRequired,
				),
				h(PakkiSearchMarker, { keywords: ['impressum', 'legalNotice'] },
					h(PakkiInput, {
						type: 'url',
						value: infoForm.values.impressumUrl,
						prefix: h('i', { className: 'ti ti-link', 'aria-hidden': true }),
						label: h('span', null, pakkiI18n.ts.impressumUrl, h(AdminModifiedBadge, { modified: infoForm.modifiedStates.impressumUrl })),
						caption: pakkiI18n.ts.impressumDescription,
						onChange: (next) => infoForm.setField('impressumUrl', String(next ?? '')),
					}),
				),
			),
			),
		),
		h(PakkiSearchMarker, {
			keywords: ['pinned', 'users'],
			children: ({ isParentOfTarget }) => h(PakkiFolder, {
				defaultOpen: isParentOfTarget,
				icon: h('i', { className: 'ti ti-user-star', 'aria-hidden': true }),
				label: pakkiI18n.ts.pinnedUsers,
				footer: pinnedUsersForm.hasModified ? h(AdminFormFooter, { form: pinnedUsersForm }) : undefined,
			},
			h(PakkiTextarea, {
				value: pinnedUsersForm.values.pinnedUsers,
				label: h('span', null, pakkiI18n.ts.pinnedUsers, h(AdminModifiedBadge, { modified: pinnedUsersForm.modifiedStates.pinnedUsers })),
				caption: pakkiI18n.ts.pinnedUsersDescription,
				onChange: (next) => pinnedUsersForm.setField('pinnedUsers', String(next ?? '')),
			}),
			),
		}),
		h(PakkiSearchMarker, {
			keywords: ['serviceWorker'],
			children: ({ isParentOfTarget }) => h(PakkiFolder, {
				defaultOpen: isParentOfTarget,
				icon: h('i', { className: 'ti ti-world-cog', 'aria-hidden': true }),
				label: 'ServiceWorker',
				footer: serviceWorkerForm.hasModified ? h(AdminFormFooter, { form: serviceWorkerForm }) : undefined,
			},
			h('div', { className: '_gaps' },
				h(PakkiSearchMarker, null,
					h(PakkiSwitch, {
						checked: serviceWorkerForm.values.enableServiceWorker,
						label: h('span', null, pakkiI18n.ts.enableServiceworker, h(AdminModifiedBadge, { modified: serviceWorkerForm.modifiedStates.enableServiceWorker })),
						caption: pakkiI18n.ts.serviceworkerInfo,
						onChange: (next) => serviceWorkerForm.setField('enableServiceWorker', next),
					}),
				),
				serviceWorkerForm.values.enableServiceWorker && [
					h(PakkiSearchMarker, { key: 'swPub' },
						h(PakkiInput, {
							value: serviceWorkerForm.values.swPublicKey,
							prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
							label: h('span', null, pakkiI18n.ts._pakki.adminPublicKey, h(AdminModifiedBadge, { modified: serviceWorkerForm.modifiedStates.swPublicKey })),
							onChange: (next) => serviceWorkerForm.setField('swPublicKey', String(next ?? '')),
						}),
					),
					h(PakkiSearchMarker, { key: 'swPriv' },
						h(PakkiInput, {
							value: serviceWorkerForm.values.swPrivateKey,
							prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
							label: h('span', null, pakkiI18n.ts._pakki.adminPrivateKey, h(AdminModifiedBadge, { modified: serviceWorkerForm.modifiedStates.swPrivateKey })),
							onChange: (next) => serviceWorkerForm.setField('swPrivateKey', String(next ?? '')),
						}),
					),
				],
			),
			),
		}),
		h(PakkiSearchMarker, {
			keywords: ['ads'],
			children: ({ isParentOfTarget }) => h(PakkiFolder, {
				defaultOpen: isParentOfTarget,
				icon: h('i', { className: 'ti ti-ad', 'aria-hidden': true }),
				label: pakkiI18n.ts._ad.adsSettings,
				footer: adForm.hasModified ? h(AdminFormFooter, { form: adForm }) : undefined,
			},
			h('div', { className: '_gaps' },
				h('div', { className: '_gaps_s' },
					h(PakkiSearchMarker, null,
						h(PakkiInput, {
							type: 'number',
							min: 0,
							value: adForm.values.notesPerOneAd,
							label: h('span', null, pakkiI18n.ts._ad.notesPerOneAd, h(AdminModifiedBadge, { modified: adForm.modifiedStates.notesPerOneAd })),
							caption: pakkiI18n.ts._ad.setZeroToDisable,
							onChange: (next) => adForm.setField('notesPerOneAd', normalizeNullableNumber(next)),
						}),
					),
					notesPerOneAdVal > 0 && notesPerOneAdVal < 20 && h(PakkiInfo, { warn: true },
						pakkiI18n.ts._ad.adsTooClose,
					),
				),
			),
			),
		}),
		h(PakkiSearchMarker, {
			keywords: ['url', 'preview'],
			children: ({ isParentOfTarget }) => h(PakkiFolder, {
				defaultOpen: isParentOfTarget,
				icon: h('i', { className: 'ti ti-world-search', 'aria-hidden': true }),
				label: pakkiI18n.ts._urlPreviewSetting.title,
				footer: urlPreviewForm.hasModified ? h(AdminFormFooter, { form: urlPreviewForm }) : undefined,
			},
			h('div', { className: '_gaps' },
				h(PakkiSearchMarker, null,
					h(PakkiSwitch, {
						checked: urlPreviewForm.values.urlPreviewEnabled,
						label: h('span', null, pakkiI18n.ts._urlPreviewSetting.enable, h(AdminModifiedBadge, { modified: urlPreviewForm.modifiedStates.urlPreviewEnabled })),
						onChange: (next) => urlPreviewForm.setField('urlPreviewEnabled', next),
					}),
				),
				urlPreviewForm.values.urlPreviewEnabled && [
					h(PakkiSearchMarker, { key: 'allowRedirect', keywords: ['allow', 'redirect'] },
						h(PakkiSwitch, {
							checked: urlPreviewForm.values.urlPreviewAllowRedirect,
							label: h('span', null, pakkiI18n.ts._urlPreviewSetting.allowRedirect, h(AdminModifiedBadge, { modified: urlPreviewForm.modifiedStates.urlPreviewAllowRedirect })),
							caption: pakkiI18n.ts._urlPreviewSetting.allowRedirectDescription,
							onChange: (next) => urlPreviewForm.setField('urlPreviewAllowRedirect', next),
						}),
					),
					h(PakkiSearchMarker, { key: 'reqLen', keywords: ['contentLength'] },
						h(PakkiSwitch, {
							checked: urlPreviewForm.values.urlPreviewRequireContentLength,
							label: h('span', null, pakkiI18n.ts._urlPreviewSetting.requireContentLength, h(AdminModifiedBadge, { modified: urlPreviewForm.modifiedStates.urlPreviewRequireContentLength })),
							caption: pakkiI18n.ts._urlPreviewSetting.requireContentLengthDescription,
							onChange: (next) => urlPreviewForm.setField('urlPreviewRequireContentLength', next),
						}),
					),
					h(PakkiSearchMarker, { key: 'maxLen', keywords: ['contentLength'] },
						h(PakkiInput, {
							type: 'number',
							value: urlPreviewForm.values.urlPreviewMaximumContentLength,
							label: h('span', null, pakkiI18n.ts._urlPreviewSetting.maximumContentLength, h(AdminModifiedBadge, { modified: urlPreviewForm.modifiedStates.urlPreviewMaximumContentLength })),
							caption: pakkiI18n.ts._urlPreviewSetting.maximumContentLengthDescription,
							onChange: (next) => urlPreviewForm.setField('urlPreviewMaximumContentLength', normalizeNullableNumber(next)),
						}),
					),
					h(PakkiSearchMarker, { key: 'timeout', keywords: ['timeout'] },
						h(PakkiInput, {
							type: 'number',
							value: urlPreviewForm.values.urlPreviewTimeout,
							label: h('span', null, pakkiI18n.ts._urlPreviewSetting.timeout, h(AdminModifiedBadge, { modified: urlPreviewForm.modifiedStates.urlPreviewTimeout })),
							caption: pakkiI18n.ts._urlPreviewSetting.timeoutDescription,
							onChange: (next) => urlPreviewForm.setField('urlPreviewTimeout', normalizeNullableNumber(next)),
						}),
					),
					h(PakkiSearchMarker, { key: 'ua', keywords: ['userAgent'] },
						h(PakkiInput, {
							type: 'text',
							value: urlPreviewForm.values.urlPreviewUserAgent,
							label: h('span', null, pakkiI18n.ts._urlPreviewSetting.userAgent, h(AdminModifiedBadge, { modified: urlPreviewForm.modifiedStates.urlPreviewUserAgent })),
							caption: pakkiI18n.ts._urlPreviewSetting.userAgentDescription,
							onChange: (next) => urlPreviewForm.setField('urlPreviewUserAgent', String(next ?? '')),
						}),
					),
					h('div', { key: 'proxyWrap' },
						h(PakkiSearchMarker, { keywords: ['proxy'] },
							h(PakkiInput, {
								type: 'text',
								value: urlPreviewForm.values.urlPreviewSummaryProxyUrl,
								label: h('span', null, pakkiI18n.ts._urlPreviewSetting.summaryProxy, h(AdminModifiedBadge, { modified: urlPreviewForm.modifiedStates.urlPreviewSummaryProxyUrl })),
								caption: `[${pakkiI18n.ts.notUsePleaseLeaveBlank}] ${pakkiI18n.ts._urlPreviewSetting.summaryProxyDescription}`,
								onChange: (next) => urlPreviewForm.setField('urlPreviewSummaryProxyUrl', String(next ?? '')),
							}),
						),
						h('div', { className: styles.subCaption },
							pakkiI18n.ts._urlPreviewSetting.summaryProxyDescription2,
							h('ul', { className: styles.subCaptionList },
								h('li', null, `${pakkiI18n.ts._urlPreviewSetting.timeout} / key:timeout`),
								h('li', null, `${pakkiI18n.ts._urlPreviewSetting.maximumContentLength} / key:contentLengthLimit`),
								h('li', null, `${pakkiI18n.ts._urlPreviewSetting.requireContentLength} / key:contentLengthRequired`),
								h('li', null, `${pakkiI18n.ts._urlPreviewSetting.userAgent} / key:userAgent`),
							),
						),
					),
					h(PakkiSearchMarker, { key: 'denyList', keywords: ['deny', 'list'] },
						h(PakkiTextarea, {
							tall: true,
							value: urlPreviewForm.values.urlPreviewSensitiveList,
							label: h('span', null, pakkiI18n.ts.urlPreviewSensitiveList, h(AdminModifiedBadge, { modified: urlPreviewForm.modifiedStates.urlPreviewSensitiveList })),
							caption: pakkiI18n.ts.urlPreviewSensitiveListDescription,
							onChange: (next) => urlPreviewForm.setField('urlPreviewSensitiveList', String(next ?? '')),
						}),
					),
				],
			),
			),
		}),
		h(PakkiSearchMarker, {
			keywords: ['federation'],
			children: ({ isParentOfTarget }) => h(PakkiFolder, {
				defaultOpen: isParentOfTarget,
				icon: h('i', { className: 'ti ti-planet', 'aria-hidden': true }),
				label: pakkiI18n.ts.federation,
				suffix: federationSuffix,
				footer: federationForm.hasModified ? h(AdminFormFooter, { form: federationForm }) : undefined,
			},
			h('div', { className: '_gaps' },
				h(PakkiSearchMarker, null,
					h(PakkiRadios<Misskey.entities.AdminMetaResponse['federation']>, {
						value: federationForm.values.federation,
						label: h('span', null, pakkiI18n.ts.behavior, h(AdminModifiedBadge, { modified: federationForm.modifiedStates.federation })),
						options: [
							{ value: 'all', label: pakkiI18n.ts.all },
							{ value: 'specified', label: pakkiI18n.ts.specifyHost },
							{ value: 'none', label: pakkiI18n.ts.none },
						],
						onChange: (next) => federationForm.setField('federation', next),
					}),
				),
				federationForm.values.federation === 'specified' && h(PakkiSearchMarker, { keywords: ['hosts'] },
					h(PakkiTextarea, {
						value: federationForm.values.federationHosts,
						label: h('span', null, pakkiI18n.ts.federationAllowedHosts, h(AdminModifiedBadge, { modified: federationForm.modifiedStates.federationHosts })),
						caption: pakkiI18n.ts.federationAllowedHostsDescription,
						onChange: (next) => federationForm.setField('federationHosts', String(next ?? '')),
					}),
				),
				h(PakkiSearchMarker, { keywords: ['suspended', 'software'] },
					h(PakkiFolder, {
						icon: h('i', { className: 'ti ti-list', 'aria-hidden': true }),
						label: pakkiI18n.ts._serverSettings.deliverSuspendedSoftware,
						footer: h('div', { className: '_buttons' },
							h(PakkiButton, {
								dataTestId: 'add-deliver-suspended-software',
								onClick: () => federationForm.setValues((prev) => ({
									...prev,
									deliverSuspendedSoftware: [
										...prev.deliverSuspendedSoftware,
										{ _key: genAdminLocalId(), software: '', versionRange: '' },
									],
								})),
							}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.add),
						),
					},
					h('div', { className: cx(styles.metadataRoot, '_gaps_s') },
						h(PakkiInfo, null, pakkiI18n.ts._serverSettings.deliverSuspendedSoftwareDescription),
						federationForm.values.deliverSuspendedSoftware.map((element, index) => h('div', {
							key: element._key,
							className: cx('_panel', styles.deliverItem),
						},
						h('button', {
							type: 'button',
							className: cx('_button', styles.deliverRemoveBtn),
							'aria-label': pakkiI18n.ts.remove,
							onClick: () => federationForm.setValues((prev) => ({
								...prev,
								deliverSuspendedSoftware: prev.deliverSuspendedSoftware.filter((_, idx) => idx !== index),
							})),
						}, h('i', { className: 'ti ti-x', 'aria-hidden': true })),
						h('div', { className: styles.deliverForm },
							h(PakkiFormSplit, { minWidth: 200, className: styles.splitMobileSafeNarrow },
								h(PakkiInput, {
									small: true,
									value: element.software,
									placeholder: pakkiI18n.ts.softwareName,
									onChange: (next) => federationForm.setValues((prev) => ({
										...prev,
										deliverSuspendedSoftware: prev.deliverSuspendedSoftware.map((row, idx) => (
											idx === index ? { ...row, software: String(next ?? '') } : row
										)),
									})),
								}),
								h(PakkiInput, {
									small: true,
									value: element.versionRange,
									placeholder: pakkiI18n.ts.version,
									onChange: (next) => federationForm.setValues((prev) => ({
										...prev,
										deliverSuspendedSoftware: prev.deliverSuspendedSoftware.map((row, idx) => (
											idx === index ? { ...row, versionRange: String(next ?? '') } : row
										)),
									})),
								}),
							),
						),
						)),
					),
					),
				),
				h(PakkiSearchMarker, { keywords: ['sign', 'get'] },
					h(PakkiSwitch, {
						checked: federationForm.values.signToActivityPubGet,
						label: h('span', null, pakkiI18n.ts._serverSettings.signToActivityPubGet, h(AdminModifiedBadge, { modified: federationForm.modifiedStates.signToActivityPubGet })),
						caption: pakkiI18n.ts._serverSettings.signToActivityPubGet_description,
						onChange: (next) => federationForm.setField('signToActivityPubGet', next),
					}),
				),
				h(PakkiSearchMarker, { keywords: ['proxy', 'remote', 'files'] },
					h(PakkiSwitch, {
						checked: federationForm.values.proxyRemoteFiles,
						label: h('span', null, pakkiI18n.ts._serverSettings.proxyRemoteFiles, h(AdminModifiedBadge, { modified: federationForm.modifiedStates.proxyRemoteFiles })),
						caption: pakkiI18n.ts._serverSettings.proxyRemoteFiles_description,
						onChange: (next) => federationForm.setField('proxyRemoteFiles', next),
					}),
				),
				h(PakkiSearchMarker, { keywords: ['allow', 'external', 'redirect'] },
					h(PakkiSwitch, {
						checked: federationForm.values.allowExternalApRedirect,
						label: h('span', null, pakkiI18n.ts._serverSettings.allowExternalApRedirect, h(AdminModifiedBadge, { modified: federationForm.modifiedStates.allowExternalApRedirect })),
						caption: h('span', null,
							pakkiI18n.ts._serverSettings.allowExternalApRedirect_description,
							h('br'),
							pakkiI18n.ts.needToRestartServerToApply,
						),
						onChange: (next) => federationForm.setField('allowExternalApRedirect', next),
					}),
				),
				h(PakkiSearchMarker, { keywords: ['cache', 'remote', 'files'] },
					h(PakkiSwitch, {
						checked: federationForm.values.cacheRemoteFiles,
						label: h('span', null, pakkiI18n.ts.cacheRemoteFiles, h(AdminModifiedBadge, { modified: federationForm.modifiedStates.cacheRemoteFiles })),
						caption: h('span', null, pakkiI18n.ts.cacheRemoteFilesDescription, pakkiI18n.ts.youCanCleanRemoteFilesCache),
						onChange: (next) => federationForm.setField('cacheRemoteFiles', next),
					}),
				),
				federationForm.values.cacheRemoteFiles && h(PakkiSearchMarker, { keywords: ['cache', 'remote', 'sensitive', 'files'] },
					h(PakkiSwitch, {
						checked: federationForm.values.cacheRemoteSensitiveFiles,
						label: h('span', null, pakkiI18n.ts.cacheRemoteSensitiveFiles, h(AdminModifiedBadge, { modified: federationForm.modifiedStates.cacheRemoteSensitiveFiles })),
						caption: pakkiI18n.ts.cacheRemoteSensitiveFilesDescription,
						onChange: (next) => federationForm.setField('cacheRemoteSensitiveFiles', next),
					}),
				),
			),
			),
		}),
		h(PakkiSearchMarker, {
			keywords: ['proxy', 'account'],
			children: ({ isParentOfTarget }) => h(PakkiFolder, {
				defaultOpen: isParentOfTarget,
				icon: h('i', { className: 'ti ti-ghost', 'aria-hidden': true }),
				label: pakkiI18n.ts.proxyAccount,
				footer: proxyAccountForm.hasModified ? h(AdminFormFooter, { form: proxyAccountForm }) : undefined,
			},
			h('div', { className: '_gaps' },
				h(PakkiInfo, null, pakkiI18n.ts.proxyAccountDescription),
				h(PakkiSearchMarker, { keywords: ['description'] },
					h(PakkiTextarea, {
						value: proxyAccountForm.values.description,
						maxlength: 500,
						tall: true,
						mfmPreview: true,
						renderPreview: (text) => h(PakkiMfm, { text, isNote: false }),
						label: pakkiI18n.ts._profile.description,
						caption: pakkiI18n.ts._profile.youCanIncludeHashtags,
						onChange: (next) => proxyAccountForm.setField('description', String(next ?? '')),
					}),
				),
			),
			),
		}),
		h(PakkiSearchMarker, {
			keywords: ['event', 'recap', 'campaign', 'timeline'],
			children: ({ isParentOfTarget }) => h(PakkiFolder, {
				defaultOpen: isParentOfTarget,
				icon: h('i', { className: 'ti ti-sparkles', 'aria-hidden': true }),
				label: pakkiI18n.ts._eventTab.sectionTitle,
				suffix: eventTabForm.saved.enabled ? eventTabForm.saved.id : pakkiI18n.ts.none,
				footer: eventTabForm.hasModified ? h(AdminFormFooter, { form: eventTabForm }) : undefined,
			},
			h('div', { className: '_gaps' },
				h(PakkiInfo, null, pakkiI18n.ts._eventTab.sectionDescription),
				h(PakkiSwitch, {
					checked: eventTabForm.values.enabled,
					label: h('span', null, pakkiI18n.ts._eventTab.enabled, h(AdminModifiedBadge, { modified: eventTabForm.modifiedStates.enabled })),
					onChange: (next) => eventTabForm.setField('enabled', next),
				}),
				h(PakkiInput, {
					value: eventTabForm.values.id,
					label: h('span', null, pakkiI18n.ts._eventTab.eventId, h(AdminModifiedBadge, { modified: eventTabForm.modifiedStates.id })),
					caption: pakkiI18n.ts._eventTab.presetRecap2026,
					onChange: (next) => eventTabForm.setField('id', String(next ?? '')),
				}),
				h(PakkiRadios, {
					value: eventTabForm.values.icon,
					options: [
						{ value: 'sparkle', label: pakkiI18n.ts._eventTab.iconSparkle },
						{ value: 'cake', label: pakkiI18n.ts._eventTab.iconCake },
						{ value: 'gift', label: pakkiI18n.ts._eventTab.iconGift },
						{ value: 'confetti', label: pakkiI18n.ts._eventTab.iconConfetti },
					],
					label: h('span', null, pakkiI18n.ts._eventTab.eventIcon, h(AdminModifiedBadge, { modified: eventTabForm.modifiedStates.icon })),
					onChange: (next) => eventTabForm.setField('icon', next as EventTabIcon),
				}),
				h(PakkiInput, {
					value: eventTabForm.values.title,
					label: h('span', null, pakkiI18n.ts._eventTab.eventTitle, h(AdminModifiedBadge, { modified: eventTabForm.modifiedStates.title })),
					onChange: (next) => eventTabForm.setField('title', String(next ?? '')),
				}),
				h(PakkiSwitch, {
					checked: eventTabForm.values.localOnly,
					label: h('span', null, pakkiI18n.ts._eventTab.localOnly, h(AdminModifiedBadge, { modified: eventTabForm.modifiedStates.localOnly })),
					onChange: (next) => eventTabForm.setField('localOnly', next),
				}),
			),
			),
		}),
		h(PakkiButton, {
			primary: true,
			dataTestId: 'open-setup-wizard-btn',
			onClick: () => {
				void openSetupWizard();
			},
		}, pakkiI18n.ts._pakki.adminOpenSetup),
	);
}

export function PakkiAdminSettingsPage() {
	const snapshot = useOptionalPakkiSnapshot();
	const { meta: instanceMeta } = usePakkiInstanceMeta();

	const [adminMeta, setAdminMeta] = useState<Misskey.entities.AdminMetaResponse | null>(null);
	const [proxyDescription, setProxyDescription] = useState('');
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<Error | null>(null);
	const [reloadSeq, setReloadSeq] = useState(0);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.general,
		icon: 'ti ti-settings',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(null);
		void (async () => {
			try {
				const loadedMeta = await pakkiApi<Misskey.entities.AdminMetaResponse>('admin/meta', {});
				let loadedProxyDesc = '';
				if (loadedMeta.proxyAccountId) {
					const proxyUser = await pakkiApi<Misskey.entities.UserDetailed>('users/show', {
						userId: loadedMeta.proxyAccountId,
					});
					loadedProxyDesc = proxyUser?.description ?? '';
				}
				if (cancelled) return;
				setAdminMeta(loadedMeta);
				setProxyDescription(loadedProxyDesc);
				setLoading(false);
			} catch (err) {
				if (cancelled) return;
				setError(err instanceof Error ? err : new Error(extractAdminApiErrorMessage(err)));
				setLoading(false);
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [reloadSeq]);

	const providesTarball = Boolean(snapshot?.providesTarball ?? instanceMeta?.providesTarball);
	const fallback = renderAdminLoadFallback({
		loading,
		error,
		onRetry: () => setReloadSeq((n) => n + 1),
	});

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: [],
	},
	h('div', {
		className: `_spacer ${styles.pageSpacer}`,
		'data-pakki-admin-page': 'settings',
	},
	h(PakkiSearchMarker, {
		path: '/admin/settings',
		label: pakkiI18n.ts.general,
		keywords: ['general', 'settings'],
		icon: 'ti ti-settings',
	},
	fallback ?? (adminMeta && h(SettingsForms, {
		key: reloadSeq,
		meta: adminMeta,
		proxyDescription,
		providesTarball,
	})),
	),
	),
	);
}
