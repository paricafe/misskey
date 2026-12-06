/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import { cx, h } from '../../shell/h.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { filterValidPermissions } from './auth-helpers.js';
import { PakkiAuthConfirmView } from './PakkiAuthConfirmView.js';
import styles from './pakki-auth.module.scss';

type ParsedOAuthMeta = {
	transactionId: string;
	clientName?: string;
	clientLogo?: string;
	permissions: ReturnType<typeof filterValidPermissions>;
	state?: string;
	redirectUri?: string;
};

function readOAuthMetaTags(): ParsedOAuthMeta {
	if (typeof window === 'undefined' || !window.document) {
		return { transactionId: '', permissions: [] };
	}
	const tags = window.document.querySelectorAll<HTMLMetaElement>('meta[name^="misskey:oauth:"]');
	const map = new Map<string, string>();
	for (const tag of tags) {
		const metaName = tag.getAttribute('name');
		if (!metaName) continue;
		map.set(metaName, tag.getAttribute('content') ?? tag.content ?? '');
	}
	const scopeRaw = map.get('misskey:oauth:scope') ?? '';
	const permissions = filterValidPermissions(
		scopeRaw.split(' ').map((part) => part.trim()).filter(Boolean),
	);
	return {
		transactionId: map.get('misskey:oauth:transaction-id') ?? '',
		clientName: map.get('misskey:oauth:client-name') || undefined,
		clientLogo: map.get('misskey:oauth:client-logo') || undefined,
		permissions,
		state: map.get('misskey:oauth:state') || undefined,
		redirectUri: map.get('misskey:oauth:redirect-uri') || undefined,
	};
}

export function PakkiOAuthAuthorizePage() {
	const [oauthMeta] = useState<ParsedOAuthMeta>(() => readOAuthMetaTags());

	usePakkiPageMetadata({
		title: 'OAuth',
		icon: 'ti ti-apps',
	});

	useEffect(() => {
		if (typeof window === 'undefined' || !window.document) return;
		const txMeta = window.document.querySelector('meta[name="misskey:oauth:transaction-id"]');
		txMeta?.remove();
	}, []);

	const submitDecision = useCallback((token: string, decision: 'accept' | 'deny') => {
		const doc = window.document;
		const form = doc.createElement('form');
		form.action = '/oauth/decision';
		form.method = 'post';
		form.acceptCharset = 'utf-8';

		const appendHidden = (fieldName: string, fieldValue: string) => {
			const input = doc.createElement('input');
			input.type = 'hidden';
			input.name = fieldName;
			input.value = fieldValue;
			form.appendChild(input);
		};

		appendHidden('login_token', token);
		appendHidden('transaction_id', oauthMeta.transactionId);
		if (decision === 'deny') {
			appendHidden('cancel', 'cancel');
		}

		doc.body.appendChild(form);
		form.submit();
	}, [oauthMeta.transactionId]);

	return h('div', {
		className: styles.pageShell,
		'data-pakki-auth-page': 'oauth',
	},
	h('div', { className: cx(styles.authCard, styles.authCardWide) },
		h(PakkiAuthConfirmView, {
			name: oauthMeta.clientName,
			icon: oauthMeta.clientLogo,
			permissions: oauthMeta.permissions,
			waitOnDeny: true,
			onAccept: (token) => submitDecision(token, 'accept'),
			onDeny: (token) => submitDecision(token, 'deny'),
		}),
	),
	);
}
