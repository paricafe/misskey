/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo } from 'react';
import { createStandalonePakkiBridge } from '@/core/bridge.js';
import { isTimelineRouteMatch, useRouteMatch } from '@/core/router.js';
import { applyPakkiDocumentState } from '@/core/theme.js';
import { PakkiApp } from '@/shell/PakkiApp.js';
import { PakkiBanners } from '@/shell/PakkiBanners.js';

export function App() {
	const route = useRouteMatch();
	const bridge = useMemo(() => createStandalonePakkiBridge(), []);

	useEffect(() => {
		return () => bridge.dispose();
	}, [bridge]);

	useEffect(() => {
		applyPakkiDocumentState({ isTimelineRoute: isTimelineRouteMatch(route) });
	}, [route]);

	return (
		<PakkiApp bridge={bridge} banners={<PakkiBanners />}>
			<div data-pakki-route={route.name} />
		</PakkiApp>
	);
}
