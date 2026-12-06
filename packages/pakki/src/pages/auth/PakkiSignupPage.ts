/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import type { PakkiModalWindowHandle } from '../../overlays/PakkiModalWindow.js';
import { PakkiModalWindow } from '../../overlays/PakkiModalWindow.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { PakkiSigninForm } from './PakkiSigninForm.js';
import { PakkiSignupFlow } from './PakkiSignupFlow.js';
import styles from './pakki-auth.module.scss';

export type PakkiSignupPageProps = {
	initialInvitationCode?: string;
	query?: URLSearchParams;
};

export function PakkiSignupPage({
	initialInvitationCode,
	query,
}: PakkiSignupPageProps) {
	const bridge = useOptionalPakkiBridge();
	const [pendingCompleted, setPendingCompleted] = useState(false);
	const [signinModalOpen, setSigninModalOpen] = useState(false);
	const signinModalRef = useRef<PakkiModalWindowHandle | null>(null);

	usePakkiPageMetadata({
		title: pakkiI18n.ts.signup,
		icon: 'ti ti-user-plus',
	});

	const resolvedInviteCode = useMemo(() => {
		if (initialInvitationCode != null) return initialInvitationCode.trim();
		const params = query ?? (typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null);
		return (params?.get('code') ?? params?.get('invite') ?? '').trim();
	}, [initialInvitationCode, query]);

	const goHome = useCallback(() => {
		window.location.href = '/';
	}, []);

	const handleOpenSignin = useCallback(() => {
		if (bridge?.actions.openSigninWithDone) {
			void bridge.actions.openSigninWithDone(async (res) => {
				await bridge.actions.loginWithToken?.(res.i, '/');
			});
			return;
		}
		setSigninModalOpen(true);
	}, [bridge]);

	return h('div', {
		className: styles.pageShell,
		'data-pakki-auth-page': 'signup',
	},
	h('div', { className: cx(styles.authCard, styles.authCardWide) },
		h(PakkiSignupFlow, {
			autoSet: true,
			redirectAfterLogin: '/',
			initialInvitationCode: resolvedInviteCode,
			onCancelRules: goHome,
			onEmailPending: () => setPendingCompleted(true),
			onApprovalPending: () => setPendingCompleted(true),
		}),
		pendingCompleted
			? h('div', { className: styles.cardFooter },
				h(PakkiButton, {
					type: 'a',
					href: '/',
					primary: true,
					gradate: true,
					rounded: true,
				}, pakkiI18n.ts._signup.backToHome),
			)
			: h('div', { className: styles.cardFooter },
				h('a', { href: '/', className: '_link' }, pakkiI18n.ts._signup.backToHome),
				h('button', {
					type: 'button',
					className: '_textButton',
					'data-testid': 'signup-signin-instead',
					onClick: handleOpenSignin,
				}, pakkiI18n.ts.login),
			),
	),
	signinModalOpen && h(PakkiModalWindow, {
		ref: signinModalRef,
		width: 440,
		height: 520,
		header: pakkiI18n.ts.login,
		onClose: () => signinModalRef.current?.close(),
		onClosed: () => setSigninModalOpen(false),
	},
	h('div', { className: styles.cardBody },
		h(PakkiSigninForm, {
			autoSet: false,
			onLogin: async (res) => {
				await bridge?.actions.loginWithToken?.(res.i, '/');
			},
		}),
	),
	),
	);
}
