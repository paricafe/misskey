/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useRef } from 'react';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../core/host-context.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiSigninForm } from '../pages/auth/PakkiSigninForm.js';
import { PakkiSignupFlow } from '../pages/auth/PakkiSignupFlow.js';
import { h } from '../shell/h.js';
import { PakkiModalWindow } from './PakkiModalWindow.js';
import { mountPakkiOverlay } from './PakkiOverlayHost.js';
import styles from './pakki-overlays.module.scss';
import type { PakkiModalWindowHandle } from './PakkiModalWindow.js';
import type { PakkiOpenOnRemoteOptions } from '../pages/auth/PakkiSigninForm.js';
import type * as Misskey from 'misskey-js';

export type PakkiSigninDialogProps = {
	autoSet?: boolean;
	message?: string;
	openOnRemote?: PakkiOpenOnRemoteOptions;
	initialUsername?: string;
	showSignupLink?: boolean;
	onDone?: (res: Misskey.entities.SigninFlowResponse & { finished: true }) => void | Promise<void>;
	onCanceled?: () => void;
	onClosed?: () => void;
};

export function PakkiSigninDialog({
	autoSet = true,
	message,
	openOnRemote,
	initialUsername,
	showSignupLink = true,
	onDone,
	onCanceled,
	onClosed,
}: PakkiSigninDialogProps) {
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	const settledRef = useRef(false);

	const handleClose = useCallback(() => {
		if (!settledRef.current) {
			settledRef.current = true;
			onCanceled?.();
		}
		modalRef.current?.close();
	}, [onCanceled]);

	const handleLogin = useCallback(async (res: Misskey.entities.SigninFlowResponse & { finished: true }) => {
		settledRef.current = true;
		await onDone?.(res);
		modalRef.current?.close();
	}, [onDone]);

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 420,
		height: 540,
		header: h('span', null, h('i', { className: 'ti ti-login', style: { marginRight: '0.5em' } }), pakkiI18n.ts.login),
		onClick: handleClose,
		onClose: handleClose,
		onEsc: handleClose,
		onClosed,
	},
	h('div', { className: styles.dialogPadding, 'data-pakki-signin-dialog': 'true' },
		h(PakkiSigninForm, {
			autoSet,
			message,
			openOnRemote,
			initialUsername,
			showSignupLink,
			onLogin: handleLogin,
			onSignupClick: showSignupLink ? () => {
				handleClose();
				void pakkiOpenSignupDialog({ autoSet });
			} : undefined,
		}),
	),
	);
}

export type PakkiSignupDialogProps = {
	autoSet?: boolean;
	redirectAfterLogin?: string;
	initialInvitationCode?: string;
	onDone?: (res: Misskey.entities.SignupResponse) => void | Promise<void>;
	onCanceled?: () => void;
	onClosed?: () => void;
};

export function PakkiSignupDialog({
	autoSet = true,
	redirectAfterLogin = '/',
	initialInvitationCode = '',
	onDone,
	onCanceled,
	onClosed,
}: PakkiSignupDialogProps) {
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	const settledRef = useRef(false);

	const handleClose = useCallback(() => {
		if (!settledRef.current) {
			settledRef.current = true;
			onCanceled?.();
		}
		modalRef.current?.close();
	}, [onCanceled]);

	const handleSignup = useCallback(async (res: Misskey.entities.SignupResponse) => {
		settledRef.current = true;
		await onDone?.(res);
		modalRef.current?.close();
	}, [onDone]);

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 460,
		height: 620,
		header: h('span', null, h('i', { className: 'ti ti-user-plus', style: { marginRight: '0.5em' } }), pakkiI18n.ts.signup),
		onClick: handleClose,
		onClose: handleClose,
		onEsc: handleClose,
		onClosed,
	},
	h('div', { className: styles.dialogPadding, 'data-pakki-signup-dialog': 'true' },
		h(PakkiSignupFlow, {
			autoSet,
			redirectAfterLogin,
			initialInvitationCode,
			onCancelRules: handleClose,
			onSignup: handleSignup,
			onEmailPending: handleClose,
			onApprovalPending: handleClose,
		}),
	),
	);
}

export function pakkiOpenSigninDialog(props: Omit<PakkiSigninDialogProps, 'onClosed'> & { signal?: AbortSignal } = {}): Promise<
	(Misskey.entities.SigninFlowResponse & { finished: true }) | null
> {
	const { signal, ...dialogProps } = props;
	if (signal?.aborted) {
		return Promise.resolve(null);
	}
	return new Promise((resolve) => {
		let settled = false;
		let disposeOverlay: (() => void) | null = null;
		const cleanup = () => {
			signal?.removeEventListener('abort', onAbort);
		};
		const onAbort = () => {
			if (!settled) {
				settled = true;
				cleanup();
				disposeOverlay?.();
				resolve(null);
			}
		};
		signal?.addEventListener('abort', onAbort, { once: true });
		mountPakkiOverlay((dispose) => {
			disposeOverlay = dispose;
			if (signal?.aborted) {
				onAbort();
				return null;
			}
			return h(PakkiSigninDialog, {
				...dialogProps,
				onDone: async (res) => {
					if (!settled) {
						settled = true;
						cleanup();
						await dialogProps.onDone?.(res);
						resolve(res);
					}
				},
				onCanceled: () => {
					if (!settled) {
						settled = true;
						cleanup();
						dialogProps.onCanceled?.();
						resolve(null);
					}
				},
				onClosed: () => {
					if (!settled) {
						settled = true;
						cleanup();
						resolve(null);
					}
					dispose();
				},
			});
		});
	});
}

export function pakkiOpenSignupDialog(props: Omit<PakkiSignupDialogProps, 'onClosed'> = {}): Promise<
	Misskey.entities.SignupResponse | null
> {
	return new Promise((resolve) => {
		let settled = false;
		mountPakkiOverlay((dispose) => h(PakkiSignupDialog, {
			...props,
			onDone: async (res) => {
				if (!settled) {
					settled = true;
					await props.onDone?.(res);
					resolve(res);
				}
			},
			onCanceled: () => {
				if (!settled) {
					settled = true;
					props.onCanceled?.();
					resolve(null);
				}
			},
			onClosed: () => {
				if (!settled) {
					settled = true;
					resolve(null);
				}
				dispose();
			},
		}));
	});
}

export function usePakkiPleaseLogin() {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	return useCallback(async (opts: {
		path?: string;
		message?: string;
		signal?: AbortSignal;
		openOnRemote?: PakkiOpenOnRemoteOptions;
	} = {}): Promise<boolean> => {
		if (opts.signal?.aborted) return false;
		if (snapshot?.user != null) return true;
		if (bridge?.actions.openPleaseLogin) {
			return await bridge.actions.openPleaseLogin(opts);
		}
		const canRemote = opts.openOnRemote != null && (snapshot?.federation !== 'none' || opts.openOnRemote.type === 'share');
		const openOnRemote = canRemote ? opts.openOnRemote : undefined;
		await pakkiOpenSigninDialog({
			autoSet: true,
			signal: opts.signal,
			message: opts.message ?? (openOnRemote ? pakkiI18n.ts.signinOrContinueOnRemote : pakkiI18n.ts.signinRequired),
			openOnRemote,
			onCanceled: () => {
				if (opts.path && typeof window !== 'undefined') {
					window.location.href = opts.path;
				}
			},
		});
		return false;
	}, [bridge, snapshot?.federation, snapshot?.user]);
}
