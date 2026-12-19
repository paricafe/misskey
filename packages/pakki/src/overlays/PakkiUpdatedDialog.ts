/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
	getPwaInstallState,
	subscribePwaInstallState,
	triggerNativePwaInstall,
} from '@@/js/pwa-install.js';
import { requestPwaHandoffAndNavigate } from '@@/js/pwa-handoff.js';
import type { PwaInstallMode, PwaInstallState } from '@@/js/pwa-install.js';
import { h } from '../shell/h.js';
import { PakkiSparkle } from '../mfm/PakkiMfmLeafNodes.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import { pakkiToast } from './PakkiOverlayHost.js';
import { PakkiModal } from './PakkiModal.js';
import styles from './pakki-updated-dialog.module.scss';
import type { PakkiModalHandle } from './PakkiModal.js';
import { i18n, resolveActiveLang } from '@/runtime/i18n.js';
import { getAccount } from '@/runtime/session.js';
import { triggerConfetti } from '@/runtime/confetti.js';

function resolveGuideText(mode: PwaInstallMode): string {
	switch (mode) {
		case 'ios-safari':
			return i18n.ts._pwaInstall.iosSafariGuide;
		case 'ios-other':
			return i18n.ts._pwaInstall.iosOtherGuide;
		case 'in-app-browser':
			return i18n.ts._pwaInstall.inAppBrowserGuide;
		default:
			return i18n.ts._pwaInstall.androidManualGuide;
	}
}

export function PakkiUpdatedDialog({
	version,
	onClosed,
}: {
	version: string;
	onClosed?: () => void;
}) {
	const modalRef = useRef<PakkiModalHandle | null>(null);
	const [installState, setInstallState] = useState<PwaInstallState>(() => getPwaInstallState());
	const [showingGuide, setShowingGuide] = useState(false);
	const [installing, setInstalling] = useState(false);

	const isBeta = version.includes('-beta') || version.includes('-alpha') || version.includes('-rc');

	useEffect(() => {
		triggerConfetti({ duration: 3000 });
		return subscribePwaInstallState((next) => {
			setInstallState(next);
			if (!next.showInstallButton) {
				setShowingGuide(false);
			}
		});
	}, []);

	const handleClose = useCallback(() => {
		modalRef.current?.close();
	}, []);

	const handleInstallClick = useCallback(async () => {
		if (installing) return;
		if (installState.mode === 'native') {
			setInstalling(true);
			try {
				const outcome = await triggerNativePwaInstall();
				if (outcome === 'accepted') {
					pakkiToast(i18n.ts._pwaInstall.installedSuccess, 3000);
					setShowingGuide(false);
					return;
				}
				if (outcome === 'dismissed') return;
				const token = getAccount()?.token;
				if (token) {
					const navigated = await requestPwaHandoffAndNavigate({
						token,
						ui: 'pakki',
						lang: resolveActiveLang(),
					});
					if (navigated) return;
				}
				setShowingGuide(true);
			} finally {
				setInstalling(false);
			}
			return;
		}
		if (installState.mode === 'ios-safari' || installState.mode === 'android-manual') {
			const token = getAccount()?.token;
			if (token) {
				setInstalling(true);
				try {
					const navigated = await requestPwaHandoffAndNavigate({
						token,
						ui: 'pakki',
						lang: resolveActiveLang(),
					});
					if (navigated) return;
				} finally {
					setInstalling(false);
				}
			}
		}
		setShowingGuide((prev) => !prev);
	}, [installState.mode, installing]);

	const handleCopyUrl = useCallback(async () => {
		try {
			await navigator.clipboard.writeText(window.location.href);
			pakkiToast(i18n.ts._pwaInstall.urlCopied, 2500);
		} catch (err) {
			console.warn('[pakki] Failed to copy URL:', err);
		}
	}, []);

	const showCopyUrl = installState.mode === 'in-app-browser' || installState.mode === 'ios-other';

	return h(PakkiModal, {
		ref: modalRef,
		preferType: 'dialog',
		zPriority: 'middle',
		onClick: handleClose,
		onClosed,
	},
	h('div', {
		className: styles.root,
		role: 'dialog',
		'aria-modal': true,
		onClick: (ev) => ev.stopPropagation(),
	},
	h('div', { className: styles.title },
		h(PakkiSparkle, {}, i18n.ts.misskeyUpdated),
	),
	h('div', { className: styles.version }, `✨${version}🚀`),
	isBeta ? h('div', { className: styles.beta }, i18n.ts.thankYouForTestingBeta) : null,
	showingGuide && installState.showInstallButton
		? h('div', { className: styles.guide },
			h('div', { className: styles.guideTitle },
				h('i', { className: 'ti ti-device-mobile-plus', 'aria-hidden': true }),
				h('span', null, i18n.ts._pwaInstall.installGuideTitle),
			),
			h('p', { className: styles.guideBody }, resolveGuideText(installState.mode)),
			showCopyUrl
				? h('div', { className: styles.guideActions },
					h(PakkiButton, {
						small: true,
						full: true,
						onClick: () => { void handleCopyUrl(); },
					},
					h('span', { className: styles.btnInner },
						h('i', { className: 'ti ti-copy', 'aria-hidden': true }),
						h('span', null, i18n.ts._pwaInstall.copyUrl),
					)),
				)
				: null,
		)
		: null,
	h('div', { className: styles.actions },
		installState.showInstallButton
			? h(PakkiButton, {
				className: styles.installBtn,
				gradate: true,
				small: true,
				wait: installing,
				onClick: () => { void handleInstallClick(); },
			},
			h('span', { className: styles.btnInner },
				h('i', { className: 'ti ti-device-mobile-plus', 'aria-hidden': true }),
				h('span', null, i18n.ts._pwaInstall.installToHomeScreen),
			))
			: null,
		h(PakkiButton, {
			primary: true,
			full: true,
			onClick: handleClose,
		}, i18n.ts.gotIt),
	)));
}
