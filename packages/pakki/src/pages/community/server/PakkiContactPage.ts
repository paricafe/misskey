/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import { pakkiI18n } from '../../../core/runtime.js';
import { PakkiCode, PakkiLink } from '../../../mfm/PakkiMfmLeafNodes.js';
import { h } from '../../../shell/h.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiKeyValue } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';
import { getPakkiUserEnvironment } from '../community-utils.js';
import type { PakkiUserEnvironment } from '../community-utils.js';
import styles from '../pakki-community.module.scss';

export function PakkiContactPage() {
	const { meta } = usePakkiInstanceMeta();
	const [userEnv, setUserEnv] = useState<PakkiUserEnvironment | null>(null);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.inquiry,
		icon: 'ti ti-help-circle',
	}), []);
	usePakkiPageMetadata(metadata);

	const handleOpened = useCallback(() => {
		if (userEnv != null) return;
		void getPakkiUserEnvironment().then((env) => {
			setUserEnv(env);
		});
	}, [userEnv]);

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: [],
		actions: [],
	},
	h('div', {
		className: '_spacer',
		style: {
			['--MI_SPACER-w' as string]: '600px',
			['--MI_SPACER-min' as string]: '20px',
		},
		'data-pakki-contact-page': 'true',
	},
	h('div', { className: '_gaps_m' },
		h(PakkiKeyValue, {
			keyLabel: pakkiI18n.ts.administrator,
			copy: meta?.maintainerName,
			value: meta?.maintainerName
				? meta.maintainerName
				: h('span', { className: styles.mutedNone }, `(${pakkiI18n.ts.none})`),
		}),
		h(PakkiKeyValue, {
			keyLabel: pakkiI18n.ts.contact,
			copy: meta?.maintainerEmail,
			value: meta?.maintainerEmail
				? meta.maintainerEmail
				: h('span', { className: styles.mutedNone }, `(${pakkiI18n.ts.none})`),
		}),
		h(PakkiKeyValue, {
			keyLabel: pakkiI18n.ts.inquiry,
			copy: meta?.inquiryUrl,
			value: meta?.inquiryUrl
				? h(PakkiLink, { url: meta.inquiryUrl }, meta.inquiryUrl)
				: h('span', { className: styles.mutedNone }, `(${pakkiI18n.ts.none})`),
		}),
		h(PakkiFolder, {
			icon: h('i', { className: 'ti ti-report-search', 'aria-hidden': true }),
			label: pakkiI18n.ts.deviceInfo,
			caption: pakkiI18n.ts.deviceInfoDescription,
			onOpened: handleOpened,
		},
		userEnv == null
			? h(PakkiLoading)
			: h('div', { style: { maxHeight: '300px', overflow: 'auto' } },
				h(PakkiCode, {
					lang: 'json',
					code: JSON.stringify(userEnv, null, 2),
					forceShow: true,
				}),
			),
		),
	),
	),
	);
}
