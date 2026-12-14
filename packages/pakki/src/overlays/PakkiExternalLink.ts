/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../core/host-context.js';
import { getPakkiCopy } from '../core/pakki-copy.js';
import { isPakkiTouchClick } from '../core/pakki-haptics.js';
import { PAKKI_EASING, shouldAnimatePakki } from '../core/pakki-motion.js';
import { pakkiI18n } from '../core/runtime.js';
import { configureSandboxFrame, resolveExternalLink } from '../runtime/external-link.js';
import { cx, h } from '../shell/h.js';
import { PakkiModal } from './PakkiModal.js';
import { mountPakkiOverlay, pakkiToast } from './PakkiOverlayHost.js';
import styles from './pakki-external-link.module.scss';
import type { MouseEvent as ReactMouseEvent } from 'react';

export function openExternalLinkMenu(href: string, anchor: HTMLElement | null = null): boolean {
	const url = resolveExternalLink(href);
	if (!url) return false;
	mountPakkiOverlay(dispose => h(ExternalLinkPanel, { url, anchor, dispose }));
	return true;
}

export function handleExternalLinkClick(event: ReactMouseEvent<HTMLElement>): void {
	if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
	const anchor = event.currentTarget instanceof HTMLAnchorElement
		? event.currentTarget
		: event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[target="_blank"]') : null;
	if (!anchor || anchor.hasAttribute('download') || anchor.closest('[data-pakki-external]')) return;
	if (openExternalLinkMenu(anchor.getAttribute('href') ?? '', anchor)) {
		event.preventDefault();
		event.stopPropagation();
	}
}

function SandboxPage({ url }: { url: URL }) {
	const container = useRef<HTMLDivElement>(null);
	const [status, setStatus] = useState<'loading' | 'blocked' | 'idle'>('loading');

	useEffect(() => {
		const host = container.current;
		if (!host) return;
		const frame = window.document.createElement('iframe');
		configureSandboxFrame(frame);
		frame.title = url.host;
		frame.onload = () => setStatus(prev => prev === 'blocked' ? prev : 'idle');
		frame.onerror = () => setStatus('blocked');
		const onBlocked = (event: SecurityPolicyViolationEvent) => {
			if (event.disposition === 'enforce' && event.effectiveDirective === 'frame-src'
				&& (event.blockedURI === url.href || event.blockedURI === url.origin || event.blockedURI === url.origin + '/')) setStatus('blocked');
		};
		window.document.addEventListener('securitypolicyviolation', onBlocked);
		frame.src = url.href;
		host.append(frame);
		return () => {
			window.document.removeEventListener('securitypolicyviolation', onBlocked);
			frame.onload = frame.onerror = null;
			frame.remove();
		};
	}, [url]);

	return h('div', { className: styles.view },
		h('div', { ref: container, className: styles.page, hidden: status === 'blocked' }),
		status === 'loading' && h('div', { role: 'progressbar', 'aria-label': pakkiI18n.ts.loading, className: styles.progress }),
		status === 'blocked' && h('div', { role: 'status', className: styles.notice },
			h('i', { className: 'ti ti-shield-lock', 'aria-hidden': true }),
			getPakkiCopy('sandboxUnavailable'),
		),
	);
}

type MenuOrigin = { panel: DOMRect; heading: DOMRect; radius: string };

function expandPanel(panel: HTMLElement, heading: HTMLElement, start: MenuOrigin) {
	const { panel: from, heading: titleFrom } = start;
	const box = panel.getBoundingClientRect();
	const title = heading.getBoundingClientRect();
	const motion = { duration: 390, easing: PAKKI_EASING.move };
	// Reveal the final-size page behind a moving edge so the document never scales or reflows mid-transition.
	const x = (box.width - from.width) / 2;
	const y = (box.height - from.height) / 2;
	const radius = window.getComputedStyle(panel).borderRadius;
	panel.animate([
		{ clipPath: `inset(${y}px ${x}px round ${start.radius})` },
		{ clipPath: `inset(0px 0px round ${radius})` },
	], motion);
	heading.animate([
		{ transform: `translate3d(${titleFrom.left - title.left}px,${titleFrom.top - title.top}px,0)` },
		{ transform: 'translate3d(0,0,0)' },
	], motion);
}

type PanelProps = { url: URL; anchor: HTMLElement | null; dispose: () => void };

