/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { pakkiI18n } from '../../core/runtime.js';
import { pakkiAlert } from '../../overlays/PakkiOverlayHost.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import styles from './pakki-auth.module.scss';
import type { FormEvent } from 'react';

export type PakkiVerifyEmailPageProps = {
	code: string;
};

export function PakkiVerifyEmailPage({ code }: PakkiVerifyEmailPageProps) {
	const [submitting, setSubmitting] = useState(false);
	const [succeeded, setSucceeded] = useState(false);

	usePakkiPageMetadata({
		title: pakkiI18n.ts.emailVerified,
		icon: 'ti ti-mail-check',
	});

	const handleSubmit = useCallback(async (ev: FormEvent<HTMLFormElement>) => {
		ev.preventDefault();
		if (submitting || succeeded) return;
		setSubmitting(true);
		try {
			await pakkiApi('verify-email', { code });
			setSucceeded(true);
		} catch {
			void pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.somethingHappened,
				text: pakkiI18n.ts.emailVerificationFailedError,
			});
		} finally {
			setSubmitting(false);
		}
	}, [code, submitting, succeeded]);

	return h('div', {
		className: styles.pageShell,
		'data-pakki-auth-page': 'verify-email',
	},
	h('form', {
		className: styles.authCard,
		onSubmit: handleSubmit,
	},
	h('div', { className: styles.cardBanner },
		h('i', { className: 'ti ti-mail-check', 'aria-hidden': true }),
	),
	h('div', { className: styles.cardBody },
		succeeded
			? [
				h('div', { key: 'msg', className: styles.centerText, 'data-testid': 'verify-email-success' }, pakkiI18n.ts.emailVerified),
				h('div', { key: 'act', className: styles.centerRow },
					h(PakkiButton, {
						type: 'a',
						href: '/',
						large: true,
						rounded: true,
					}, pakkiI18n.ts.goToMisskey),
				),
			]
			: [
				h('div', { key: 'msg', className: styles.centerText },
					pakkiI18n.tsx.clickToFinishEmailVerification({ ok: pakkiI18n.ts.gotIt }),
				),
				h('div', { key: 'act', className: styles.centerRow },
					h(PakkiButton, {
						type: 'submit',
						gradate: true,
						large: true,
						rounded: true,
						disabled: submitting,
						dataTestId: 'verify-email-submit',
					}, submitting ? `${pakkiI18n.ts.processing}...` : pakkiI18n.ts.gotIt),
				),
			],
	),
	),
	);
}
