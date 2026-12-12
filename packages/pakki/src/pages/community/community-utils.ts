/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo } from 'react';
import { url as localUrl } from '@@/js/config.js';
import { maybeMakeRelative } from '@@/js/url.js';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { renderPakkiTsxWithSlots } from '../../core/runtime.js';
import { handleExternalLinkClick } from '../../overlays/PakkiExternalLink.js';
import { resolveExternalLink } from '../../runtime/external-link.js';
import { formatPakkiNumber } from '../../note/pakki-note-actions.js';
import { Fragment, h } from '../../shell/h.js';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';

const ALLOWED_HTML_TAGS = new Set([
	'a',
	'b',
	'blockquote',
	'br',
	'code',
	'del',
	'div',
	'em',
	'i',
	'li',
	'ol',
	'p',
	'pre',
	's',
	'small',
	'span',
	'strong',
	'u',
	'ul',
]);

function sanitizeHref(rawHref: string | null): string | null {
	if (!rawHref) return null;
	const trimmed = rawHref.trim();
	if (!trimmed) return null;
	if (trimmed.startsWith('/')) return trimmed;
	try {
		const parsed = new URL(trimmed, localUrl);
		if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
			return trimmed;
		}
	} catch {
		return null;
	}
	return null;
}

function convertDomNodeToReact(
	node: Node,
	key: string,
	onNavigate?: (path: string) => void,
): ReactNode {
	if (node.nodeType === 3) {
		return node.textContent;
	}
	if (node.nodeType !== 1) {
		return null;
	}
	const el = node as Element;
	const tag = el.tagName.toLowerCase();
	if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object' || tag === 'embed' || tag === 'svg') {
		return null;
	}

	const children: ReactNode[] = [];
	for (let i = 0; i < el.childNodes.length; i++) {
		const childNode = el.childNodes.item(i);
		if (childNode) {
			const converted = convertDomNodeToReact(childNode, `${key}.${i}`, onNavigate);
			if (converted != null && converted !== false) {
				children.push(converted);
			}
		}
	}

	if (!ALLOWED_HTML_TAGS.has(tag)) {
		return h(Fragment, { key }, ...children);
	}

	if (tag === 'br') {
		return h('br', { key });
	}

	if (tag === 'a') {
		const safeHref = sanitizeHref(el.getAttribute('href'));
		if (!safeHref) {
			return h('span', { key }, ...children);
		}
		const relPath = safeHref.startsWith('/') ? safeHref : maybeMakeRelative(safeHref, localUrl);
		const offsite = resolveExternalLink(safeHref, localUrl);
		const isInternal = !offsite && relPath !== '' && (safeHref.startsWith('/') || relPath !== safeHref);
		if (isInternal) {
			return h('a', {
				key,
				href: relPath,
				className: '_link',
				onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
					if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0 && onNavigate) {
						ev.preventDefault();
						onNavigate(relPath);
					}
				},
			}, ...children);
		}
		return h('a', {
			key,
			href: safeHref,
			className: offsite ? '_pakkiExternalLink' : '_link',
			onClick: offsite ? handleExternalLinkClick : undefined,
			target: '_blank',
			rel: 'nofollow noopener noreferrer',
		}, ...children, offsite && h('i', { className: 'ti ti-external-link', 'aria-hidden': true }));
	}

	return h(tag, { key }, ...children);
}

export function PakkiSafeHtml({
	html,
	className,
}: {
	html: string | null | undefined;
	className?: string;
}) {
	const bridge = useOptionalPakkiBridge();

	const nodes = useMemo(() => {
		if (!html) return null;
		if (typeof window === 'undefined' || typeof window.DOMParser !== 'function') {
			return html;
		}
		try {
			const doc = new window.DOMParser().parseFromString(html, 'text/html');
			const out: ReactNode[] = [];
			for (let i = 0; i < doc.body.childNodes.length; i++) {
				const child = doc.body.childNodes.item(i);
				if (child) {
					out.push(convertDomNodeToReact(child, `r.${i}`, (path) => bridge?.actions.navigate(path)));
				}
			}
			return out;
		} catch {
			return html;
		}
	}, [bridge, html]);

	if (nodes == null) return null;
	return h('div', { className }, nodes);
}

