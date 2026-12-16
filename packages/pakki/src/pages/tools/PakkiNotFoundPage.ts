/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { registerPakkiReactRoute } from '../../core/route-registry.js';
import { pakkiI18n } from '../../core/runtime.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import styles from './pakki-tools.module.scss';

export type PakkiNotFoundPageProps = {
	showLoginPopup?: boolean;
	onNavigate?: (path: string) => void;
};

export function PakkiNotFoundPage({
	showLoginPopup = false,
	onNavigate,
}: PakkiNotFoundPageProps) {
	const bridge = useOptionalPakkiBridge();
	const loginPromptedRef = useRef(false);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.notFound,
		icon: 'ti ti-alert-triangle',
	}), []);
	usePakkiPageMetadata(metadata);

	const navigateHome = useCallback(() => {
		if (onNavigate) {
			onNavigate('/');
		} else if (bridge) {
			bridge.actions.navigate('/');
		} else if (typeof window !== 'undefined') {
			window.location.href = '/';
		}
	}, [bridge, onNavigate]);

	useEffect(() => {
		if (!showLoginPopup) {
			loginPromptedRef.current = false;
			return;
		}
		if (loginPromptedRef.current) return;
		loginPromptedRef.current = true;
		if (bridge?.actions.openPleaseLogin) {
			void bridge.actions.openPleaseLogin({ path: '/' }).then((loggedIn) => {
				if (!loggedIn) {
					navigateHome();
				}
			});
		}
	}, [bridge, navigateHome, showLoginPopup]);

	return h('div', {
		className: styles.notFoundRoot,
		'data-pakki-page': 'not-found',
	},
	h(PakkiResult, {
		type: 'notFound',
		text: pakkiI18n.ts.notFound,
	},
	h('p', { className: styles.notFoundDescription }, pakkiI18n.ts.notFoundDescription),
	h(PakkiButton, {
		primary: true,
		gradate: true,
		rounded: true,
		dataTestId: 'not-found-home',
		onClick: navigateHome,
	}, h('i', { className: 'ti ti-home', 'aria-hidden': true }), ' ', pakkiI18n.ts.goToMisskey),
	),
	);
}

export function registerPakkiNotFoundRoute(options: { onNavigate?: (path: string) => void } = {}): () => void {
	return registerPakkiReactRoute({
		id: 'pakki-catch-all-not-found',
		match: () => ({}),
		render: (_params, context) => h(PakkiNotFoundPage, {
			showLoginPopup: context.query.get('showLoginPopup') === '1',
			onNavigate: options.onNavigate,
		}),
	});
}
