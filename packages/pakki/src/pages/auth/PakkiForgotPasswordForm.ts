/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useRef, useState } from 'react';
import { useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { pakkiApiWithDialog } from '../../overlays/PakkiOverlayHost.js';
import { PakkiModalWindow } from '../../overlays/PakkiModalWindow.js';
import { usePakkiInstanceMeta } from '../shared/use-pakki-instance-meta.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import styles from './pakki-auth.module.scss';
import type { PakkiModalWindowHandle } from '../../overlays/PakkiModalWindow.js';
import type { FormEvent } from 'react';

export type PakkiForgotPasswordFormProps = {
	onDone?: () => void;
};

export function PakkiForgotPasswordForm({ onDone }: PakkiForgotPasswordFormProps) {
	const snapshot = useOptionalPakkiSnapshot();
	const { meta } = usePakkiInstanceMeta();
	const [username, setUsername] = useState('');
	const [email, setEmail] = useState('');
	const [processing, setProcessing] = useState(false);

	const enableEmail = (meta as { enableEmail?: boolean } | null)?.enableEmail ?? snapshot?.enableEmail ?? true;

	const handleSubmit = useCallback(async (ev: FormEvent<HTMLFormElement>) => {
		ev.preventDefault();
		if (processing) return;
		setProcessing(true);
		try {
			await pakkiApiWithDialog('request-reset-password', {
				username: username.trim(),
				email: email.trim(),
			});
			onDone?.();
		} catch {
		} finally {
			setProcessing(false);
		}
	}, [email, onDone, processing, username]);

	if (!enableEmail) {
		return h('div', { className: styles.formStack, 'data-testid': 'forgot-password-disabled' },
			h('div', { className: styles.mutedText }, pakkiI18n.ts._forgotPassword.contactAdmin),
		);
	}

	return h('form', {
		className: styles.formStack,
		'data-testid': 'forgot-password-form',
		onSubmit: handleSubmit,
	},
	h(PakkiInput, {
		value: username,
		onChange: (next) => setUsername(String(next ?? '')),
		type: 'text',
		pattern: '^[a-zA-Z0-9_]+$',
		spellcheck: false,
		autofocus: true,
		required: true,
		label: pakkiI18n.ts.username,
		prefix: '@',
		name: 'username',
	}),
	h(PakkiInput, {
		value: email,
		onChange: (next) => setEmail(String(next ?? '')),
		type: 'email',
		spellcheck: false,
		required: true,
		label: pakkiI18n.ts.emailAddress,
		caption: pakkiI18n.ts._forgotPassword.enterEmail,
		name: 'email',
	}),
	h('div', { className: styles.centerRow },
		h(PakkiButton, {
			type: 'submit',
			primary: true,
			rounded: true,
			disabled: processing,
			dataTestId: 'forgot-password-submit',
		}, pakkiI18n.ts.send),
	),
	h(PakkiInfo, null, pakkiI18n.ts._forgotPassword.ifNoEmail),
	);
}

export function PakkiForgotPasswordModal({
	onClose,
	onDone,
}: {
	onClose: () => void;
	onDone?: () => void;
}) {
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 400,
		height: 440,
		header: pakkiI18n.ts.forgotPassword,
		onClose: () => modalRef.current?.close(),
		onClosed: onClose,
	},
	h('div', { className: styles.cardBody },
		h(PakkiForgotPasswordForm, {
			onDone: () => {
				onDone?.();
				modalRef.current?.close();
			},
		}),
	),
	);
}
