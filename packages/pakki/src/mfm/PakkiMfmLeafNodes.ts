/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { dateTimeFormat } from '@@/js/intl-const.js';
import { formatRelativeTime, parseTime } from '@@/js/relative-time.js';
import { maybeMakeRelative, parseUrlForDisplay } from '@@/js/url.js';
import { handleExternalLinkClick } from '@/overlays/PakkiExternalLink.js';
import { resolveExternalLink } from '@/runtime/external-link.js';
import { usePakkiSnapshotField } from '../core/host-context.js';
import { pakkiI18n } from '../core/runtime.js';
import { cx, h } from '../shell/h.js';
import { normalizeAsciiHost, toUnicodeHost } from './instance-info.js';
import {
	copyMfmText,
	resolveMfmLocalHost,
	resolveMfmLocalUrl,
	usePakkiLowresTime,
	usePakkiMfmContext,
	usePakkiMfmNavigate,
} from './mfm-context.js';
import styles from './pakki-mfm.module.scss';
import type { PakkiMfmNavigationBehavior } from './mfm-context.js';
import type { ChangeEvent, MouseEvent as ReactMouseEvent, ReactNode } from 'react';

function shouldHandleSpaNavigation(ev: ReactMouseEvent<HTMLElement>): boolean {
	return !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0;
}

export type PakkiTimeProps = {
	time: Date | string | number | null;
	origin?: Date | null;
	mode?: 'relative' | 'absolute' | 'detail';
	colored?: boolean;
};

export function usePakkiTime({
	time,
	origin = null,
	mode = 'relative',
	colored = false,
}: PakkiTimeProps) {
	const actualNow = usePakkiLowresTime();
	const timeMs = useMemo(() => parseTime(time), [time]);
	const invalid = Number.isNaN(timeMs);
	const absolute = !invalid ? dateTimeFormat.format(timeMs) : pakkiI18n.ts._ago.invalid;
	const nowMs = origin ? origin.getTime() : actualNow;
	const ago = (nowMs - timeMs) / 1000;

	let body: string;
	if (invalid) {
		body = pakkiI18n.ts._ago.invalid;
	} else if (mode === 'absolute') {
		body = absolute;
	} else {
		const relative = formatRelativeTime(ago, {
			ago: pakkiI18n.tsx._ago,
			timeIn: pakkiI18n.tsx._timeIn,
			justNow: pakkiI18n.ts._ago.justNow,
		});
		body = mode === 'detail' ? `${absolute} (${relative})` : relative;
	}

	return {
		body,
		absolute,
		className: cx(
			colored && ago > 60 * 60 * 24 * 90 && styles.timeOld1,
			colored && ago > 60 * 60 * 24 * 180 && styles.timeOld2,
		),
	};
}

export function PakkiTime(props: PakkiTimeProps) {
	const { body, absolute, className } = usePakkiTime(props);
	return h('time', { title: absolute, className }, body);
}

export type PakkiUrlProps = {
	url: string;
	rel?: string;
	showUrlPreview?: boolean;
	navigationBehavior?: PakkiMfmNavigationBehavior;
};

function useMfmAnchor(url: string, navigationBehavior?: PakkiMfmNavigationBehavior) {
	const mfmCtx = usePakkiMfmContext();
	const localUrl = resolveMfmLocalUrl(mfmCtx);
	const navigate = usePakkiMfmNavigate(mfmCtx);
	const relative = maybeMakeRelative(url, localUrl);
	const self = relative !== url && relative !== '';
	const external = !self && resolveExternalLink(url, localUrl) != null;
	const anchor = {
		href: self ? relative : url,
		target: self ? undefined : '_blank',
		className: cx(styles.urlRoot, external ? '_pakkiExternalLink' : '_link'),
		onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
			if (external) handleExternalLinkClick(ev);
			ev.stopPropagation();
			if (self && shouldHandleSpaNavigation(ev)) {
				ev.preventDefault();
				navigate(relative, navigationBehavior);
			}
		},
	};
	const icon = external && h('i', { className: cx(styles.urlIcon, 'ti ti-external-link'), 'aria-hidden': true });
	return { mfmCtx, self, anchor, icon };
}

