/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import '@@/js/recap/recap-cover.css';
import '@@/js/recap/recap-stage.css';
import { mountRecapStage } from '@@/js/recap/recap-stage.js';
import type { ActiveEventTabConfig } from '@@/js/events/event-tab.js';
import type { RecapAvailability, RecapData, RecapShowResponse } from '@@/js/recap/types.js';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { h } from '../../shell/h.js';
import type { ReactNode } from 'react';

export type PakkiRecapCoverProps = {
	eventTab: ActiveEventTabConfig;
	active: boolean;
	onReady?: () => void;
};

export function PakkiRecapCover({ eventTab, active, onReady }: PakkiRecapCoverProps): ReactNode {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const rawRingId = useId();
	const ringId = `pakki-recap-ring-${rawRingId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

	const parsedYear = Number(eventTab.id.replace(/^recap-/, ''));
	const initialYear = Number.isInteger(parsedYear) && parsedYear >= 2015 ? parsedYear : new Date().getFullYear();

	const [availableYears, setAvailableYears] = useState<number[]>(() => [initialYear]);
	const [selectedYear, setSelectedYear] = useState<number>(() => initialYear);
	const [recapData, setRecapData] = useState<RecapData | null>(null);
	const [loading, setLoading] = useState(false);
	const [loadError, setLoadError] = useState(false);
	const [fullscreenData, setFullscreenData] = useState<RecapData | null>(null);

	const availabilityLoadedRef = useRef(false);
	const hostElRef = useRef<HTMLDivElement | null>(null);
	const stageRef = useRef<{ destroy: () => void } | null>(null);
	const pushedHistoryRef = useRef(false);

	useEffect(() => {
		onReady?.();
	}, [onReady]);

	const logoUrl = useMemo(() => {
		const icon = snapshot?.instanceIconUrl;
		return icon && icon !== '/favicon.ico' ? icon : '/static-assets/icons/512.png';
	}, [snapshot?.instanceIconUrl]);

	const companionDays = recapData?.companionDays ?? null;

	const fetchRecap = useCallback(async (year: number): Promise<RecapData | null> => {
		setLoading(true);
		setLoadError(false);
		try {
			const tzOffsetMinutes = -new Date().getTimezoneOffset();
			const res = await pakkiApi<RecapShowResponse>('i/recap/show', {
				year,
				tzOffsetMinutes,
			});
			if (res.status === 'ready' && res.recap) {
				setRecapData(res.recap);
				return res.recap;
			}
			setLoadError(true);
			return null;
		} catch {
			setLoadError(true);
			return null;
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (!active) return;
		if (!availabilityLoadedRef.current) {
			availabilityLoadedRef.current = true;
			void pakkiApi<RecapAvailability>('i/recap/available', {}).then((res) => {
				if (res.years.length > 0) {
					setAvailableYears(res.years);
					if (!res.years.includes(selectedYear) && res.defaultYear != null) {
						setSelectedYear(res.defaultYear);
					}
				}
			}).catch(() => undefined);
		}
		if (!recapData && !loading && !loadError) {
			void fetchRecap(selectedYear);
		}
	}, [active, fetchRecap, loadError, loading, recapData, selectedYear]);

	const closeFullscreen = useCallback((popHistory = true) => {
		if (stageRef.current) {
			stageRef.current.destroy();
			stageRef.current = null;
		}
		setFullscreenData(null);
		if (popHistory && pushedHistoryRef.current) {
			pushedHistoryRef.current = false;
			window.history.back();
		}
	}, []);

	useEffect(() => {
		if (!fullscreenData || !hostElRef.current) return undefined;

		const onPopState = () => {
			pushedHistoryRef.current = false;
			closeFullscreen(false);
		};
		try {
			window.history.pushState({ ...(window.history.state ?? {}), pariRecapOpen: true }, '');
			pushedHistoryRef.current = true;
			window.addEventListener('popstate', onPopState);
		} catch {
			pushedHistoryRef.current = false;
		}

		stageRef.current = mountRecapStage(hostElRef.current, {
			data: fullscreenData,
			logoUrl,
			onShare: async ({ blob, filename, altText, text }) => {
				if (!bridge) return;
				const file = new File([blob], filename, { type: 'image/png' });
				const uploadedList = await bridge.actions.uploadFiles([file]);
				const uploaded = uploadedList[0];
				if (uploaded) {
					await pakkiApi('drive/files/update', { fileId: uploaded.id, comment: altText }).catch(() => undefined);
					await bridge.actions.openCompose({
						initialText: text,
						initialFiles: [uploaded],
					});
				} else {
					await bridge.actions.openCompose({ initialText: text });
				}
			},
			onExit: () => closeFullscreen(true),
		});

		return () => {
			window.removeEventListener('popstate', onPopState);
			if (stageRef.current) {
				stageRef.current.destroy();
				stageRef.current = null;
			}
		};
	}, [bridge, closeFullscreen, fullscreenData, logoUrl]);

	const handleEnter = useCallback(async () => {
		const data = recapData ?? await fetchRecap(selectedYear);
		if (!data) return;
		setFullscreenData(data);
	}, [fetchRecap, recapData, selectedYear]);

	const handleSelectYear = useCallback((year: number) => {
		if (year === selectedYear) return;
		setSelectedYear(year);
		setRecapData(null);
		setLoadError(false);
		void fetchRecap(year);
	}, [fetchRecap, selectedYear]);

	const user = snapshot?.user;

	return h('div', { className: 'pari-recap-cover-wrap' },
		h('section', {
			className: 'pari-recap-cover-card',
			'aria-label': pakkiI18n.tsx._recap.tabTitle({ year: selectedYear }),
		},
		h('div', { className: 'pari-recap-cover-logo-box', 'aria-hidden': true },
			h('svg', { className: 'pari-recap-cover-ring', viewBox: '0 0 280 280' },
				h('defs', null,
					h('path', { id: ringId, d: 'M 140,140 m -116,0 a 116,116 0 1,1 232,0 a 116,116 0 1,1 -232,0' }),
				),
				h('text', null,
					h('textPath', { href: `#${ringId}`, startOffset: '0%' },
						`PARI CAFE · ${selectedYear} ANNUAL ROAST · PARI CAFE ${selectedYear} · YEAR IN REVIEW · `,
					),
				),
			),
			h('div', { className: 'pari-recap-cover-halo' }),
			h('img', { src: logoUrl, alt: '', className: 'pari-recap-cover-logo' }),
		),
		h('h2', { className: 'pari-recap-cover-title' },
			h('span', null, 'Pari Cafe'),
			h('span', { className: 'pari-recap-cover-year' }, String(selectedYear)),
		),
		user && h('div', { className: 'pari-recap-cover-user' },
			user.avatarUrl && h('img', { src: user.avatarUrl, alt: '', className: 'pari-recap-cover-avatar' }),
			h('span', null,
				h('strong', null, user.name || user.username),
				` · @${user.username}`,
			),
		),
		h('p', { className: 'pari-recap-cover-lead' },
			companionDays != null
				? pakkiI18n.tsx._recap.coverLead({ days: companionDays, year: selectedYear })
				: pakkiI18n.tsx._recap.tabTitle({ year: selectedYear }),
		),
		loadError && h('p', { className: 'pari-recap-cover-error' }, pakkiI18n.ts._recap.loadFailed),
		h('button', {
			type: 'button',
			className: 'pari-recap-cover-cta',
			disabled: loading,
			onClick: () => { void handleEnter(); },
		},
		loading
			? pakkiI18n.tsx._recap.loading({ year: selectedYear })
			: loadError
				? pakkiI18n.ts._recap.retry
				: `${pakkiI18n.tsx._recap.enterButton({ year: selectedYear })} →`,
		),
		availableYears.length > 1 && h('div', { className: 'pari-recap-cover-years', role: 'tablist' },
			availableYears.map((y) => h('button', {
				key: y,
				type: 'button',
				className: `pari-recap-cover-year-btn${y === selectedYear ? ' active' : ''}`,
				onClick: () => handleSelectYear(y),
			}, String(y))),
		),
		),
		fullscreenData && typeof window !== 'undefined' && createPortal(
			h('div', { ref: hostElRef }),
			window.document.body,
		),
	);
}
