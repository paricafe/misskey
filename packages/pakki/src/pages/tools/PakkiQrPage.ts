/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { userName } from '@@/js/user.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { useOptionalPakkiSettingsBridge, usePakkiAccountDetails } from '../../core/settings-context.js';
import { resolveMfmLocalHost, resolveMfmLocalUrl, usePakkiMfmContext } from '../../mfm/mfm-context.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { cx, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiCondensedLine } from '../../ui/PakkiCondensedLine.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { usePakkiInstanceMeta } from '../shared/use-pakki-instance-meta.js';
import { PakkiQrReadPanel } from './PakkiQrReadPanel.js';
import { sanitizeQrSvgIntoHost } from './tools-helpers.js';
import styles from './pakki-tools.module.scss';
import type { PakkiTab } from '../../ui/PakkiTabs.js';

export type PakkiQrTab = 'show' | 'read';

export type PakkiQrPageProps = {
	initialTab?: PakkiQrTab;
	onNavigate?: (path: string) => void;
};

const TILT_THRESHOLD_BETA = -3;

type DeviceMotionWithPermission = {
	requestPermission?: () => Promise<'granted' | 'denied' | string>;
};

function getDeviceMotionPermissionFn(): (() => Promise<string>) | null {
	if (typeof window === 'undefined') return null;
	const dme = (window as { DeviceMotionEvent?: DeviceMotionWithPermission }).DeviceMotionEvent;
	return dme && typeof dme.requestPermission === 'function' ? dme.requestPermission.bind(dme) : null;
}