export function PakkiUrl({
	url,
	rel = 'nofollow noopener',
	showUrlPreview = true,
	navigationBehavior,
}: PakkiUrlProps) {
	const { mfmCtx, self, anchor, icon } = useMfmAnchor(url, navigationBehavior);
	const parsed = useMemo(() => {
		try {
			return parseUrlForDisplay(url);
		} catch {
			return null;
		}
	}, [url]);

	return h('a', {
		...anchor,
		rel,
		onContextMenu: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
			ev.stopPropagation();
			if (self) {
				mfmCtx?.onContextMenuLink?.(anchor.href, ev);
			}
		},
		onMouseEnter: showUrlPreview && mfmCtx?.onUrlPreviewEnter
			? (ev: ReactMouseEvent<HTMLAnchorElement>) => mfmCtx.onUrlPreviewEnter?.(url, ev.currentTarget)
			: undefined,
		onMouseLeave: showUrlPreview && mfmCtx?.onUrlPreviewLeave
			? () => mfmCtx.onUrlPreviewLeave?.()
			: undefined,
	},
	parsed
		? [
			!self && h('span', { key: 'schema', className: styles.urlSchema }, `${parsed.schema}//`),
			!self && h('span', { key: 'host', className: styles.urlHostname }, parsed.hostname),
			!self && parsed.port !== '' && `:${parsed.port}`,
			parsed.pathname === '/' && self && h('span', { key: 'self', className: styles.urlSelf }, parsed.hostname),
			parsed.pathname !== '' && h('span', { key: 'path', className: styles.urlPathname },
				self ? parsed.pathname.substring(1) : parsed.pathname,
			),
			h('span', { key: 'query', className: styles.urlQuery }, parsed.query),
			h('span', { key: 'hash', className: styles.urlHash }, parsed.hash),
		]
		: url,
	icon,
	);
}

export type PakkiLinkProps = {
	url: string;
	rel?: string | null;
	navigationBehavior?: PakkiMfmNavigationBehavior;
	children?: ReactNode;
};

export function PakkiLink({
	url,
	rel = 'nofollow noopener',
	navigationBehavior,
	children,
}: PakkiLinkProps) {
	const { mfmCtx, self, anchor, icon } = useMfmAnchor(url, navigationBehavior);

	return h('a', {
		...anchor,
		className: cx(anchor.className, styles.labeledLink),
		rel: rel ?? 'nofollow noopener',
		title: url,
		onMouseEnter: mfmCtx?.onUrlPreviewEnter
			? (ev: ReactMouseEvent<HTMLAnchorElement>) => mfmCtx.onUrlPreviewEnter?.(url, ev.currentTarget)
			: undefined,
		onMouseLeave: mfmCtx?.onUrlPreviewLeave
			? () => mfmCtx.onUrlPreviewLeave?.()
			: undefined,
		onContextMenu: self && mfmCtx?.onContextMenuLink
			? (ev: ReactMouseEvent<HTMLAnchorElement>) => {
				ev.stopPropagation();
				mfmCtx.onContextMenuLink?.(anchor.href, ev);
			}
			: undefined,
	},
	children,
	icon,
	);
}

export type PakkiMentionProps = {
	username: string;
	host: string;
	navigationBehavior?: PakkiMfmNavigationBehavior;
};