function ExternalLinkPanel({ url, anchor, dispose }: PanelProps) {
	const snapshot = useOptionalPakkiSnapshot();
	const bridge = useOptionalPakkiBridge();
	const animated = (snapshot?.animation ?? true) && shouldAnimatePakki();
	const [browser, setBrowser] = useState(false);
	const [open, setOpen] = useState(true);
	const panel = useRef<HTMLDivElement>(null);
	const heading = useRef<HTMLSpanElement>(null);
	const closeButton = useRef<HTMLButtonElement>(null);
	const firstAction = useRef<HTMLButtonElement>(null);
	const origin = useRef<MenuOrigin | null>(null);
	const close = useCallback(() => {
		if (animated) setOpen(false);
		else dispose();
	}, [animated, dispose]);
	const label = getPakkiCopy('sandboxLabel').replace('{instance}', () => snapshot?.instanceName || window.location.host);

	useEffect(() => {
		window.addEventListener('popstate', close);
		return () => window.removeEventListener('popstate', close);
	}, [close]);

	useLayoutEffect(() => {
		const surface = panel.current;
		const start = origin.current;
		origin.current = null;
		if (start && animated && surface && typeof surface.animate === 'function' && heading.current) {
			expandPanel(surface, heading.current, start);
		}
		(browser ? closeButton : firstAction).current?.focus({ preventScroll: true });
	}, [browser, animated]);

	const expand = (event: ReactMouseEvent<HTMLButtonElement>) => {
		if (!panel.current || !heading.current) return;
		if (isPakkiTouchClick(event.nativeEvent)) bridge?.actions.triggerHaptic?.('confirm');
		origin.current = { panel: panel.current.getBoundingClientRect(), heading: heading.current.getBoundingClientRect(), radius: window.getComputedStyle(panel.current).borderRadius };
		setBrowser(true);
	};

	const copy = async () => {
		try {
			await navigator.clipboard.writeText(url.href);
			pakkiToast(pakkiI18n.ts.copiedToClipboard);
			close();
		} catch (error) {
			console.warn('[pakki] Clipboard unavailable', error);
			pakkiToast(getPakkiCopy('copyLinkFailed'));
		}
	};

	const directLabel = getPakkiCopy('directOpen');
	const direct = h('a', {
		href: url.href, rel: 'noopener noreferrer', target: '_blank',
		className: cx('_button', browser ? styles.control : styles.action),
		'aria-label': directLabel, title: browser ? directLabel : undefined,
		onClick: close,
	}, h('i', { className: 'ti ti-external-link', 'aria-hidden': true }), !browser && directLabel);

	return h(PakkiModal, {
		preferType: 'dialog',
		manualShowing: open,
		zPriority: 'high',
		returnFocusTo: anchor,
		onClick: close,
		onEsc: close,
		onClosed: dispose,
	},
	h('div', {
		ref: panel, role: 'dialog', 'aria-modal': true, 'aria-label': browser ? label : url.host,
		className: cx(styles.panel, browser && styles.expanded, !animated && styles.still),
		'data-pakki-external': browser ? 'browser' : 'menu',
	},
		h('header', { className: styles.header },
			!browser && h('i', { className: cx('ti ti-world', styles.site), 'aria-hidden': true }),
			h('div', { className: styles.identity },
				h('span', { className: styles.host, ref: heading, dir: 'ltr', title: url.href }, url.host),
				browser
					? h('span', { className: styles.label, title: label }, h('i', { className: 'ti ti-shield-lock', 'aria-hidden': true }), label)
					: h('span', { dir: 'ltr', className: styles.path, title: url.href }, url.href),
			),
			h('button', {
				type: 'button', ref: closeButton, onClick: close, 'aria-label': pakkiI18n.ts.close,
				className: cx('_button', styles.control, styles.close),
			}, h('i', { className: 'ti ti-x', 'aria-hidden': true })),
			browser && direct,
		),
		browser ? h(SandboxPage, { url }) : h('div', { className: styles.actions },
			h('button', { type: 'button', ref: firstAction, className: cx('_button', styles.action, styles.primary), onClick: expand },
				h('i', { className: 'ti ti-shield-lock', 'aria-hidden': true }),
				h('span', null, getPakkiCopy('openSandbox'), h('small', null, getPakkiCopy('sandboxDetails'))),
			),
			direct,
			h('button', { type: 'button', className: cx('_button', styles.action), onClick: () => void copy() },
				h('i', { className: 'ti ti-copy', 'aria-hidden': true }), pakkiI18n.ts.copyLink,
			),
		),
	),
	);
}
