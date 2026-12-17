/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useState } from 'react';
import { pakkiApiGet } from '../../core/api-client.js';
import { usePakkiMfmContext } from '../../mfm/mfm-context.js';
import { cx, h } from '../../shell/h.js';
import styles from '../community/pakki-community.module.scss';
import { PakkiMiniChart } from './PakkiMiniChart.js';
import type * as Misskey from 'misskey-js';

export function getPakkiInstanceStatusText(
	instance: Misskey.entities.FederationInstance,
	detailed = false,
): string {
	if (detailed) {
		switch (instance.suspensionState) {
			case 'manuallySuspended':
				return 'Manually Suspended';
			case 'goneSuspended':
				return 'Automatically Suspended (Gone)';
			case 'autoSuspendedForNotResponding':
				return 'Automatically Suspended (Not Responding)';
			default:
				break;
		}
		if (instance.isSuspended) return 'Suspended';
		if (instance.isBlocked) return 'Blocked';
		if (instance.isSilenced) return 'Silenced';
		if (instance.isNotResponding) return 'Error';
		return 'Alive';
	}
	if (instance.isSuspended) return 'Suspended';
	if (instance.isBlocked) return 'Blocked';
	if (instance.isSilenced) return 'Silenced';
	if (instance.isNotResponding) return 'Error';
	return 'Alive';
}

export type PakkiInstanceCardMiniProps = {
	instance: Misskey.entities.FederationInstance;
	className?: string;
};

export function PakkiInstanceCardMini({ instance, className }: PakkiInstanceCardMiniProps) {
	const mfmCtx = usePakkiMfmContext();
	const [chartValues, setChartValues] = useState<number[] | null>(null);

	useEffect(() => {
		let cancelled = false;
		void pakkiApiGet<Misskey.entities.ChartsInstanceResponse>('charts/instance', {
			host: instance.host,
			limit: 17,
			span: 'day',
		}).then((res) => {
			if (cancelled) return;
			const received = Array.isArray(res?.requests?.received) ? res.requests.received.slice(1) : [];
			setChartValues(received);
		}).catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [instance.host]);

	const iconSrc = useMemo(() => {
		if (instance.iconUrl) {
			return mfmCtx?.getProxiedImageUrl ? mfmCtx.getProxiedImageUrl(instance.iconUrl, 'preview') : instance.iconUrl;
		}
		if (instance.faviconUrl) {
			return mfmCtx?.getProxiedImageUrl ? mfmCtx.getProxiedImageUrl(instance.faviconUrl, 'preview') : instance.faviconUrl;
		}
		return '/client-assets/dummy.png';
	}, [instance.faviconUrl, instance.iconUrl, mfmCtx]);

	return h('div', {
		className: cx(
			styles.instanceCard,
			instance.isNotResponding && styles.instanceCardYellow,
			instance.isBlocked && styles.instanceCardRed,
			instance.isSuspended && styles.instanceCardGray,
			instance.isSilenced && styles.instanceCardBlue,
			className,
		),
		'data-pakki-instance-card': instance.host,
	},
	h('img', {
		src: iconSrc,
		alt: '',
		loading: 'lazy',
		className: styles.instanceCardIcon,
	}),
	h('div', { className: styles.instanceCardBody },
		h('span', { className: styles.instanceCardHost }, instance.name ?? instance.host),
		h('span', { className: cx('_monospace', styles.instanceCardSub) },
			h('b', null, instance.host),
			` / ${instance.softwareName || '?'} ${instance.softwareVersion ?? ''}`,
		),
	),
	chartValues && h(PakkiMiniChart, {
		src: chartValues,
		className: styles.instanceCardChart,
	}),
	);
}