export function PakkiMention({
	username,
	host,
	navigationBehavior,
}: PakkiMentionProps) {
	const mfmCtx = usePakkiMfmContext();
	const localHost = resolveMfmLocalHost(mfmCtx);
	const navigate = usePakkiMfmNavigate(mfmCtx);

	const unicodeHost = toUnicodeHost(host);
	const isLocalMention = normalizeAsciiHost(host) === normalizeAsciiHost(localHost);
	const canonical = isLocalMention ? `@${username}` : `@${username}@${unicodeHost}`;
	const to = `/${canonical}`;
	const currentUser = mfmCtx?.currentUser;
	const isMe = currentUser != null && (
		`@${username}@${unicodeHost}`.toLowerCase() === `@${currentUser.username}@${toUnicodeHost(localHost)}`.toLowerCase()
	);
	const rawAvatar = `/avatar/@${username}@${host}`;
	const useStaticAvatar = Boolean(mfmCtx?.disableShowingAnimatedImages || mfmCtx?.dataSaverAvatar);
	const avatarUrl = useStaticAvatar && mfmCtx?.getStaticImageUrl
		? mfmCtx.getStaticImageUrl(rawAvatar)
		: rawAvatar;

	return h('a', {
		href: to,
		className: cx(styles.mentionRoot, isMe && styles.mentionIsMe),
		'data-pakki-profile-source': '',
		onContextMenu: mfmCtx?.onContextMenuLink
			? (ev: ReactMouseEvent<HTMLAnchorElement>) => {
				ev.stopPropagation();
				mfmCtx.onContextMenuLink?.(to, ev);
			}
			: undefined,
		onMouseEnter: mfmCtx?.onUserPreviewEnter
			? (ev: ReactMouseEvent<HTMLAnchorElement>) => mfmCtx.onUserPreviewEnter?.(canonical, ev.currentTarget)
			: undefined,
		onMouseLeave: mfmCtx?.onUserPreviewLeave
			? () => mfmCtx.onUserPreviewLeave?.()
			: undefined,
		onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
			ev.stopPropagation();
			if (shouldHandleSpaNavigation(ev)) {
				ev.preventDefault();
				navigate(to, navigationBehavior);
			}
		},
	},
	h('img', { className: styles.mentionIcon, 'data-pakki-profile-part': 'avatar', src: avatarUrl, alt: '' }),
	h('span', { 'data-pakki-profile-part': 'acct' },
		h('span', null, `@${username}`),
		host !== localHost && h('span', { className: styles.mentionHost }, `@${unicodeHost}`),
	),
	);
}

export type PakkiCodeInlineProps = {
	code: string;
};

export function PakkiCodeInline({ code }: PakkiCodeInlineProps) {
	return h('code', { className: styles.codeInlineRoot }, code);
}

export type PakkiCodeProps = {
	code: string;
	forceShow?: boolean;
	copyButton?: boolean;
	withOuterStyle?: boolean;
	lang?: string;
};

export function PakkiCode({
	code,
	forceShow = false,
	copyButton = true,
	withOuterStyle = true,
	lang,
}: PakkiCodeProps) {
	const mfmCtx = usePakkiMfmContext();
	const darkMode = usePakkiSnapshotField('darkMode') ?? false;
	const [show, setShow] = useState(() => (forceShow ? true : !mfmCtx?.dataSaverCode));
	const [highlightedHtml, setHighlightedHtml] = useState<string | null>(null);
	const highlightContainerRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		setShow(forceShow ? true : !mfmCtx?.dataSaverCode);
	}, [forceShow, mfmCtx?.dataSaverCode]);

	useEffect(() => {
		if (!show || !lang || !mfmCtx?.renderHighlightedCode) {
			setHighlightedHtml(null);
			return;
		}
		let cancelled = false;
		void mfmCtx.renderHighlightedCode(code, lang, { darkMode, withOuterStyle }).then((html) => {
			if (!cancelled) setHighlightedHtml(html);
		}).catch(() => {
			if (!cancelled) setHighlightedHtml(null);
		});
		return () => {
			cancelled = true;
		};
	}, [code, darkMode, lang, mfmCtx, show, withOuterStyle]);

	useLayoutEffect(() => {
		if (highlightContainerRef.current && highlightedHtml != null) {
			highlightContainerRef.current.innerHTML = highlightedHtml;
		}
	}, [highlightedHtml]);

	return h('div', { className: styles.codeBlockRoot },
		copyButton && h('button', {
			type: 'button',
			className: cx('_button', styles.codeBlockCopyButton, withOuterStyle && styles.withOuterStyle),
			'aria-label': pakkiI18n.ts.copy,
			onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
				ev.stopPropagation();
				copyMfmText(mfmCtx, code);
			},
		}, h('i', { className: 'ti ti-copy' })),
		show && lang && highlightedHtml != null
			? h('div', {
				ref: highlightContainerRef,
				className: cx(
					'_selectable',
					styles.codeHighlightHost,
					withOuterStyle && styles.codeHighlightOuter,
					darkMode ? styles.codeHighlightDark : styles.codeHighlightLight,
				),
			})
			: show
				? h('pre', {
					className: cx('_selectable', styles.codeBlockFallbackRoot, withOuterStyle && styles.outerStyle),
				}, h('code', { className: styles.codeBlockFallbackCode }, code))
				: h('button', {
					type: 'button',
					className: styles.codePlaceholderRoot,
					onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
						ev.stopPropagation();
						setShow(true);
					},
				},
				h('div', { className: styles.codePlaceholderContainer },
					h('div', null, h('i', { className: 'ti ti-code' }), ' ', pakkiI18n.ts.code),
					h('div', null, pakkiI18n.ts.clickToShow),
				),
				),
	);
}

