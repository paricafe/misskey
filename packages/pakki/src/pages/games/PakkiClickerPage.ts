/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { formatPakkiNumber } from '../../core/locale-format.js';
import { pakkiI18n } from '../../core/runtime.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { pakkiPlayPlusOneEffect } from '../shared/PakkiPlusOneEffect.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { pakkiPlayRippleEffect } from '../../emoji/emoji-picker-controller.js';
import styles from './pakki-games.module.scss';
import type { MouseEvent as ReactMouseEvent } from 'react';

type ClickerSaveData = {
	gameVersion: number;
	cookies: number;
	totalCookies: number;
	totalHandmadeCookies: number;
	clicked: number;
	achievements: unknown[];
	facilities: unknown[];
};

const INITIAL_SAVE: ClickerSaveData = {
	gameVersion: 2,
	cookies: 0,
	totalCookies: 0,
	totalHandmadeCookies: 0,
	clicked: 0,
	achievements: [],
	facilities: [],
};

export function PakkiClickerPage() {
	const bridge = useOptionalPakkiBridge();
	const [saveData, setSaveData] = useState<ClickerSaveData | null>(null);
	const [error, setError] = useState<unknown>(null);
	const [cps, setCps] = useState(0);

	const saveRef = useRef<ClickerSaveData | null>(null);
	const lastSavedJsonRef = useRef('');
	const prevCookiesRef = useRef(0);

	const persistSave = useCallback(async (data: ClickerSaveData | null) => {
		if (!data) return;
		const serialized = JSON.stringify(data);
		if (serialized === lastSavedJsonRef.current) return;
		await pakkiApi('i/registry/set', {
			scope: ['clickerGame'],
			key: 'saveData',
			value: data,
		});
		lastSavedJsonRef.current = serialized;
	}, []);

	const loadSave = useCallback(async () => {
		setError(null);
		try {
			const loaded = await pakkiApi<ClickerSaveData>('i/registry/get', {
				scope: ['clickerGame'],
				key: 'saveData',
			});
			saveRef.current = loaded;
			lastSavedJsonRef.current = JSON.stringify(loaded);
			prevCookiesRef.current = loaded.cookies;
			setSaveData(loaded);
		} catch (err) {
			const code = (err as { code?: string } | null)?.code;
			if (code === 'NO_SUCH_KEY') {
				const fresh: ClickerSaveData = {
					...INITIAL_SAVE,
					achievements: [],
					facilities: [],
				};
				saveRef.current = fresh;
				prevCookiesRef.current = 0;
				setSaveData(fresh);
				await persistSave(fresh);
			} else {
				setError(err);
			}
		}
	}, [persistSave]);

	useEffect(() => {
		void loadSave();
	}, [loadSave]);

	useEffect(() => {
		const cpsTimer = window.setInterval(() => {
			if (!saveRef.current) return;
			const diff = saveRef.current.cookies - prevCookiesRef.current;
			setCps(diff);
			prevCookiesRef.current = saveRef.current.cookies;
		}, 1000);

		const saveTimer = window.setInterval(() => {
			void persistSave(saveRef.current);
		}, 5000);

		return () => {
			window.clearInterval(cpsTimer);
			window.clearInterval(saveTimer);
			void persistSave(saveRef.current);
		};
	}, [persistSave]);

	const handleCookieClick = (ev: ReactMouseEvent<HTMLButtonElement>) => {
		if (!saveRef.current) return;
		pakkiPlayRippleEffect(ev.clientX, ev.clientY);
		pakkiPlayPlusOneEffect(ev.clientX, ev.clientY, '+1');
		void bridge?.actions.games?.playAudioUrl('/client-assets/sounds/click.mp3');

		const next: ClickerSaveData = {
			...saveRef.current,
			cookies: saveRef.current.cookies + 1,
			totalCookies: saveRef.current.totalCookies + 1,
			totalHandmadeCookies: saveRef.current.totalHandmadeCookies + 1,
			clicked: saveRef.current.clicked + 1,
		};
		saveRef.current = next;
		setSaveData(next);

		if (next.cookies === 1) {
			void bridge?.actions.claimAchievement?.('cookieClicked');
		}
	};

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts._widgets.clicker,
		icon: 'ti ti-cookie',
	}), []);
	usePakkiPageMetadata(metadata);

	return h(PakkiPageWithHeader, { metadata },
		h('div', { className: styles.narrowSpacer, 'data-pakki-page': 'clicker' },
			error != null && !saveData
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, { onClick: () => { void loadSave(); } }, pakkiI18n.ts.reload),
				)
				: !saveData
					? h(PakkiLoading)
					: h('div', { className: styles.clickerPanel },
						h('div', { className: styles.clickerCps }, `${formatPakkiNumber(cps)}cps`),
						h('div', { className: styles.clickerCount, 'data-testid': 'count' },
							h('i', { className: 'ti ti-cookie', 'aria-hidden': true }),
							h('span', null, formatPakkiNumber(saveData.cookies)),
						),
						h('button', {
							type: 'button',
							className: styles.clickerButton,
							'aria-label': pakkiI18n.ts._pakki.clickCookie,
							onClick: handleCookieClick,
						}, h('img', {
							src: '/client-assets/cookie.png',
							alt: pakkiI18n.ts._pakki.cookieAlt,
							className: styles.clickerImg,
						})),
						h('div', { className: styles.clickerStats },
							h('span', null, `${pakkiI18n.ts.total}: ${formatPakkiNumber(saveData.totalCookies)}`),
							h('span', null, pakkiI18n.tsx._pakki.clicksCount({ count: formatPakkiNumber(saveData.clicked) })),
						),
					),
		),
	);
}
