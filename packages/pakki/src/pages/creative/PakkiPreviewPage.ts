/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo } from 'react';
import { pakkiI18n } from '../../core/runtime.js';
import { h } from '../../shell/h.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { PakkiPreviewContent } from './PakkiPreviewContent.js';
import styles from './pakki-creative.module.scss';

export function PakkiPreviewPage() {
	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.preview,
		icon: 'ti ti-palette',
	}), []);
	usePakkiPageMetadata(metadata);

	return h(PakkiPageWithHeader, { metadata },
		h('div', { className: styles.spacer, 'data-pakki-page': 'preview' },
			h(PakkiPreviewContent),
		),
	);
}