export type PakkiGoogleProps = {
	q: string;
};

export function PakkiGoogle({ q }: PakkiGoogleProps) {
	const [query, setQuery] = useState(q);

	useEffect(() => {
		setQuery(q);
	}, [q]);

	const handleSearch = useCallback((ev: ReactMouseEvent<HTMLButtonElement>) => {
		ev.stopPropagation();
		if (typeof window === 'undefined') return;
		const sp = new URLSearchParams();
		sp.append('q', query);
		window.open(`https://www.google.com/search?${sp.toString()}`, '_blank', 'noopener');
	}, [query]);

	return h('div', { className: styles.googleRoot },
		h('input', {
			className: styles.googleInput,
			type: 'search',
			value: query,
			placeholder: q,
			onChange: (ev: ChangeEvent<HTMLInputElement>) => setQuery(ev.target.value),
			onClick: (ev: ReactMouseEvent<HTMLInputElement>) => ev.stopPropagation(),
		}),
		h('button', {
			type: 'button',
			className: styles.googleButton,
			onClick: handleSearch,
		}, h('i', { className: 'ti ti-search' }), ' ', pakkiI18n.ts.searchByGoogle),
	);
}

type SparkleParticle = {
	id: number;
	x: number;
	y: number;
	size: number;
	dur: number;
	color: string;
};

const SPARKLE_COLORS = ['#FF1493', '#00FFFF', '#FFE202', '#FFE202', '#FFE202'];
const SPARKLE_PATH = 'M29.427,2.011C29.721,0.83 30.782,0 32,0C33.218,0 34.279,0.83 34.573,2.011L39.455,21.646C39.629,22.347 39.991,22.987 40.502,23.498C41.013,24.009 41.653,24.371 42.354,24.545L61.989,29.427C63.17,29.721 64,30.782 64,32C64,33.218 63.17,34.279 61.989,34.573L42.354,39.455C41.653,39.629 41.013,39.991 40.502,40.502C39.991,41.013 39.629,41.653 39.455,42.354L34.573,61.989C34.279,63.17 33.218,64 32,64C30.782,64 29.721,63.17 29.427,61.989L24.545,42.354C24.371,41.653 24.009,41.013 23.498,40.502C22.987,39.991 22.347,39.629 21.646,39.455L2.011,34.573C0.83,34.279 0,33.218 0,32C0,30.782 0.83,29.721 2.011,29.427L21.646,24.545C22.347,24.371 22.987,24.009 23.498,23.498C24.009,22.987 24.371,22.347 24.545,21.646L29.427,2.011Z';

