/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef } from 'react';
import {
	bindShellScrollElement,
	isTimelineRouteMatch,
	useRouteMatch,
} from '@/core/router.js';
import { getInstance, useSession } from '@/core/session.js';
import { applyPakkiDocumentState } from '@/core/theme.js';

export function App() {
	const shellRef = useRef<HTMLDivElement | null>(null);
	const route = useRouteMatch();
	const session = useSession();

	useEffect(() => {
		bindShellScrollElement(shellRef.current);
		return () => bindShellScrollElement(null);
	}, []);

	useEffect(() => {
		applyPakkiDocumentState({ isTimelineRoute: isTimelineRouteMatch(route) });
	}, [route]);

	const title = session.instance.name || getInstance().name || 'Misskey Pakki';

	return (
		<div
			ref={shellRef}
			style={{
				height: '100dvh',
				overflowY: 'auto',
				background: 'var(--MI_THEME-bg)',
				color: 'var(--MI_THEME-fg)',
			}}
		>
			<main data-pakki-root="true">
				<div id="pakki-page-slot" data-pakki-stage="1" data-title={title} data-route={route.fullPath} />
			</main>
		</div>
	);
}
