/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { pakkiI18n } from '../core/runtime.js';
import { usePakkiAccountDetails } from '../core/settings-context.js';
import { h } from '../shell/h.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import { PakkiInput } from '../ui/PakkiInput.js';
import { PakkiModalWindow } from './PakkiModalWindow.js';
import { mountPakkiOverlay } from './PakkiOverlayHost.js';
import styles from './pakki-overlays.module.scss';
import type { PakkiModalWindowHandle } from './PakkiModalWindow.js';
import type { FormEvent } from 'react';

export type PakkiAuthenticateDialogResult =
	| { canceled: true; result?: undefined }
	| { canceled: false; password: string; token: string | null };

export type PakkiAuthenticateDialogProps = {
	twoFactorEnabled?: boolean;
	onDone?: (result: { password: string; token: string | null }) => void;
	onCanceled?: () => void;
	onClosed?: () => void;
};

export function PakkiAuthenticateDialog({
	twoFactorEnabled: twoFactorProp,
	onDone,
	onCanceled,
	onClosed,
}: PakkiAuthenticateDialogProps) {
	const account = usePakkiAccountDetails();
	const twoFactorEnabled = twoFactorProp ?? Boolean(account?.twoFactorEnabled);
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	const settledRef = useRef(false);
	const formRef = useRef<HTMLFormElement | null>(null);

	const [password, setPassword] = useState('');
	const [isBackupCode, setIsBackupCode] = useState(false);
	const [token, setToken] = useState('');

	useEffect(() => {
		const input = formRef.current?.querySelector<HTMLInputElement>('input[type="password"]');
		input?.focus({ preventScroll: true });
	}, []);

	const handleCancel = useCallback(() => {
		if (!settledRef.current) {
			settledRef.current = true;
			onCanceled?.();
		}
		modalRef.current?.close();
	}, [onCanceled]);

	const handleSubmit = useCallback((ev: FormEvent<HTMLFormElement>) => {
		ev.preventDefault();
		if (password === '') return;
		if (twoFactorEnabled && token === '') return;
		settledRef.current = true;
		onDone?.({
			password,
			token: twoFactorEnabled ? (token || null) : null,
		});
		modalRef.current?.close();
	}, [onDone, password, token, twoFactorEnabled]);

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 370,
		height: 420,
		header: pakkiI18n.ts.authentication,
		onClick: handleCancel,
		onClose: handleCancel,
		onEsc: handleCancel,
		onClosed,
	},
	h('div', { className: styles.dialogPadding, 'data-pakki-auth-dialog': 'true' },
		h('div', { className: styles.authDialogHero },
			h('img', { src: '/fluent-emoji/1f510.png', alt: '', className: styles.authDialogIcon }),
			h('div', { className: styles.authDialogCaption }, pakkiI18n.ts.authenticationRequiredToContinue),
		),
		h('form', { ref: formRef, onSubmit: handleSubmit },
			h('div', { className: '_gaps' },
				h(PakkiInput, {
					value: password,
					type: 'password',
					autocomplete: 'current-password webauthn',
					placeholder: pakkiI18n.ts.password,
					required: true,
					withPasswordToggle: true,
					prefix: h('i', { className: 'ti ti-password' }),
					onChange: (next) => setPassword(String(next ?? '')),
				}),
				twoFactorEnabled && h(PakkiInput, {
					value: token,
					type: 'text',
					pattern: isBackupCode ? '^[A-Z0-9]{32}$' : '^[0-9]{6}$',
					autocomplete: 'one-time-code',
					inputmode: isBackupCode ? undefined : 'numeric',
					spellcheck: false,
					required: true,
					label: `${pakkiI18n.ts.token} (${pakkiI18n.ts['2fa']})`,
					prefix: h('i', { className: isBackupCode ? 'ti ti-key' : 'ti ti-123' }),
					caption: h('button', {
						type: 'button',
						className: '_textButton',
						onClick: () => setIsBackupCode((prev) => !prev),
					}, isBackupCode ? pakkiI18n.ts.useTotp : pakkiI18n.ts.useBackupCode),
					onChange: (next) => setToken(String(next ?? '')),
				}),
				h(PakkiButton, {
					type: 'submit',
					primary: true,
					rounded: true,
					disabled: password === '' || (twoFactorEnabled && token === ''),
					style: { margin: '0 auto' },
				}, h('i', { className: 'ti ti-lock-open' }), ' ', pakkiI18n.ts.continue),
			),
		),
	),
	);
}

export function pakkiOpenAuthenticateDialog(
	options: { twoFactorEnabled?: boolean } = {},
): Promise<PakkiAuthenticateDialogResult> {
	return new Promise((resolve) => {
		let settled = false;
		mountPakkiOverlay((dispose) => h(PakkiAuthenticateDialog, {
			twoFactorEnabled: options.twoFactorEnabled,
			onDone: (res) => {
				if (!settled) {
					settled = true;
					resolve({
						canceled: false,
						password: res.password,
						token: res.token,
					});
				}
			},
			onCanceled: () => {
				if (!settled) {
					settled = true;
					resolve({ canceled: true });
				}
			},
			onClosed: () => {
				if (!settled) {
					settled = true;
					resolve({ canceled: true });
				}
				dispose();
			},
		}));
	});
}