export function PakkiSparkle({ children }: { children?: ReactNode }) {
	const [particles, setParticles] = useState<SparkleParticle[]>([]);
	const [boxSize, setBoxSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
	const boxSizeRef = useRef(boxSize);
	boxSizeRef.current = boxSize;

	const elRef = useRef<HTMLSpanElement | null>(null);
	const particleIdRef = useRef(0);
	const timersRef = useRef(new Set<number>());
	const animatedElsRef = useRef(new WeakSet<SVGPathElement>());
	const animationsRef = useRef(new Set<Animation>());

	const animateParticle = useCallback((node: SVGPathElement | null, particle: SparkleParticle) => {
		if (!node || animatedElsRef.current.has(node)) return;
		animatedElsRef.current.add(node);
		if (typeof node.animate !== 'function') return;
		const animation = node.animate({
			rotate: ['0deg', '360deg'],
			scale: ['0', particle.size.toString(), '0'],
		}, {
			duration: particle.dur,
			easing: 'linear',
		});
		animationsRef.current.add(animation);
		const finish = () => {
			if (!animationsRef.current.delete(animation)) return;
			setParticles((prev) => prev.filter((item) => item.id !== particle.id));
		};
		void animation.finished.then(finish, finish);
	}, []);

	useEffect(() => {
		const target = elRef.current;
		if (!target || typeof window === 'undefined') return undefined;

		let active = true;
		let visible = false;
		let running = false;

		const pause = () => {
			running = false;
			for (const timer of timersRef.current) window.clearTimeout(timer);
			timersRef.current.clear();
			for (const animation of animationsRef.current) animation.cancel();
			animationsRef.current.clear();
			setParticles([]);
		};

		const spawn = () => {
			if (!running) return;
			const sizeFactor = Math.random();
			const particle: SparkleParticle = {
				id: ++particleIdRef.current,
				x: Math.random() * (boxSizeRef.current.width - 64),
				y: Math.random() * (boxSizeRef.current.height - 64),
				size: 0.2 + ((sizeFactor / 10) * 3),
				dur: 1000 + (sizeFactor * 1000),
				color: SPARKLE_COLORS[Math.floor(Math.random() * SPARKLE_COLORS.length)]!,
			};
			setParticles((prev) => [...prev, particle]);
			const timer = window.setTimeout(() => {
				timersRef.current.delete(timer);
				spawn();
			}, 500 + Math.random() * 500);
			timersRef.current.add(timer);
		};

		const syncVisibility = () => {
			const shouldRun = active && visible && window.document.visibilityState === 'visible';
			if (shouldRun && !running) {
				running = true;
				spawn();
			} else if (!shouldRun && running) {
				pause();
			}
		};

		const ro = typeof ResizeObserver !== 'undefined'
			? new ResizeObserver(() => {
				if (!elRef.current) return;
				const nextWidth = elRef.current.offsetWidth + 64;
				const nextHeight = elRef.current.offsetHeight + 64;
				setBoxSize((prev) => (
					prev.width === nextWidth && prev.height === nextHeight
						? prev
						: { width: nextWidth, height: nextHeight }
				));
			})
			: null;
		ro?.observe(target);

		const intersection = typeof IntersectionObserver !== 'undefined'
			? new IntersectionObserver((entries) => {
				visible = entries.some((entry) => entry.isIntersecting);
				syncVisibility();
			})
			: null;
		intersection?.observe(target);

		window.document.addEventListener('visibilitychange', syncVisibility);

		return () => {
			active = false;
			visible = false;
			pause();
			ro?.disconnect();
			intersection?.disconnect();
			window.document.removeEventListener('visibilitychange', syncVisibility);
		};
	}, []);

	return h('span', { className: styles.sparkleRoot },
		h('span', { ref: elRef, style: { display: 'inline-block' } }, children),
		particles.map((particle) => h('svg', {
			key: particle.id,
			width: boxSize.width,
			height: boxSize.height,
			viewBox: `0 0 ${boxSize.width} ${boxSize.height}`,
			xmlns: 'http://www.w3.org/2000/svg',
			style: { position: 'absolute', top: '-32px', left: '-32px', pointerEvents: 'none' },
		},
		h('path', {
			ref: (node: SVGPathElement | null) => animateParticle(node, particle),
			style: { translate: `${particle.x}px ${particle.y}px` },
			className: styles.sparkleParticle,
			fill: particle.color,
			d: SPARKLE_PATH,
		}),
		)),
	);
}