function PakkiQrShowPanel() {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const settings = useOptionalPakkiSettingsBridge();
	const account = usePakkiAccountDetails();
	const mfmCtx = usePakkiMfmContext();
	const { meta } = usePakkiInstanceMeta();

	const currentUser = account ?? snapshot?.user ?? null;
	const localUrl = resolveMfmLocalUrl(mfmCtx).replace(/\/+$/, '');
	const localHost = snapshot?.localHost ?? resolveMfmLocalHost(mfmCtx);
	const themeColor = meta?.themeColor ?? mfmCtx?.localInstance?.themeColor ?? undefined;

	const qrHostRef = useRef<HTMLDivElement | null>(null);
	const [qrSvg, setQrSvg] = useState<string | null>('');
	const [qrAttempt, setQrAttempt] = useState(0);
	const [orientationFlip, setOrientationFlip] = useState(false);
	const [manualFlip, setManualFlip] = useState(false);
	const [motionPermissionGranted, setMotionPermissionGranted] = useState(
		() => getDeviceMotionPermissionFn() == null,
	);

	const deviceMotionPermissionNeeded = getDeviceMotionPermissionFn() != null && !motionPermissionGranted;
	const isFlipped = orientationFlip !== manualFlip;

	const qrTargetUrl = useMemo(() => {
		if (!currentUser) return '';
		return currentUser.id
			? `${localUrl}/users/${currentUser.id}`
			: `${localUrl}/@${currentUser.username}`;
	}, [currentUser, localUrl]);

	const renderQrCodeSvg = settings?.renderQrCodeSvg;

	useEffect(() => {
		if (!qrTargetUrl || !renderQrCodeSvg) {
			setQrSvg('');
			return undefined;
		}
		let cancelled = false;
		void renderQrCodeSvg(qrTargetUrl, {
			size: 600,
			margin: 3,
			themeColor,
			logo: {
				useInstanceIcon: true,
				size: 0.25,
				margin: 16,
			},
		}).then((svg) => {
			if (!cancelled) {
				setQrSvg(svg);
			}
		}).catch(() => {
			if (!cancelled) {
				setQrSvg(null);
			}
		});
		return () => {
			cancelled = true;
		};
	}, [qrTargetUrl, renderQrCodeSvg, themeColor, qrAttempt]);

	useLayoutEffect(() => {
		if (!qrHostRef.current) return;
		sanitizeQrSvgIntoHost(qrHostRef.current, qrSvg ?? '');
	}, [qrSvg]);

	useEffect(() => {
		if (typeof window === 'undefined' || !motionPermissionGranted) return undefined;
		const onOrientationChange = (event: DeviceOrientationEvent) => {
			const isUpsideDown = event.beta != null ? event.beta < TILT_THRESHOLD_BETA : false;
			setOrientationFlip(isUpsideDown);
		};
		window.addEventListener('deviceorientation', onOrientationChange);
		return () => {
			window.removeEventListener('deviceorientation', onOrientationChange);
		};
	}, [motionPermissionGranted]);

	const handleRequestDeviceMotion = useCallback(async () => {
		const requestPermission = getDeviceMotionPermissionFn();
		if (!requestPermission) return;
		try {
			const response = await requestPermission();
			if (response === 'granted') {
				setMotionPermissionGranted(true);
			}
		} catch {
		}
	}, []);

	const acctText = currentUser ? `@${currentUser.username}@${localHost}` : '';
	const shareData = useMemo(() => {
		if (!currentUser) return null;
		const displayName = userName({
			name: currentUser.name,
			username: currentUser.username,
		} as Parameters<typeof userName>[0]);
		const profileUrl = `${localUrl}/@${currentUser.username}`;
		return {
			title: pakkiI18n.tsx._qr.shareTitle({ name: displayName, acct: acctText }),
			text: pakkiI18n.ts._qr.shareText,
			url: profileUrl,
		};
	}, [acctText, currentUser]);

	const canShare = useMemo(() => {
		if (!shareData || typeof window === 'undefined') return false;
		const nav = window.navigator;
		if (!nav || typeof nav.share !== 'function') return false;
		if (typeof nav.canShare === 'function') {
			return nav.canShare(shareData);
		}
		return true;
	}, [shareData]);

	const handleShare = useCallback(() => {
		if (!canShare || !shareData || typeof window === 'undefined') return;
		void window.navigator.share(shareData).catch(() => {});
	}, [canShare, shareData]);

	if (!currentUser) {
		return h('div', { className: styles.qrShowRoot },
			h(PakkiInfo, { warn: true }, pakkiI18n.ts.signinRequired),
			bridge?.actions.openSignin && h(PakkiButton, {
				primary: true,
				rounded: true,
				onClick: () => {
					void bridge.actions.openSignin();
				},
			}, pakkiI18n.ts.login),
		);
	}

	const flipClass = cx(styles.qrFlipTarget, isFlipped && styles.qrFlipped);

	return h('div', { className: styles.qrShowRoot, 'data-pakki-qr-show': 'true' },
		h('div', {
			className: cx(styles.qrCodeBox, flipClass, canShare && styles.qrCodeClickable),
			'data-pakki-qr-flipped': isFlipped ? 'true' : 'false',
			onClick: canShare ? handleShare : undefined,
		},
		qrSvg
			? h('div', { ref: qrHostRef, 'data-pakki-qr-svg': 'true' })
			: h('div', { className: styles.qrFallbackCard, 'data-pakki-qr-fallback': 'true' },
				h('i', { className: 'ti ti-qrcode', style: { fontSize: '42px' }, 'aria-hidden': true }),
				h('span', { className: cx('_monospace', styles.qrFallbackUrl) }, qrTargetUrl),
			),
		),

		qrSvg === null && h(PakkiButton, {
			rounded: true,
			onClick: () => {
				setQrSvg('');
				setQrAttempt((n) => n + 1);
			},
		}, pakkiI18n.ts.retry),

		h('div', { className: cx(styles.qrUserCard, flipClass) },
			h(PakkiAvatar, {
				className: styles.qrAvatar,
				user: currentUser,
				indicator: false,
			}),
			h('div', { className: styles.qrDisplayName },
				h(PakkiCondensedLine, { minScale: 2 / 3 },
					h(PakkiUserName, {
						user: {
							id: currentUser.id ?? '',
							username: currentUser.username,
							name: currentUser.name,
							host: null,
							avatarUrl: currentUser.avatarUrl,
							avatarBlurhash: null,
							avatarDecorations: [],
							emojis: {},
							onlineStatus: 'unknown',
						},
						nowrap: true,
					}),
				),
			),
			h('div', { className: styles.qrAcct },
				h(PakkiCondensedLine, { minScale: 2 / 3 }, acctText),
			),
		),

		h('div', { className: styles.centerActions },
			canShare && h(PakkiButton, {
				primary: true,
				rounded: true,
				dataTestId: 'qr-share-button',
				onClick: handleShare,
			}, h('i', { className: 'ti ti-share', 'aria-hidden': true }), ' ', pakkiI18n.ts.share),
			h(PakkiButton, {
				rounded: true,
				active: isFlipped,
				dataTestId: 'qr-flip-toggle',
				onClick: () => setManualFlip((prev) => !prev),
			}, h('i', { className: 'ti ti-flip-vertical', 'aria-hidden': true }), ' ', pakkiI18n.ts.flip),
			deviceMotionPermissionNeeded && h(PakkiButton, {
				rounded: true,
				dataTestId: 'qr-motion-permission',
				onClick: () => {
					void handleRequestDeviceMotion();
				},
			}, h('i', { className: 'ti ti-device-mobile-rotated', 'aria-hidden': true })),
		),

		deviceMotionPermissionNeeded
			? h('button', {
				type: 'button',
				className: cx(styles.qrLogoButton, flipClass),
				onClick: () => {
					void handleRequestDeviceMotion();
				},
			}, h('img', {
				className: styles.qrLogo,
				src: '/client-assets/misskey.svg',
				alt: pakkiI18n.ts._pakki.misskeyLogoAlt,
			}))
			: h('img', {
				className: cx(styles.qrLogo, flipClass),
				src: '/client-assets/misskey.svg',
				alt: pakkiI18n.ts._pakki.misskeyLogoAlt,
			}),
	);
}

export function PakkiQrPage({
	initialTab = 'show',
	onNavigate,
}: PakkiQrPageProps) {
	const [tab, setTab] = useState<PakkiQrTab>(initialTab);

	useEffect(() => {
		setTab(initialTab);
	}, [initialTab]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.qr,
		icon: 'ti ti-qrcode',
	}), []);
	usePakkiPageMetadata(metadata);

	const headerTabs = useMemo<readonly PakkiTab<PakkiQrTab>[]>(() => [
		{ key: 'show', title: pakkiI18n.ts._qr.showTabTitle, icon: 'ti ti-qrcode' },
		{ key: 'read', title: pakkiI18n.ts._qr.readTabTitle, icon: 'ti ti-scan' },
	], []);

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: headerTabs,
		tab,
		actions: [],
		swipable: false,
		onTabChange: (next) => setTab(next as PakkiQrTab),
	},
	h('div', { className: styles.qrRoot, 'data-pakki-page': 'qr' },
		h('div', {
			className: cx('_spacer', styles.pageSpacer),
			style: { ['--MI_SPACER-w' as string]: '800px' },
		},
		tab === 'show'
			? h(PakkiQrShowPanel)
			: h(PakkiQrReadPanel, { onNavigate }),
		),
		tab === 'show' && h('div', { className: styles.polkadots, 'aria-hidden': true }),
	),
	);
}
