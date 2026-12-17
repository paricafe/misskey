/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { copyPakkiClipboardText, pakkiI18n } from '../../core/runtime.js';
import { useOptionalPakkiSettingsBridge } from '../../core/settings-context.js';
import { pakkiToast } from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiSwitch } from '../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../ui/PakkiTextarea.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { parseJson5WithFallback, stringifyJson5WithFallback } from './tools-helpers.js';
import styles from './pakki-tools.module.scss';
import type { FormEvent } from 'react';

type EndpointMetaResponse = {
	params?: ReadonlyArray<{ name: string; type: string }>;
} | null;

function buildEndpointTemplate(params: ReadonlyArray<{ name: string; type: string }>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const param of params) {
		switch (param.type) {
			case 'String':
				out[param.name] = '';
				break;
			case 'Number':
				out[param.name] = 0;
				break;
			case 'Boolean':
				out[param.name] = false;
				break;
			case 'Array':
				out[param.name] = [];
				break;
			case 'Object':
				out[param.name] = {};
				break;
			default:
				out[param.name] = null;
				break;
		}
	}
	return out;
}

export function PakkiApiConsolePage() {
	const settings = useOptionalPakkiSettingsBridge();

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts._pakki.apiConsole,
		icon: 'ti ti-terminal-2',
		needWideArea: true,
	}), []);
	usePakkiPageMetadata(metadata);

	const [endpoint, setEndpoint] = useState('');
	const [endpoints, setEndpoints] = useState<string[]>([]);
	const [body, setBody] = useState('{}');
	const [withCredential, setWithCredential] = useState(true);
	const [sending, setSending] = useState(false);
	const [responseText, setResponseText] = useState('');
	const [hasError, setHasError] = useState(false);
	const [elapsedMs, setElapsedMs] = useState<number | null>(null);

	const mountedRef = useRef(true);
	const endpointReqSeqRef = useRef(0);
	const endpointAbortRef = useRef<AbortController | null>(null);

	useEffect(() => {
		mountedRef.current = true;
		let cancelled = false;
		void pakkiApi<string[]>('endpoints', {})
			.then((list) => {
				if (!cancelled && Array.isArray(list)) {
					setEndpoints(list);
				}
			})
			.catch(() => {});

		return () => {
			cancelled = true;
			mountedRef.current = false;
			endpointAbortRef.current?.abort();
			endpointAbortRef.current = null;
		};
	}, []);

	const handleEndpointChange = useCallback((nextRaw: string) => {
		const nextEndpoint = String(nextRaw);
		setEndpoint(nextEndpoint);

		endpointAbortRef.current?.abort();
		const seq = ++endpointReqSeqRef.current;

		const trimmed = nextEndpoint.trim();
		if (!trimmed) {
			setBody('{}');
			return;
		}

		const controller = typeof AbortController === 'function' ? new AbortController() : null;
		endpointAbortRef.current = controller;

		void pakkiApi<EndpointMetaResponse>(
			'endpoint',
			{ endpoint: trimmed },
			controller?.signal,
			withCredential ? undefined : null,
		)
			.then((resp) => {
				if (!mountedRef.current || seq !== endpointReqSeqRef.current) return;
				if (resp == null || !Array.isArray(resp.params)) {
					setBody('{}');
					return;
				}
				const template = buildEndpointTemplate(resp.params);
				setBody(stringifyJson5WithFallback(settings, template, 2));
			})
			.catch(() => {});
	}, [settings, withCredential]);

	const handleSend = useCallback(async (ev?: FormEvent) => {
		ev?.preventDefault();
		const trimmedEndpoint = endpoint.trim();
		if (!trimmedEndpoint || sending) return;

		setSending(true);
		setHasError(false);
		const startedAt = typeof window !== 'undefined' && window.performance ? window.performance.now() : Date.now();

		let parsedBody: Record<string, unknown>;
		try {
			const rawParsed = body.trim() ? parseJson5WithFallback(settings, body) : {};
			if (rawParsed == null || typeof rawParsed !== 'object' || Array.isArray(rawParsed)) {
				throw new Error('Request params must be a JSON/JSON5 object');
			}
			parsedBody = rawParsed as Record<string, unknown>;
		} catch (err) {
			if (!mountedRef.current) return;
			setHasError(true);
			setElapsedMs(null);
			setResponseText(stringifyJson5WithFallback(settings, err, 2));
			setSending(false);
			return;
		}

		const tokenOverride = typeof parsedBody.i === 'string' && parsedBody.i.length > 0
			? parsedBody.i
			: (withCredential ? undefined : null);

		try {
			const resp = await pakkiApi(
				trimmedEndpoint,
				parsedBody,
				undefined,
				tokenOverride,
			);
			if (!mountedRef.current) return;
			const endedAt = typeof window !== 'undefined' && window.performance ? window.performance.now() : Date.now();
			setElapsedMs(Math.round(endedAt - startedAt));
			setHasError(false);
			setResponseText(stringifyJson5WithFallback(settings, resp, 2));
		} catch (err) {
			if (!mountedRef.current) return;
			const endedAt = typeof window !== 'undefined' && window.performance ? window.performance.now() : Date.now();
			setElapsedMs(Math.round(endedAt - startedAt));
			setHasError(true);
			setResponseText(stringifyJson5WithFallback(settings, err, 2));
		} finally {
			if (mountedRef.current) {
				setSending(false);
			}
		}
	}, [body, endpoint, sending, settings, withCredential]);

	return h(PakkiPageWithHeader, {
		metadata,
		actions: [],
		tabs: [],
	},
	h('div', {
		className: cx('_spacer', styles.pageSpacer),
		style: { ['--MI_SPACER-w' as string]: '700px' },
		'data-pakki-page': 'api-console',
	},
	h('div', { className: styles.stackMd },
		h('form', {
			className: cx(styles.cardPanel),
			onSubmit: (ev: FormEvent) => {
				void handleSend(ev);
			},
		},
		h(PakkiInput, {
			value: endpoint,
			datalist: endpoints,
			label: pakkiI18n.ts._pakki.apiEndpoint,
			placeholder: 'notes/show',
			onChange: (next) => handleEndpointChange(String(next)),
		}),
		h(PakkiTextarea, {
			value: body,
			code: true,
			label: pakkiI18n.ts._pakki.apiParams,
			onChange: setBody,
		}),
		h('div', { className: styles.consoleMetaRow },
			h(PakkiSwitch, {
				checked: withCredential,
				label: pakkiI18n.ts._pakki.apiWithCredential,
				onChange: setWithCredential,
			}),
			h(PakkiButton, {
				type: 'submit',
				primary: true,
				gradate: true,
				rounded: true,
				wait: sending,
				disabled: sending || endpoint.trim().length === 0,
				dataTestId: 'api-console-send',
			}, h('i', { className: 'ti ti-send', 'aria-hidden': true }), ' ', pakkiI18n.ts.send),
		),
		),

		responseText !== '' && h('div', { className: styles.cardPanel, 'data-pakki-api-console-response': 'true' },
			h('div', { className: styles.consoleResponseHeader },
				h('span', { className: cx(styles.tabular, hasError && styles.consoleErrorBanner) },
					elapsedMs != null ? `${elapsedMs} ms` : (hasError ? pakkiI18n.ts.error : 'Response'),
				),
				h(PakkiButton, {
					small: true,
					rounded: true,
					dataTestId: 'api-console-copy',
					onClick: () => {
						copyPakkiClipboardText(responseText);
						pakkiToast(pakkiI18n.ts.copiedToClipboard);
					},
				}, h('i', { className: 'ti ti-copy', 'aria-hidden': true }), ' ', pakkiI18n.ts.copy),
			),
			h(PakkiTextarea, {
				value: responseText,
				code: true,
				readonly: true,
				tall: true,
				label: pakkiI18n.ts._pakki.apiResponse,
			}),
		),
	),
	),
	);
}
