/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import { pakkiI18n } from '../../../core/runtime.js';
import { pakkiApiWithDialog } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFormSplit } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { PakkiSearchMarker } from '../../settings/shell/PakkiSearchMarker.js';
import {
	renderAdminLoadFallback,
	useAdminMeta,
	useRefreshInstanceMeta,
} from './admin-config-helpers.js';
import styles from './pakki-admin-config.module.scss';
import type * as Misskey from 'misskey-js';

function ObjectStorageLoadedView({ meta }: { meta: Misskey.entities.AdminMetaResponse }) {
	const refreshInstanceMeta = useRefreshInstanceMeta();

	const [useObjectStorage, setUseObjectStorage] = useState(meta.useObjectStorage);
	const [objectStorageBaseUrl, setObjectStorageBaseUrl] = useState<string | null>(meta.objectStorageBaseUrl);
	const [objectStorageBucket, setObjectStorageBucket] = useState<string | null>(meta.objectStorageBucket);
	const [objectStoragePrefix, setObjectStoragePrefix] = useState<string | null>(meta.objectStoragePrefix);
	const [objectStorageEndpoint, setObjectStorageEndpoint] = useState<string | null>(meta.objectStorageEndpoint);
	const [objectStorageRegion, setObjectStorageRegion] = useState<string | null>(meta.objectStorageRegion);
	const objectStoragePort = meta.objectStoragePort;
	const [objectStorageAccessKey, setObjectStorageAccessKey] = useState<string | null>(meta.objectStorageAccessKey);
	const [objectStorageSecretKey, setObjectStorageSecretKey] = useState<string | null>(meta.objectStorageSecretKey);
	const [objectStorageUseSSL, setObjectStorageUseSSL] = useState(meta.objectStorageUseSSL);
	const [objectStorageUseProxy, setObjectStorageUseProxy] = useState(meta.objectStorageUseProxy);
	const [objectStorageSetPublicRead, setObjectStorageSetPublicRead] = useState(meta.objectStorageSetPublicRead);
	const [objectStorageS3ForcePathStyle, setObjectStorageS3ForcePathStyle] = useState(meta.objectStorageS3ForcePathStyle);
	const [saving, setSaving] = useState(false);

	const save = useCallback(async () => {
		if (saving) return;
		setSaving(true);
		try {
			await pakkiApiWithDialog('admin/update-meta', {
				useObjectStorage,
				objectStorageBaseUrl,
				objectStorageBucket,
				objectStoragePrefix,
				objectStorageEndpoint,
				objectStorageRegion,
				objectStoragePort,
				objectStorageAccessKey,
				objectStorageSecretKey,
				objectStorageUseSSL,
				objectStorageUseProxy,
				objectStorageSetPublicRead,
				objectStorageS3ForcePathStyle,
			});
			await refreshInstanceMeta();
		} catch {
			// Error dialog is already presented by pakkiApiWithDialog.
		} finally {
			setSaving(false);
		}
	}, [
		objectStorageAccessKey,
		objectStorageBaseUrl,
		objectStorageBucket,
		objectStorageEndpoint,
		objectStoragePort,
		objectStoragePrefix,
		objectStorageRegion,
		objectStorageS3ForcePathStyle,
		objectStorageSecretKey,
		objectStorageSetPublicRead,
		objectStorageUseProxy,
		objectStorageUseSSL,
		refreshInstanceMeta,
		saving,
		useObjectStorage,
	]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.objectStorage,
		icon: 'ti ti-cloud',
	}), []);

	const footerNode = h('div', { className: styles.stickyFooter },
		h('div', { className: `_spacer ${styles.footerSpacer}` },
			h(PakkiButton, {
				primary: true,
				rounded: true,
				wait: saving,
				dataTestId: 'object-storage-save-btn',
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
		'data-pakki-admin-page': 'object-storage',
	},
	h(PakkiSearchMarker, {
		path: '/admin/object-storage',
		label: pakkiI18n.ts.objectStorage,
		keywords: ['objectStorage'],
		icon: 'ti ti-cloud',
	},
	h('div', { className: '_gaps_m' },
		h(PakkiSearchMarker, null,
			h(PakkiSwitch, {
				checked: useObjectStorage,
				label: pakkiI18n.ts.useObjectStorage,
				onChange: setUseObjectStorage,
			}),
		),
		useObjectStorage && [
			h(PakkiSearchMarker, { key: 'baseUrl' },
				h(PakkiInput, {
					type: 'url',
					placeholder: 'https://example.com',
					value: objectStorageBaseUrl,
					label: pakkiI18n.ts.objectStorageBaseUrl,
					caption: pakkiI18n.ts.objectStorageBaseUrlDesc,
					onChange: (next) => setObjectStorageBaseUrl(String(next ?? '')),
				}),
			),
			h(PakkiSearchMarker, { key: 'bucket' },
				h(PakkiInput, {
					value: objectStorageBucket,
					label: pakkiI18n.ts.objectStorageBucket,
					caption: pakkiI18n.ts.objectStorageBucketDesc,
					onChange: (next) => setObjectStorageBucket(String(next ?? '')),
				}),
			),
			h(PakkiSearchMarker, { key: 'prefix' },
				h(PakkiInput, {
					value: objectStoragePrefix,
					label: pakkiI18n.ts.objectStoragePrefix,
					caption: pakkiI18n.ts.objectStoragePrefixDesc,
					onChange: (next) => setObjectStoragePrefix(String(next ?? '')),
				}),
			),
			h(PakkiSearchMarker, { key: 'endpoint' },
				h(PakkiInput, {
					placeholder: 'example.com',
					value: objectStorageEndpoint,
					prefix: 'https://',
					label: pakkiI18n.ts.objectStorageEndpoint,
					caption: pakkiI18n.ts.objectStorageEndpointDesc,
					onChange: (next) => setObjectStorageEndpoint(String(next ?? '')),
				}),
			),
			h(PakkiSearchMarker, { key: 'region' },
				h(PakkiInput, {
					value: objectStorageRegion,
					label: pakkiI18n.ts.objectStorageRegion,
					caption: pakkiI18n.ts.objectStorageRegionDesc,
					onChange: (next) => setObjectStorageRegion(String(next ?? '')),
				}),
			),
			h(PakkiFormSplit, { key: 'keys', minWidth: 280, className: styles.splitMobileSafe },
				h(PakkiSearchMarker, null,
					h(PakkiInput, {
						value: objectStorageAccessKey,
						prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
						label: pakkiI18n.ts._pakki.adminAccessKey,
						onChange: (next) => setObjectStorageAccessKey(String(next ?? '')),
					}),
				),
				h(PakkiSearchMarker, null,
					h(PakkiInput, {
						type: 'password',
						autocomplete: 'new-password',
						value: objectStorageSecretKey,
						prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
						label: pakkiI18n.ts._pakki.adminSecretKey,
						onChange: (next) => setObjectStorageSecretKey(String(next ?? '')),
					}),
				),
			),
			h(PakkiSearchMarker, { key: 'ssl' },
				h(PakkiSwitch, {
					checked: objectStorageUseSSL,
					label: pakkiI18n.ts.objectStorageUseSSL,
					caption: pakkiI18n.ts.objectStorageUseSSLDesc,
					onChange: setObjectStorageUseSSL,
				}),
			),
			h(PakkiSearchMarker, { key: 'proxy' },
				h(PakkiSwitch, {
					checked: objectStorageUseProxy,
					label: pakkiI18n.ts.objectStorageUseProxy,
					caption: pakkiI18n.ts.objectStorageUseProxyDesc,
					onChange: setObjectStorageUseProxy,
				}),
			),
			h(PakkiSearchMarker, { key: 'publicRead' },
				h(PakkiSwitch, {
					checked: objectStorageSetPublicRead,
					label: pakkiI18n.ts.objectStorageSetPublicRead,
					onChange: setObjectStorageSetPublicRead,
				}),
			),
			h(PakkiSearchMarker, { key: 'forcePath' },
				h(PakkiSwitch, {
					checked: objectStorageS3ForcePathStyle,
					label: pakkiI18n.ts._pakki.adminPathStyle,
					caption: pakkiI18n.ts.s3ForcePathStyleDesc,
					onChange: setObjectStorageS3ForcePathStyle,
				}),
			),
		],
	),
	),
	),
	);
}

export function PakkiAdminObjectStoragePage() {
	const { meta, loading, error, reload } = useAdminMeta();

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.objectStorage,
		icon: 'ti ti-cloud',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const fallback = renderAdminLoadFallback({ loading, error, onRetry: reload });
	if (fallback || !meta) {
		return h(PakkiPageWithHeader, {
			metadata,
			tabs: [],
		},
		h('div', {
			className: `_spacer ${styles.pageSpacer}`,
			'data-pakki-admin-page': 'object-storage',
		},
		h(PakkiSearchMarker, {
			path: '/admin/object-storage',
			label: pakkiI18n.ts.objectStorage,
			keywords: ['objectStorage'],
			icon: 'ti ti-cloud',
		}, fallback),
		),
		);
	}

	return h(ObjectStorageLoadedView, { meta });
}
