/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { pakkiAlert } from '../../overlays/PakkiOverlayHost.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { extractApiErrorCode, resolveSignupErrorText } from './auth-helpers.js';
import styles from './pakki-auth.module.scss';
import type * as Misskey from 'misskey-js';
import type { FormEvent } from 'react';

export type PakkiSignupCompletePageProps = {
	code: string;
};

export function PakkiSignupCompletePage({ code }: PakkiSignupCompletePageProps) {
	const bridge = useOptionalPakkiBridge();
	const [submitting, setSubmitting] = useState(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);

	usePakkiPageMetadata({
		title: pakkiI18n.ts._signup.completeRegistration,
		icon: 'ti ti-user-check',
	});

	const handleSubmit = useCallback(async (ev: FormEvent<HTMLFormElement>) => {
		ev.preventDefault();
		if (submitting) return;
		setSubmitting(true);
		setErrorMessage(null);

		try {
			const res = await pakkiApi<Misskey.entities.SignupPendingResponse>('signup-pending', { code });
			if (res.pendingApproval) {
				setSubmitting(false);
				await pakkiAlert({
					type: 'success',
					title: pakkiI18n.ts._signup.almostThere,
					text: pakkiI18n.ts._signup.approvalPending,
				});
				window.location.href = '/';
				return;
			}
			await bridge?.actions.loginWithToken?.(res.i, '/');
		} catch (err) {
			setSubmitting(false);
			setErrorMessage(
				resolveSignupErrorText(
					extractApiErrorCode(err),
					pakkiI18n.ts._signup._errors,
					pakkiI18n.ts.emailVerificationFailedError,
				),
			);
		}
	}, [bridge, code, submitting]);

	return h('div', {
		className: styles.pageShell,
		'data-pakki-auth-page': 'signup-complete',
	},
	h('form', {
		className: styles.authCard,
		onSubmit: handleSubmit,
	},
	h('div', { className: styles.cardBanner },
		h('i', { className: 'ti ti-user-check', 'aria-hidden': true }),
	),
	h('div', { className: styles.cardBody },
		errorMessage
			? [
				h('div', { key: 'err', className: styles.errorText, 'data-testid': 'signup-complete-error' }, errorMessage),
				h('div', { key: 'actions', className: styles.centerRow },
					h(PakkiButton, {
						type: 'a',
						href: '/signup',
						rounded: true,
						primary: true,
						gradate: true,
					}, pakkiI18n.ts._signup.trySignupAgain),
					h(PakkiButton, {
						type: 'a',
						href: '/',
						rounded: true,
					}, pakkiI18n.ts._signup.backToHome),
				),
			]
			: [
				h('div', { key: 'hint', className: styles.centerText },
					pakkiI18n.tsx.clickToFinishEmailVerification({ ok: pakkiI18n.ts._signup.completeRegistration }),
				),
				h('div', { key: 'btn', className: styles.centerRow },
					h(PakkiButton, {
						type: 'submit',
						gradate: true,
						large: true,
						rounded: true,
						disabled: submitting,
						dataTestId: 'signup-complete-submit',
					}, submitting ? `${pakkiI18n.ts.processing}...` : pakkiI18n.ts._signup.completeRegistration),
				),
			],
	),
	),
	);
}
