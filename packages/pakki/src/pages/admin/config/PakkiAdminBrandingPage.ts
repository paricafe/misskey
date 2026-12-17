/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import { host as configHost } from '@@/js/config.js';
import { useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { useOptionalPakkiSettingsBridge } from '../../../core/settings-context.js';
import { pakkiAlert, pakkiApiWithDialog } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiRadios } from '../../../ui/PakkiRadios.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../../ui/PakkiTextarea.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';
import { PakkiSearchMarker } from '../../settings/shell/PakkiSearchMarker.js';
import { parseJson5WithFallback } from '../../tools/tools-helpers.js';
import {
	extractAdminApiErrorMessage,
	renderAdminLoadFallback,
	useAdminMeta,
	useRefreshInstanceMeta,
} from './admin-config-helpers.js';
import styles from './pakki-admin-config.module.scss';
import type * as Misskey from 'misskey-js';

type EntranceStyle = Misskey.entities.MetaClientOptions['entrancePageStyle'];

function formatInitialManifest(raw: string): string {
	if (!raw) return '{}';
	try {
		return JSON.stringify(JSON.parse(raw), null, '\t');
	} catch {
		return raw;
	}
}

function BrandingLoadedView({
	meta,
	instanceDisplayName,
}: {
	meta: Misskey.entities.AdminMetaResponse;
	instanceDisplayName: string;
}) {
	const settingsBridge = useOptionalPakkiSettingsBridge();
	const refreshInstanceMeta = useRefreshInstanceMeta();

	const [entrancePageStyle, setEntrancePageStyle] = useState<EntranceStyle>(
		meta.clientOptions?.entrancePageStyle ?? 'classic',
	);
	const [showTimelineForVisitor, setShowTimelineForVisitor] = useState<boolean>(
		meta.clientOptions?.showTimelineForVisitor ?? true,
	);
	const [showActivitiesForVisitor, setShowActivitiesForVisitor] = useState<boolean>(
		meta.clientOptions?.showActivitiesForVisitor ?? true,
	);
	const [iconUrl, setIconUrl] = useState<string | null>(meta.iconUrl);
	const [app192IconUrl, setApp192IconUrl] = useState<string | null>(meta.app192IconUrl);
	const [app512IconUrl, setApp512IconUrl] = useState<string | null>(meta.app512IconUrl);
	const [bannerUrl, setBannerUrl] = useState<string | null>(meta.bannerUrl);
	const [backgroundImageUrl, setBackgroundImageUrl] = useState<string | null>(meta.backgroundImageUrl);
	const [themeColor, setThemeColor] = useState<string | null>(meta.themeColor);
	const [defaultLightTheme, setDefaultLightTheme] = useState<string | null>(meta.defaultLightTheme);
	const [defaultDarkTheme, setDefaultDarkTheme] = useState<string | null>(meta.defaultDarkTheme);
	const [serverErrorImageUrl, setServerErrorImageUrl] = useState<string | null>(meta.serverErrorImageUrl);
	const [infoImageUrl, setInfoImageUrl] = useState<string | null>(meta.infoImageUrl);
	const [notFoundImageUrl, setNotFoundImageUrl] = useState<string | null>(meta.notFoundImageUrl);
	const [repositoryUrl, setRepositoryUrl] = useState<string | null>(meta.repositoryUrl);
	const [feedbackUrl, setFeedbackUrl] = useState<string | null>(meta.feedbackUrl);
	const [manifestJsonOverride, setManifestJsonOverride] = useState<string>(() => (
		formatInitialManifest(meta.manifestJsonOverride)
	));
	const [saving, setSaving] = useState(false);

	const save = useCallback(async () => {
		if (saving) return;
		let compactManifest = '{}';
		if (manifestJsonOverride !== '') {
			try {
				compactManifest = JSON.stringify(parseJson5WithFallback(settingsBridge, manifestJsonOverride));
			} catch (err) {
				await pakkiAlert({
					type: 'error',
					text: extractAdminApiErrorMessage(err),
				});
				return;
			}
		}

		setSaving(true);
		try {
			await pakkiApiWithDialog('admin/update-meta', {
				clientOptions: {
					entrancePageStyle,
					showTimelineForVisitor,
					showActivitiesForVisitor,
				},
				iconUrl,
				app192IconUrl,
				app512IconUrl,
				bannerUrl,
				backgroundImageUrl,
				themeColor: themeColor === '' || themeColor == null ? null : themeColor,
				defaultLightTheme: defaultLightTheme === '' || defaultLightTheme == null ? null : defaultLightTheme,
				defaultDarkTheme: defaultDarkTheme === '' || defaultDarkTheme == null ? null : defaultDarkTheme,
				infoImageUrl: infoImageUrl === '' || infoImageUrl == null ? null : infoImageUrl,
				notFoundImageUrl: notFoundImageUrl === '' || notFoundImageUrl == null ? null : notFoundImageUrl,
				serverErrorImageUrl: serverErrorImageUrl === '' || serverErrorImageUrl == null ? null : serverErrorImageUrl,
				repositoryUrl: repositoryUrl === '' || repositoryUrl == null ? null : repositoryUrl,
				feedbackUrl: feedbackUrl === '' || feedbackUrl == null ? null : feedbackUrl,
				manifestJsonOverride: compactManifest,
			});
			await refreshInstanceMeta();
		} catch {
			// Error dialog is already presented by pakkiApiWithDialog.
		} finally {
			setSaving(false);
		}
	}, [
		app192IconUrl,
		app512IconUrl,
		backgroundImageUrl,
		bannerUrl,
		defaultDarkTheme,
		defaultLightTheme,
		entrancePageStyle,
		feedbackUrl,
		iconUrl,
		infoImageUrl,
		manifestJsonOverride,
		notFoundImageUrl,
		refreshInstanceMeta,
		repositoryUrl,
		saving,
		serverErrorImageUrl,
		settingsBridge,
		showActivitiesForVisitor,
		showTimelineForVisitor,
		themeColor,
	]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.branding,
		icon: 'ti ti-paint',
	}), []);

	const footerNode = h('div', { className: styles.stickyFooter },
		h('div', { className: `_spacer ${styles.footerSpacer}` },
			h(PakkiButton, {
				primary: true,
				rounded: true,
				wait: saving,
				dataTestId: 'branding-save-btn',
				onClick: () => {
					void save();
				},
			}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', pakkiI18n.ts.save),
		),
	);

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: [],
		footer: footerNode,
	},
	h('div', {
		className: `_spacer ${styles.pageSpacer}`,
		'data-pakki-admin-page': 'branding',
	},
	h(PakkiSearchMarker, {
		path: '/admin/branding',
		label: pakkiI18n.ts.branding,
		keywords: ['branding'],
		icon: 'ti ti-paint',
	},
	h('div', { className: '_gaps_m' },
		h(PakkiSearchMarker, { keywords: ['entrance', 'welcome', 'landing', 'front', 'home', 'page', 'style'] },
			h(PakkiRadios<EntranceStyle>, {
				value: entrancePageStyle,
				label: pakkiI18n.ts._serverSettings.entrancePageStyle,
				options: [
					{ value: 'classic' },
					{ value: 'simple' },
				],
				onChange: setEntrancePageStyle,
			}),
		),
		h(PakkiSearchMarker, { keywords: ['timeline'] },
			h(PakkiSwitch, {
				checked: showTimelineForVisitor,
				label: pakkiI18n.ts._serverSettings.showTimelineForVisitor,
				onChange: setShowTimelineForVisitor,
			}),
		),
		h(PakkiSearchMarker, { keywords: ['activity', 'activities'] },
			h(PakkiSwitch, {
				checked: showActivitiesForVisitor,
				label: pakkiI18n.ts._serverSettings.showActivitiesForVisitor,
				onChange: setShowActivitiesForVisitor,
			}),
		),
		h(PakkiSearchMarker, { keywords: ['icon', 'image'] },
			h(PakkiInput, {
				type: 'url',
				value: iconUrl,
				prefix: h('i', { className: 'ti ti-link', 'aria-hidden': true }),
				label: pakkiI18n.ts._serverSettings.iconUrl,
				onChange: (next) => setIconUrl(String(next ?? '')),
			}),
		),
		h(PakkiSearchMarker, { keywords: ['icon', 'image'] },
			h(PakkiInput, {
				type: 'url',
				value: app192IconUrl,
				prefix: h('i', { className: 'ti ti-link', 'aria-hidden': true }),
				label: `${pakkiI18n.ts._serverSettings.iconUrl} (App/192px)`,
				caption: h('div', null,
					h('div', null, pakkiI18n.tsx._serverSettings.appIconDescription({ host: instanceDisplayName })),
					h('div', null, `(${pakkiI18n.ts._serverSettings.appIconUsageExample})`),
					h('div', null, pakkiI18n.ts._serverSettings.appIconStyleRecommendation),
					h('div', null, h('strong', null, pakkiI18n.tsx._serverSettings.appIconResolutionMustBe({ resolution: '192x192px' }))),
				),
				onChange: (next) => setApp192IconUrl(String(next ?? '')),
			}),
		),
		h(PakkiSearchMarker, { keywords: ['icon', 'image'] },
			h(PakkiInput, {
				type: 'url',
				value: app512IconUrl,
				prefix: h('i', { className: 'ti ti-link', 'aria-hidden': true }),
				label: `${pakkiI18n.ts._serverSettings.iconUrl} (App/512px)`,
				caption: h('div', null,
					h('div', null, pakkiI18n.tsx._serverSettings.appIconDescription({ host: instanceDisplayName })),
					h('div', null, `(${pakkiI18n.ts._serverSettings.appIconUsageExample})`),
					h('div', null, pakkiI18n.ts._serverSettings.appIconStyleRecommendation),
					h('div', null, h('strong', null, pakkiI18n.tsx._serverSettings.appIconResolutionMustBe({ resolution: '512x512px' }))),
				),
				onChange: (next) => setApp512IconUrl(String(next ?? '')),
			}),
		),
		h(PakkiSearchMarker, { keywords: ['banner', 'image'] },
			h(PakkiInput, {
				type: 'url',
				value: bannerUrl,
				prefix: h('i', { className: 'ti ti-link', 'aria-hidden': true }),
				label: pakkiI18n.ts.bannerUrl,
				onChange: (next) => setBannerUrl(String(next ?? '')),
			}),
		),
		h(PakkiSearchMarker, { keywords: ['background', 'image'] },
			h(PakkiInput, {
				type: 'url',
				value: backgroundImageUrl,
				prefix: h('i', { className: 'ti ti-link', 'aria-hidden': true }),
				label: pakkiI18n.ts.backgroundImageUrl,
				onChange: (next) => setBackgroundImageUrl(String(next ?? '')),
			}),
		),
		h(PakkiSearchMarker, { keywords: ['image'] },
			h(PakkiInput, {
				type: 'url',
				value: notFoundImageUrl,
				prefix: h('i', { className: 'ti ti-link', 'aria-hidden': true }),
				label: pakkiI18n.ts.notFoundDescription,
				onChange: (next) => setNotFoundImageUrl(String(next ?? '')),
			}),
		),
		h(PakkiSearchMarker, { keywords: ['image'] },
			h(PakkiInput, {
				type: 'url',
				value: infoImageUrl,
				prefix: h('i', { className: 'ti ti-link', 'aria-hidden': true }),
				label: pakkiI18n.ts.nothing,
				onChange: (next) => setInfoImageUrl(String(next ?? '')),
			}),
		),
		h(PakkiSearchMarker, { keywords: ['image'] },
			h(PakkiInput, {
				type: 'url',
				value: serverErrorImageUrl,
				prefix: h('i', { className: 'ti ti-link', 'aria-hidden': true }),
				label: pakkiI18n.ts.somethingHappened,
				onChange: (next) => setServerErrorImageUrl(String(next ?? '')),
			}),
		),
		h(PakkiSearchMarker, { keywords: ['theme', 'color'] },
			h(PakkiInput, {
				type: 'color',
				value: themeColor,
				label: pakkiI18n.ts.themeColor,
				onChange: (next) => setThemeColor(String(next ?? '')),
			}),
		),
		h(PakkiSearchMarker, { keywords: ['theme', 'default', 'light'] },
			h(PakkiTextarea, {
				value: defaultLightTheme,
				label: pakkiI18n.ts.instanceDefaultLightTheme,
				caption: pakkiI18n.ts.instanceDefaultThemeDescription,
				onChange: (next) => setDefaultLightTheme(String(next ?? '')),
			}),
		),
		h(PakkiSearchMarker, { keywords: ['theme', 'default', 'dark'] },
			h(PakkiTextarea, {
				value: defaultDarkTheme,
				label: pakkiI18n.ts.instanceDefaultDarkTheme,
				caption: pakkiI18n.ts.instanceDefaultThemeDescription,
				onChange: (next) => setDefaultDarkTheme(String(next ?? '')),
			}),
		),
		h(PakkiSearchMarker, null,
			h(PakkiInput, {
				type: 'url',
				value: repositoryUrl,
				prefix: h('i', { className: 'ti ti-link', 'aria-hidden': true }),
				label: pakkiI18n.ts.repositoryUrl,
				onChange: (next) => setRepositoryUrl(String(next ?? '')),
			}),
		),
		h(PakkiSearchMarker, null,
			h(PakkiInput, {
				type: 'url',
				value: feedbackUrl,
				prefix: h('i', { className: 'ti ti-link', 'aria-hidden': true }),
				label: pakkiI18n.ts.feedbackUrl,
				onChange: (next) => setFeedbackUrl(String(next ?? '')),
			}),
		),
		h(PakkiSearchMarker, null,
			h(PakkiTextarea, {
				value: manifestJsonOverride,
				label: pakkiI18n.ts._serverSettings.manifestJsonOverride,
				onChange: (next) => setManifestJsonOverride(String(next ?? '')),
			}),
		),
	),
	),
	),
	);
}

export function PakkiAdminBrandingPage() {
	const snapshot = useOptionalPakkiSnapshot();
	const { meta: instanceMeta } = usePakkiInstanceMeta();
	const { meta, loading, error, reload } = useAdminMeta();

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.branding,
		icon: 'ti ti-paint',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const instanceDisplayName = instanceMeta?.name ?? snapshot?.instanceName ?? configHost;
	const fallback = renderAdminLoadFallback({ loading, error, onRetry: reload });

	if (fallback || !meta) {
		return h(PakkiPageWithHeader, {
			metadata,
			tabs: [],
		},
		h('div', {
			className: `_spacer ${styles.pageSpacer}`,
			'data-pakki-admin-page': 'branding',
		},
		h(PakkiSearchMarker, {
			path: '/admin/branding',
			label: pakkiI18n.ts.branding,
			keywords: ['branding'],
			icon: 'ti ti-paint',
		}, fallback),
		),
		);
	}

	return h(BrandingLoadedView, { meta, instanceDisplayName });
}
