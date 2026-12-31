/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useState } from 'react';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { pakkiApiWithDialog } from '../../overlays/PakkiOverlayHost.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { PakkiForgotPasswordForm } from './PakkiForgotPasswordForm.js';
import styles from './pakki-auth.module.scss';
import type { PakkiApiDialogCustomErrors } from '../../overlays/PakkiOverlayHost.js';
import type { FormEvent } from 'react';

export type PakkiResetPasswordPageProps = {
	token?: string | null;
};

function getResetPasswordErrors(): PakkiApiDialogCustomErrors {
	return {
		'64b6f368-7a7e-4e92-9218-3c816f170174': {
			title: pakkiI18n.ts.somethingHappened,
			text: pakkiI18n.ts._forgotPassword.invalidToken,
		},
		'8c54607b-4f9e-49b0-a824-d48c01494a1f': {
			title: pakkiI18n.ts.somethingHappened,
			text: pakkiI18n.ts._forgotPassword.expiredToken,
		},
	};
}

export function PakkiResetPasswordPage({ token }: PakkiResetPasswordPageProps) {
	const bridge = useOptionalPakkiBridge();
	const [password, setPassword] = useState('');
	const [submitting, setSubmitting] = useState(false);

	usePakkiPageMetadata({
		title: pakkiI18n.ts.resetPassword,
		icon: 'ti ti-lock',
	});

	const goHome = useCallback(() => {
		if (bridge) {
			bridge.actions.navigate('/');
		} else {
			window.location.href = '/';
		}
	}, [bridge]);

	const handleSubmitNewPassword = useCallback(async (ev: FormEvent<HTMLFormElement>) => {
		ev.preventDefault();
		if (!token || submitting) return;
		setSubmitting(true);
		try {
			await pakkiApiWithDialog('reset-password', {
				token,
				password,
			}, getResetPasswordErrors());
			goHome();
		} catch {
		} finally {
			setSubmitting(false);
		}
	}, [goHome, password, submitting, token]);

	return h('div', {
		className: styles.pageShell,
		'data-pakki-auth-page': 'reset-password',
	},
	h('div', { className: styles.authCard },
		h('div', { className: styles.cardBanner },
			h('i', { className: 'ti ti-lock', 'aria-hidden': true }),
			h('span', { className: styles.cardBannerTitle }, pakkiI18n.ts.resetPassword),
		),
		h('div', { className: styles.cardBody },
			token
				? h('form', {
					className: styles.formStack,
					'data-testid': 'reset-password-form',
					onSubmit: handleSubmitNewPassword,
				},
				h(PakkiInput, {
					value: password,
					onChange: (next) => setPassword(String(next ?? '')),
					type: 'password',
					withPasswordToggle: true,
					autocomplete: 'new-password',
					required: true,
					autofocus: true,
					label: pakkiI18n.ts.newPassword,
					prefix: h('i', { className: 'ti ti-lock', 'aria-hidden': true }),
				}),
				h('div', { className: styles.centerRow },
					h(PakkiButton, {
						type: 'submit',
						primary: true,
						rounded: true,
						disabled: submitting || password.length === 0,
						dataTestId: 'reset-password-submit',
					}, pakkiI18n.ts.save),
				),
				)
				: h(PakkiForgotPasswordForm, {
					onDone: goHome,
				}),
		),
		h('div', { className: styles.cardFooter },
			h(PakkiButton, {
				transparent: true,
				small: true,
				rounded: true,
				onClick: goHome,
			}, pakkiI18n.ts._signup.backToHome),
		),
	),
	);
}
