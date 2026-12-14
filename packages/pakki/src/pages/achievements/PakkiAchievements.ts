/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ACHIEVEMENT_BADGES, ACHIEVEMENT_TYPES } from '@@/js/achievements.js';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { formatPakkiDateTime } from '../../core/locale-format.js';
import { pakkiI18n } from '../../core/runtime.js';
import { cx, h } from '../../shell/h.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import styles from './pakki-achievements.module.scss';
import type { AchievementBadgeFrame, AchievementType } from '@@/js/achievements.js';
import type * as Misskey from 'misskey-js';

type AchievementEntry = Misskey.entities.UsersAchievementsResponse[number];

type AchievementTranslationEntry = {
	title?: string;
	description?: string;
	flavor?: string;
};

const FRAME_CLASS_BY_TYPE: Record<AchievementBadgeFrame, string> = {
	bronze: styles.iconFrameBronze,
	silver: styles.iconFrameSilver,
	gold: styles.iconFrameGold,
	platinum: styles.iconFramePlatinum,
};

export type PakkiAchievementsProps = {
	userId: string;
	withLocked?: boolean;
	withDescription?: boolean;
};

export function PakkiAchievements({
	userId,
	withLocked = true,
	withDescription = true,
}: PakkiAchievementsProps) {
	const bridge = useOptionalPakkiBridge();
	const [achievements, setAchievements] = useState<AchievementEntry[] | null>(null);

	const fetchAchievements = useCallback(async () => {
		const res = await pakkiApi<Misskey.entities.UsersAchievementsResponse>('users/achievements', {
			userId,
		});
		const ordered: AchievementEntry[] = [];
		for (const t of ACHIEVEMENT_TYPES) {
			const match = res.find((x) => x.name === t);
			if (match) ordered.push(match);
		}
		setAchievements(ordered);
	}, [userId]);

	useEffect(() => {
		void fetchAchievements();
	}, [fetchAchievements]);

	const lockedAchievements = useMemo(() => {
		const unlocked = new Set((achievements ?? []).map((a) => a.name));
		return ACHIEVEMENT_TYPES.filter((t) => !unlocked.has(t));
	}, [achievements]);

	const handleClickHere = async () => {
		await bridge?.actions.claimAchievement?.('clickedClickHere');
		await fetchAchievements();
	};

	if (achievements == null) {
		return h('div', null, h(PakkiLoading));
	}

	const typeTranslations = pakkiI18n.ts._achievements._types as Record<string, AchievementTranslationEntry | undefined>;

	return h('div', null,
		h('div', { className: styles.root },
			achievements.map((achievement) => {
				const name = achievement.name as AchievementType;
				const badge = ACHIEVEMENT_BADGES[name];
				const tr = typeTranslations[`_${achievement.name}`];
				const unlockedDate = new Date(achievement.unlockedAt);
				const dateText = `${unlockedDate.getFullYear()}/${unlockedDate.getMonth() + 1}/${unlockedDate.getDate()}`;
				return h('div', { key: achievement.name, className: cx('_panel', styles.achievement) },
					h('div', { className: styles.icon },
						h('div', {
							className: cx(styles.iconFrame, FRAME_CLASS_BY_TYPE[badge.frame]),
						},
						h('div', {
							className: styles.iconInner,
							style: badge.bg ? { background: badge.bg } : undefined,
						},
						h('img', { className: styles.iconImg, src: badge.img, alt: tr?.title ?? achievement.name }),
						),
						),
					),
					h('div', { className: styles.body },
						h('div', { className: styles.header },
							h('span', { className: styles.title }, tr?.title ?? achievement.name),
							h('span', { className: styles.time },
								h('time', { title: formatPakkiDateTime(unlockedDate) }, dateText),
							),
						),
						h('div', { className: styles.description },
							withDescription ? (tr?.description ?? '') : '???',
						),
						withDescription && tr?.flavor && h('div', { className: styles.flavor }, tr.flavor),
					),
				);
			}),
			withLocked && lockedAchievements.map((name) => h('div', {
				key: name,
				className: cx('_panel', styles.achievement, styles.locked),
				onClick: name === 'clickedClickHere' ? () => { void handleClickHere(); } : undefined,
			},
			h('div', { className: styles.icon }),
			h('div', { className: styles.body },
				h('div', { className: styles.header },
					h('span', { className: styles.title }, '???'),
				),
				h('div', { className: styles.description }, '???'),
			),
			)),
		),
	);
}
