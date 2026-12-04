/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState, useSyncExternalStore } from 'react';
import { i18n } from '@/core/i18n.js';
import { getAccount } from '@/core/session.js';
import { Button } from '@/ui/Button.js';
import { Input } from '@/ui/Input.js';
import { Modal } from '@/ui/Modal.js';
import { SystemIcon } from '@/ui/Spinner.js';

export type AuthChallengeResult =
	| { canceled: true; result: undefined }
	| { canceled: false; result: { password: string; token: string | null } };

type PendingAuth = {
	title?: string;
	message?: string;
	requireToken?: boolean;
	resolve: (res: AuthChallengeResult) => void;
};

let pendingAuth: PendingAuth | null = null;
const authListeners = new Set<() => void>();

function notifyAuth(): void {
	for (const fn of authListeners) fn();
}

export function requestAuthChallenge(opts: { title?: string; message?: string; requireToken?: boolean } = {}): Promise<AuthChallengeResult> {
	return new Promise((resolve) => {
		if (pendingAuth) {
			pendingAuth.resolve({ canceled: true, result: undefined });
		}
		pendingAuth = { ...opts, resolve };
		notifyAuth();
	});
}

function finishAuth(res: AuthChallengeResult): void {
	const cur = pendingAuth;
	pendingAuth = null;
	notifyAuth();
	cur?.resolve(res);
}

export const AuthDialogHost = memo(() => {
	const req = useSyncExternalStore(
		(cb) => {
			authListeners.add(cb);
			return () => authListeners.delete(cb);
		},
		() => pendingAuth,
		() => null,
	);
	const me = getAccount();
	const [password, setPassword] = useState('');
	const [token, setToken] = useState('');

	useEffect(() => {
		if (req) {
			setPassword('');
			setToken('');
		}
	}, [req]);

	const needToken = Boolean(req?.requireToken ?? me?.twoFactorEnabled);

	const submit = () => {
		if (!password) return;
		finishAuth({
			canceled: false,
			result: {
				password,
				token: needToken && token.trim() ? token.trim() : null,
			},
		});
	};

	return (
		<Modal
			open={Boolean(req)}
			tier="dialog"
			width={400}
			preferSheet={false}
			title={req?.title ?? i18n.ts.password}
			icon="shield-lock"
			onClose={() => finishAuth({ canceled: true, result: undefined })}
			footer={(
				<>
					<Button onClick={() => finishAuth({ canceled: true, result: undefined })}>
						{i18n.ts.cancel}
					</Button>
					<Button variant="primary" disabled={!password || (needToken && token.trim().length < 4)} onClick={submit}>
						{i18n.ts.ok}
					</Button>
				</>
			)}
		>
			<div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
				{req?.message && (
					<div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
						<SystemIcon kind="question" size={34} />
						<span style={{ fontSize: '0.9rem', lineHeight: 1.5 }}>{req.message}</span>
					</div>
				)}
				<Input
					type="password"
					label={i18n.ts.password}
					value={password}
					autoFocus
					onChange={setPassword}
					onEnter={() => { if (!needToken) submit(); }}
				/>
				{needToken && (
					<Input
						label={i18n.ts.token}
						placeholder="000000"
						inputMode="numeric"
						value={token}
						onChange={setToken}
						onEnter={submit}
					/>
				)}
			</div>
		</Modal>
	);
});
