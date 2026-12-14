/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useState } from 'react';
import { host as configHost, url as localUrl } from '@@/js/config.js';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { usePakkiStoreValue } from '../../core/settings-context.js';
import { pakkiSuccess } from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import styles from '../community/pakki-community.module.scss';
import type * as Misskey from 'misskey-js';
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';

export type PakkiAdPreviewItem = Misskey.entities.MetaLite['ads'][number] & {
	place?: 'square' | 'horizontal' | 'horizontal-big' | string;
};

const EMPTY_MUTED_ADS: string[] = [];

function resolvePlaceImgStyle(place?: string): CSSProperties | undefined {
	switch (place) {
		case 'horizontal-big':
			return { maxWidth: 'min(600px, 100%)', maxHeight: '160px' };
		case 'horizontal':
			return { maxWidth: 'min(480px, 100%)', maxHeight: '100px' };
		case 'square':
			return { maxWidth: 'min(300px, 100%)', maxHeight: '300px' };
		default:
			return undefined;
	}
}

export function PakkiAdPreviewCard({
	ad,
	previewOnly = false,
	className,
}: {
	ad: PakkiAdPreviewItem;
	previewOnly?: boolean;
	className?: string;
}) {
	const bridge = useOptionalPakkiBridge();
	const [mutedAds, setMutedAds] = usePakkiStoreValue<string[]>('mutedAds', EMPTY_MUTED_ADS);
	const [showMenu, setShowMenu] = useState(false);

	const isSelf = ad.url.startsWith(localUrl);
	const relativePath = isSelf ? ad.url.substring(localUrl.length) || '/' : ad.url;
	const imgStyle = resolvePlaceImgStyle(ad.place);

	const handleToggleMenu = useCallback((ev: ReactMouseEvent<HTMLButtonElement>) => {
		ev.preventDefault();
		ev.stopPropagation();
		setShowMenu((prev) => !prev);
	}, []);

	const handleReduceFrequency = useCallback(async () => {
		if (!mutedAds.includes(ad.id)) {
			await setMutedAds([...mutedAds, ad.id]);
		}
		await pakkiSuccess();
		setShowMenu(false);
	}, [ad.id, mutedAds, setMutedAds]);

	if (showMenu && !previewOnly) {
		return h('div', { className: cx(styles.adMenu, className), 'data-pakki-ad-menu': ad.id },
			h('div', null, pakkiI18n.tsx._pakki.adsByHost({ host: configHost })),
			ad.ratio !== 0 && h(PakkiButton, {
				className: styles.adMenuButton,
				onClick: () => {
					void handleReduceFrequency();
				},
			}, pakkiI18n.ts._ad.reduceFrequencyOfThisAd),
			h('button', {
				type: 'button',
				className: '_textButton',
				onClick: () => setShowMenu(false),
			}, pakkiI18n.ts._ad.back),
		);
	}

	return h('div', { className: cx(styles.adBox, className), 'data-pakki-ad': ad.id || 'preview' },
		h('a', {
			href: isSelf ? relativePath : (ad.url || '#'),
			rel: isSelf ? undefined : 'nofollow noopener',
			target: isSelf ? undefined : '_blank',
			className: styles.adLink,
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
				if (previewOnly) {
					ev.preventDefault();
					return;
				}
				if (isSelf && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0 && bridge) {
					ev.preventDefault();
					bridge.actions.navigate(relativePath);
				}
			},
		},
		ad.imageUrl && h('img', { src: ad.imageUrl, alt: '', className: styles.adImg, style: imgStyle }),
		!previewOnly && h('button', {
			type: 'button',
			className: cx('_button', styles.adInfoBtn),
			'aria-label': pakkiI18n.ts.info,
			onClick: handleToggleMenu,
		}, h('i', { className: 'ti ti-info-circle', 'aria-hidden': true })),
		),
	);
}