const COUNT_VALUE_MARKER = '__PAKKI_COUNT_VAL__';

export function renderPakkiCountTemplate(
	tsxFormatter: (args: { readonly n: string | number }) => string,
	count: number,
): ReactNode {
	const formatted = formatPakkiNumber(count);
	const rendered = tsxFormatter({ n: COUNT_VALUE_MARKER });
	return renderPakkiTsxWithSlots(rendered, {
		[COUNT_VALUE_MARKER]: h('b', null, formatted),
	});
}

export function normalizeHexColor(raw: string | null | undefined, fallback = '#000000'): string {
	if (!raw) return fallback;
	const trimmed = raw.trim();
	const shortMatch = trimmed.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
	if (shortMatch) {
		return `#${shortMatch[1]}${shortMatch[1]}${shortMatch[2]}${shortMatch[2]}${shortMatch[3]}${shortMatch[3]}`.toLowerCase();
	}
	if (/^#[0-9a-f]{6}$/i.test(trimmed)) {
		return trimmed.toLowerCase();
	}
	return fallback;
}

export type PakkiUserEnvironment = {
	os: string;
	browser: string;
	userAgent: string;
	screenWidth: number;
	screenHeight: number;
	viaGetHighEntropyValues: true;
} | {
	userAgent: string;
	screenWidth: number;
	screenHeight: number;
	viaGetHighEntropyValues: false;
};

type NavigatorWithUAData = Omit<Navigator, 'userAgentData'> & {
	userAgentData?: {
		getHighEntropyValues: (hints: string[]) => Promise<{
			platform?: string;
			platformVersion?: string;
			fullVersionList?: Array<{ brand: string; version: string }>;
		}>;
	};
};

function readBasicUserEnvironment(): PakkiUserEnvironment {
	const nav = typeof window !== 'undefined' ? window.navigator : undefined;
	return {
		userAgent: nav?.userAgent ?? '',
		screenWidth: typeof window !== 'undefined' ? window.innerWidth : 0,
		screenHeight: typeof window !== 'undefined' ? window.innerHeight : 0,
		viaGetHighEntropyValues: false,
	};
}

export async function getPakkiUserEnvironment(): Promise<PakkiUserEnvironment> {
	if (typeof window === 'undefined') {
		return readBasicUserEnvironment();
	}
	const nav = window.navigator as NavigatorWithUAData | undefined;
	if (nav && 'userAgentData' in nav && nav.userAgentData != null) {
		try {
			const uaData = await nav.userAgentData.getHighEntropyValues([
				'fullVersionList',
				'platformVersion',
			]);
			let osVersion = `v${uaData.platformVersion ?? ''}`;
			if (uaData.platform === 'Windows' && uaData.platformVersion != null) {
				const majorPlatformVersion = Number.parseInt(uaData.platformVersion.split('.')[0] ?? '0', 10);
				if (majorPlatformVersion >= 13) {
					osVersion = '11 or later';
				} else if (majorPlatformVersion > 0) {
					osVersion = '10';
				} else {
					osVersion = '8.1 or earlier';
				}
			}
			const browserData = uaData.fullVersionList?.find((item) => !/^\s*not.+a.+brand\s*$/i.test(item.brand));
			return {
				os: `${uaData.platform ?? 'Unknown'} ${osVersion}`.trim(),
				browser: browserData ? `${browserData.brand} v${browserData.version}` : 'Unknown',
				userAgent: nav.userAgent ?? '',
				screenWidth: window.innerWidth,
				screenHeight: window.innerHeight,
				viaGetHighEntropyValues: true,
			};
		} catch {
			return readBasicUserEnvironment();
		}
	}
	return readBasicUserEnvironment();
}
