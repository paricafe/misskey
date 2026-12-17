/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import { pakkiI18n } from '../../../core/runtime.js';
import { pakkiApiWithDialog } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { PakkiSearchMarker } from '../../settings/shell/PakkiSearchMarker.js';
import {
	AdminBetaBadge,
	renderAdminLoadFallback,
	useAdminMeta,
	useRefreshInstanceMeta,
} from './admin-config-helpers.js';
import styles from './pakki-admin-config.module.scss';
import type * as Misskey from 'misskey-js';

function ExternalServicesContent({ meta }: { meta: Misskey.entities.AdminMetaResponse }) {
	const refreshInstanceMeta = useRefreshInstanceMeta();

	const [googleAnalyticsMeasurementId, setGoogleAnalyticsMeasurementId] = useState(
		meta.googleAnalyticsMeasurementId ?? '',
	);
	const [deeplAuthKey, setDeeplAuthKey] = useState(meta.deeplAuthKey ?? '');
	const [deeplIsPro, setDeeplIsPro] = useState(meta.deeplIsPro);
	const [savingGa, setSavingGa] = useState(false);
	const [savingDeepl, setSavingDeepl] = useState(false);

	const saveGoogleAnalytics = useCallback(async () => {
		if (savingGa) return;
		setSavingGa(true);
		try {
			await pakkiApiWithDialog('admin/update-meta', {
				googleAnalyticsMeasurementId,
			});
			await refreshInstanceMeta();
		} catch {
			// Error dialog is already presented by pakkiApiWithDialog.
		} finally {
			setSavingGa(false);
		}
	}, [googleAnalyticsMeasurementId, refreshInstanceMeta, savingGa]);

	const saveDeepl = useCallback(async () => {
		if (savingDeepl) return;
		setSavingDeepl(true);
		try {
			await pakkiApiWithDialog('admin/update-meta', {
				deeplAuthKey,
				deeplIsPro,
			});
			await refreshInstanceMeta();
		} catch {
			// Error dialog is already presented by pakkiApiWithDialog.
		} finally {
			setSavingDeepl(false);
		}
	}, [deeplAuthKey, deeplIsPro, refreshInstanceMeta, savingDeepl]);

	return h('div', { className: '_gaps_m' },
		h(PakkiSearchMarker, {
			children: ({ isParentOfTarget }) => h(PakkiFolder, {
				defaultOpen: isParentOfTarget,
				label: h('span', null, 'Google Analytics', h(AdminBetaBadge)),
			},
			h('div', { className: '_gaps_m' },
				h(PakkiSearchMarker, null,
					h(PakkiInput, {
						value: googleAnalyticsMeasurementId,
						prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
						label: pakkiI18n.ts._pakki.adminMeasurement,
						onChange: (next) => setGoogleAnalyticsMeasurementId(String(next ?? '')),
					}),
				),
				h(PakkiButton, {
					primary: true,
					wait: savingGa,
					dataTestId: 'external-save-ga',
					onClick: () => {
						void saveGoogleAnalytics();
					},
				}, pakkiI18n.ts.save),
			),
			),
		}),
		h(PakkiSearchMarker, {
			children: ({ isParentOfTarget }) => h(PakkiFolder, {
				defaultOpen: isParentOfTarget,
				label: pakkiI18n.ts._pakki.adminDeepL,
			},
			h('div', { className: '_gaps_m' },
				h(PakkiSearchMarker, null,
					h(PakkiInput, {
						value: deeplAuthKey,
						prefix: h('i', { className: 'ti ti-key', 'aria-hidden': true }),
						label: pakkiI18n.ts._pakki.adminAuthKey,
						onChange: (next) => setDeeplAuthKey(String(next ?? '')),
					}),
				),
				h(PakkiSearchMarker, null,
					h(PakkiSwitch, {
						checked: deeplIsPro,
						label: pakkiI18n.ts._pakki.adminProAccount,
						onChange: setDeeplIsPro,
					}),
				),
				h(PakkiButton, {
					primary: true,
					wait: savingDeepl,
					dataTestId: 'external-save-deepl',
					onClick: () => {
						void saveDeepl();
					},
				}, pakkiI18n.ts.save),
			),
			),
		}),
	);
}

export function PakkiAdminExternalServicesPage() {
	const { meta, loading, error, reload } = useAdminMeta();

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.externalServices,
		icon: 'ti ti-link',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const fallback = renderAdminLoadFallback({ loading, error, onRetry: reload });

	return h(PakkiPageWithHeader, {
		metadata,
		actions: [],
		tabs: [],
	},
	h('div', {
		className: `_spacer ${styles.pageSpacer}`,
		'data-pakki-admin-page': 'external-services',
	},
	h(PakkiSearchMarker, {
		path: '/admin/external-services',
		label: pakkiI18n.ts.externalServices,
		keywords: ['external', 'services', 'thirdparty'],
		icon: 'ti ti-link',
	},
	fallback ?? (meta && h(ExternalServicesContent, { meta })),
	),
	),
	);
}
