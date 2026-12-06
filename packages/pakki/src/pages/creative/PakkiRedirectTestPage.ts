/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect } from 'react';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { h } from '../../shell/h.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';

export function PakkiRedirectTestPage() {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const username = snapshot?.user?.username;

	useEffect(() => {
		const target = username ? `/@${username}` : '/';
		bridge?.actions.navigate(target, { mode: 'replace' });
	}, [bridge, username]);

	return h(PakkiLoading);
}
