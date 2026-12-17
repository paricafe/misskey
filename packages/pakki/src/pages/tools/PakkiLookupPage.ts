/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Misskey from 'misskey-js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiNote } from '../../note/PakkiNote.js';
import { pakkiAlert, pakkiApiWithDialog } from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { PakkiUserCard } from '../shared/PakkiUserCard.js';
import { acct, usePakkiPageMetadata } from '../shared/route-url.js';
import { resolveQueryParamFromRoute, safeRouteSegment } from './tools-helpers.js';
import styles from './pakki-tools.module.scss';
import type { PakkiApShowResponse } from './tools-helpers.js';
import type { PakkiNavigationMode } from '../../core/types.js';
import type { FormEvent } from 'react';

export type PakkiLookupPageProps = {
	uri?: string;
	acct?: string;
	query?: URLSearchParams | null;
	onNavigate?: (path: string, options?: { mode?: PakkiNavigationMode }) => void;
};

type LookupResultState =
	| { kind: 'user'; user: Misskey.entities.UserDetailed }
	| { kind: 'note'; note: Misskey.entities.Note };

export function PakkiLookupPage({
	uri: propUri,
	acct: propAcct,
	query: propQuery,
	onNavigate,
}: PakkiLookupPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();

	const initialQueryTarget = useMemo(() => {
		const explicit = propUri ?? propAcct;
		if (explicit != null) return explicit.trim();
		const fromRoute = resolveQueryParamFromRoute(['uri', 'acct'], propQuery, snapshot?.fullPath);
		return fromRoute ? fromRoute.trim() : '';
	}, [propAcct, propQuery, propUri, snapshot?.fullPath]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.lookup,
		icon: 'ti ti-world-search',
	}), []);
	usePakkiPageMetadata(metadata);

	const [input, setInput] = useState(initialQueryTarget);
	const [state, setState] = useState<'idle' | 'fetching' | 'done'>(() => (initialQueryTarget ? 'fetching' : 'idle'));
	const [result, setResult] = useState<LookupResultState | null>(null);
	const [errorText, setErrorText] = useState<string | null>(null);

	const lookupSeqRef = useRef(0);
	const closeTimerRef = useRef<number | null>(null);
	const autoRanTargetRef = useRef<string | null>(null);

	useEffect(() => () => {
		lookupSeqRef.current += 1;
		if (closeTimerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(closeTimerRef.current);
			closeTimerRef.current = null;
		}
	}, []);

	const navigateTo = useCallback((path: string, mode?: PakkiNavigationMode) => {
		if (onNavigate) {
			onNavigate(path, mode ? { mode } : undefined);
		} else if (bridge) {
			bridge.actions.navigate(path, mode ? { mode } : undefined);
		} else if (typeof window !== 'undefined') {
			window.location.href = path;
		}
	}, [bridge, onNavigate]);

	const handleClose = useCallback(() => {
		if (typeof window === 'undefined') return;
		window.close();
		if (closeTimerRef.current != null) {
			window.clearTimeout(closeTimerRef.current);
		}
		closeTimerRef.current = window.setTimeout(() => {
			closeTimerRef.current = null;
			navigateTo('/');
		}, 100);
	}, [navigateTo]);

	const handleGoHome = useCallback(() => {
		navigateTo('/');
	}, [navigateTo]);

	const executeLookup = useCallback(async (rawTarget: string, autoReplaceOnSuccess: boolean) => {
		const trimmed = rawTarget.trim();
		if (!trimmed) {
			setState('done');
			return;
		}
		const seq = ++lookupSeqRef.current;
		setState('fetching');
		setResult(null);
		setErrorText(null);

		try {
			if (trimmed.startsWith('https://')) {
				const res = await pakkiApiWithDialog<PakkiApShowResponse>('ap/show', { uri: trimmed });
				if (seq !== lookupSeqRef.current) return;
				if (res?.type === 'User') {
					const user = res.object as Misskey.entities.UserDetailed;
					setResult({ kind: 'user', user });
					setState('done');
					if (autoReplaceOnSuccess) {
						navigateTo(`/@${safeRouteSegment(acct(user))}`, 'replace');
					}
				} else if (res?.type === 'Note') {
					setResult({ kind: 'note', note: res.object });
					setState('done');
					if (autoReplaceOnSuccess) {
						navigateTo(`/notes/${safeRouteSegment(res.object.id)}`, 'replace');
					}
				} else {
					setErrorText('Not a user');
					setState('done');
					void pakkiAlert({
						type: 'error',
						text: pakkiI18n.ts._pakki.notAUser,
					});
				}
			} else {
				const cleanAcct = trimmed.startsWith('acct:') ? trimmed.slice(5) : trimmed;
				const parsed = Misskey.acct.parse(cleanAcct);
				const user = await pakkiApiWithDialog<Misskey.entities.UserDetailed>('users/show', parsed);
				if (seq !== lookupSeqRef.current) return;
				setResult({ kind: 'user', user });
				setState('done');
				if (autoReplaceOnSuccess) {
					navigateTo(`/@${safeRouteSegment(acct(user))}`, 'replace');
				}
			}
		} catch (err) {
			if (seq !== lookupSeqRef.current) return;
			setErrorText(err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened);
			setState('done');
		}
	}, [navigateTo]);

	useEffect(() => {
		if (!initialQueryTarget) {
			autoRanTargetRef.current = null;
			return;
		}
		if (autoRanTargetRef.current === initialQueryTarget) return;
		autoRanTargetRef.current = initialQueryTarget;
		setInput(initialQueryTarget);
		void executeLookup(initialQueryTarget, true);
	}, [executeLookup, initialQueryTarget]);

	const handleSubmit = useCallback((ev?: FormEvent) => {
		ev?.preventDefault();
		void executeLookup(input, false);
	}, [executeLookup, input]);

	const resolvedOpenPath = result?.kind === 'user'
		? `/@${safeRouteSegment(acct(result.user))}`
		: result?.kind === 'note'
			? `/notes/${safeRouteSegment(result.note.id)}`
			: null;

	return h(PakkiPageWithHeader, {
		metadata,
		actions: [],
		tabs: [],
	},
	h('div', {
		className: cx('_spacer', styles.pageSpacer),
		style: { ['--MI_SPACER-w' as string]: '800px' },
		'data-pakki-page': 'lookup',
	},
	h('div', { className: styles.stackMd },
		h('form', {
			className: cx(styles.cardPanel, styles.lookupForm),
			onSubmit: handleSubmit,
		},
		h('div', { className: styles.lookupInputRow },
			h(PakkiInput, {
				value: input,
				label: pakkiI18n.ts.lookup,
				placeholder: 'https://example.social/notes/123 or @alice@example.social',
				prefix: h('i', { className: 'ti ti-world-search', 'aria-hidden': true }),
				disabled: state === 'fetching',
				onChange: (next) => setInput(String(next)),
				onEnter: (ev) => {
					ev.preventDefault();
					void executeLookup(input, false);
				},
			}),
			h(PakkiButton, {
				type: 'submit',
				primary: true,
				gradate: true,
				rounded: true,
				wait: state === 'fetching',
				disabled: state === 'fetching' || input.trim().length === 0,
				dataTestId: 'lookup-submit',
			}, h('i', { className: 'ti ti-search', 'aria-hidden': true }), ' ', pakkiI18n.ts.lookup),
		),
		),

		state === 'fetching' && h('div', { className: styles.loadingCenter },
			h(PakkiLoading),
		),

		state === 'done' && result?.kind === 'user' && h('div', { className: styles.stackMd, 'data-pakki-lookup-result': 'user' },
			h(PakkiUserCard, {
				user: result.user,
				onNavigate: (path) => navigateTo(path),
				onUpdateUser: (nextUser) => setResult({ kind: 'user', user: nextUser }),
			}),
		),

		state === 'done' && result?.kind === 'note' && h('div', { className: styles.stackMd, 'data-pakki-lookup-result': 'note' },
			h('div', { className: styles.noteWrap },
				h(PakkiNote, { note: result.note }),
			),
		),

		state === 'done' && errorText && !result && h(PakkiResult, {
			type: 'error',
			text: errorText,
		}),

		state === 'done' && h('div', { className: styles.centerActions },
			resolvedOpenPath && h(PakkiButton, {
				primary: true,
				rounded: true,
				dataTestId: 'lookup-open-result',
				onClick: () => navigateTo(resolvedOpenPath),
			}, h('i', { className: 'ti ti-external-link', 'aria-hidden': true }), ' ', result?.kind === 'note' ? pakkiI18n.ts.note : pakkiI18n.ts.user),
			h(PakkiButton, { rounded: true, onClick: handleClose }, pakkiI18n.ts.close),
			h(PakkiButton, { rounded: true, onClick: handleGoHome }, pakkiI18n.ts.goToMisskey),
		),
	),
	),
	);
}
