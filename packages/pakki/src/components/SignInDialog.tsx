/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useState } from 'react';
import { parseApiError } from '../core/api.js';
import { formatCopy, getCopy } from '../core/copy.js';
import styles from '../styles/pakki-shell.module.scss';
import type { FormEvent } from 'react';
import type { PakkiOverlayStore } from '../core/overlay.js';
import type { PakkiSessionStore } from '../core/session.js';

export function SignInDialog(props: {
	dialogId: string;
	session: PakkiSessionStore;
	overlay: PakkiOverlayStore;
	onSignedIn?: () => void;
}) {
	const [username, setUsername] = useState('');
	const [password, setPassword] = useState('');
	const [totp, setTotp] = useState('');
	const [submitting, setSubmitting] = useState(false);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	const handleSubmit = async (ev: FormEvent<HTMLFormElement>) => {
		ev.preventDefault();
		if (submitting || username.trim().length === 0) return;
		setSubmitting(true);
		setErrorMsg(null);
		try {
			const signed = await props.session.signIn({
				username,
				password,
				...(totp.trim().length > 0 ? { token: totp } : {}),
			});
			props.overlay.dismissDialog(props.dialogId);
			props.overlay.toast(formatCopy('signInSucceeded', { name: signed.username }), 'success');
			props.onSignedIn?.();
		} catch (err) {
			setErrorMsg(parseApiError(err, 'Sign in failed').message);
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<form
			className={styles.dialogCard}
			data-pakki-signin-dialog="true"
			onSubmit={(ev) => { void handleSubmit(ev); }}
		>
			<div className={styles.dialogHeader}>
				<h2 className={styles.dialogTitle}>{getCopy('signInTitle')}</h2>
				<button
					type="button"
					className={styles.topBarIconBtn}
					aria-label={getCopy('cancel')}
					onClick={() => props.overlay.dismissDialog(props.dialogId)}
				>
					<i className="ti ti-x" aria-hidden="true" />
				</button>
			</div>

			<label className={styles.formField}>
				<span className={styles.fieldLabel}>{getCopy('usernameLabel')}</span>
				<input
					className={styles.fieldInput}
					type="text"
					name="username"
					autoComplete="username"
					value={username}
					onChange={(ev) => setUsername(ev.target.value)}
					required
				/>
			</label>

			<label className={styles.formField}>
				<span className={styles.fieldLabel}>{getCopy('passwordLabel')}</span>
				<input
					className={styles.fieldInput}
					type="password"
					name="password"
					autoComplete="current-password"
					value={password}
					onChange={(ev) => setPassword(ev.target.value)}
				/>
			</label>

			<label className={styles.formField}>
				<span className={styles.fieldLabel}>{getCopy('totpLabel')}</span>
				<input
					className={styles.fieldInput}
					type="text"
					name="token"
					inputMode="numeric"
					autoComplete="one-time-code"
					value={totp}
					onChange={(ev) => setTotp(ev.target.value)}
				/>
			</label>

			{errorMsg != null ? (
				<p className={styles.errorText} data-pakki-signin-error="true">
					{errorMsg}
				</p>
			) : null}

			<div className={styles.actionRow}>
				<button
					type="button"
					className={styles.controlBtn}
					onClick={() => props.overlay.dismissDialog(props.dialogId)}
				>
					{getCopy('cancel')}
				</button>
				<button
					type="submit"
					className={styles.primaryBtn}
					disabled={submitting || username.trim().length === 0}
					data-pakki-signin-submit="true"
				>
					{submitting ? getCopy('signingIn') : getCopy('submitSignIn')}
				</button>
			</div>
		</form>
	);
}
