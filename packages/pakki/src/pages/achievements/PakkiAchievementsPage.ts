/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo } from 'react';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { h } from '../../shell/h.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { PakkiAchievements } from './PakkiAchievements.js';
import styles from './pakki-achievements.module.scss';

export function PakkiAchievementsPage() {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.achievements,
		icon: 'ti ti-medal',
	}), []);
	usePakkiPageMetadata(metadata);

	useEffect(() => {
		if (!snapshot?.user?.id) return;
		const timer = window.setTimeout(() => {
			void bridge?.actions.claimAchievement?.('viewAchievements3min');
		}, 1000 * 60 * 3);
		return () => {
			window.clearTimeout(timer);
		};
	}, [bridge, snapshot?.user?.id]);

	return h(PakkiPageWithHeader, { metadata },
		h('div', { className: styles.spacer, 'data-pakki-page': 'achievements' },
			snapshot?.user?.id
				? h(PakkiAchievements, { userId: snapshot.user.id })
				: h(PakkiResult, { type: 'empty' }),
		),
	);
}
