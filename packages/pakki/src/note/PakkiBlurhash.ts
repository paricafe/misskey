/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef, useState } from 'react';
import { evictPakkiDecodedImage, hasPakkiDecodedImage, markPakkiImageDecoded } from '../core/decoded-image-cache.js';
import { cx, h } from '../shell/h.js';
import { usePakkiNoteContext, usePakkiShouldAnimate } from './note-context.js';
import { PakkiBlurhashCanvas } from './PakkiBlurhashCanvas.js';
import { PakkiImageRetry, usePakkiImageReveal } from './use-pakki-image-reveal.js';
import styles from './pakki-blurhash.module.scss';
import type { PakkiBlurhashProps } from './PakkiBlurhashCanvas.js';
import type { CSSProperties, ReactNode } from 'react';

export { decodeBlurhashPixels } from './PakkiBlurhashCanvas.js';
export type { PakkiBlurhashProps };

export function PakkiBlurhash(props: PakkiBlurhashProps) {
	const noteCtx = usePakkiNoteContext();
	return h(PakkiBlurhashCanvas, { ...props, renderBlurhash: noteCtx?.renderBlurhash });
}

function SensitiveCover({ hidden, ready, ratio, children }: {
	hidden: boolean;
	ready: boolean;
	ratio?: string;
	children?: ReactNode;
}) {
	const animated = usePakkiShouldAnimate();
	const { coverRef, holding } = usePakkiImageReveal(hidden, ready, animated);
	if (!hidden && ready && !holding) return null;
	return h('div', {
		ref: coverRef,
		className: cx(styles.sensitiveCover, !hidden && ready && styles.revealing),
		style: { aspectRatio: ratio },
		'aria-hidden': true,
	}, children);
}

export type PakkiImgWithBlurhashProps = {
	src?: string | null;
	hash?: string | null;
	alt?: string | null;
	title?: string | null;
	height?: number;
	width?: number;
	cover?: boolean;
	forceBlurhash?: boolean;
	sensitive?: boolean;
	solidPlaceholder?: boolean;
	onlyAvgColor?: boolean;
	loading?: 'eager' | 'lazy';
	fetchPriority?: 'high' | 'low' | 'auto';
	marker?: string;
	className?: string;
	style?: CSSProperties;
};

export function PakkiImgWithBlurhash({
	src = null,
	hash = null,
	alt = '',
	title = null,
	height = 64,
	width = 64,
	cover = true,
	forceBlurhash = false,
	sensitive = false,
	solidPlaceholder = false,
	onlyAvgColor = false,
	loading,
	fetchPriority,
	marker,
	className,
	style,
}: PakkiImgWithBlurhashProps) {
	const imgRef = useRef<HTMLImageElement | null>(null);
	const mountedRef = useRef(true);
	const currentSrcRef = useRef(src);
	const decodeTokenRef = useRef(0);
	currentSrcRef.current = src;
	const effectiveLoading = loading ?? (sensitive ? 'eager' : 'lazy');
	const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
	const [failedSrc, setFailedSrc] = useState<string | null>(null);
	const [evictedSrc, setEvictedSrc] = useState<string | null>(null);
	const failed = Boolean(src && failedSrc === src);
	const cachedReady = Boolean(!sensitive && src && evictedSrc !== src && hasPakkiDecodedImage(src));

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			decodeTokenRef.current += 1;
		};
	}, []);

	const revealImage = (targetSrc: string) => {
		markPakkiImageDecoded(targetSrc);
		setEvictedSrc(prev => (prev === targetSrc ? null : prev));
		setLoadedSrc(targetSrc);
	};

	const decodeAndReveal = (img: HTMLImageElement | null, targetSrc: string, fromLoadEvent: boolean) => {
		if (!img || typeof img.decode !== 'function') {
			if (fromLoadEvent) revealImage(targetSrc);
			return;
		}
		const token = ++decodeTokenRef.current;
		void img.decode().then(
			() => {
				if (!mountedRef.current || currentSrcRef.current !== targetSrc || decodeTokenRef.current !== token) return;
				revealImage(targetSrc);
			},
			() => {
				if (!mountedRef.current || currentSrcRef.current !== targetSrc || decodeTokenRef.current !== token) return;
				if (fromLoadEvent && img.complete && img.naturalWidth > 0) {
					revealImage(targetSrc);
				} else if (sensitive && img.complete && !img.naturalWidth) {
					evictPakkiDecodedImage(targetSrc);
					setEvictedSrc(targetSrc);
					setFailedSrc(targetSrc);
				}
			},
		);
	};

	useEffect(() => {
		decodeTokenRef.current += 1;
		setLoadedSrc(prev => (prev === src ? prev : null));
		setFailedSrc(prev => (prev === src ? prev : null));
		setEvictedSrc(prev => (prev === src ? prev : null));
		if (!src || failed || cachedReady) return;
		const img = imgRef.current;
		const shouldDecodeNow = Boolean(img && (effectiveLoading === 'eager' || (img.complete && img.naturalWidth > 0)));
		if (img && shouldDecodeNow) {
			decodeAndReveal(img, src, false);
		}
		return () => {
			decodeTokenRef.current += 1;
		};
	}, [cachedReady, effectiveLoading, failed, sensitive, src]);

	const ready = Boolean(src && (loadedSrc === src || cachedReady) && !failed);
	const hide = !ready || forceBlurhash;
	const lazyHiddenWhileLoading = hide && !forceBlurhash && effectiveLoading === 'lazy';
	const placeholder = !solidPlaceholder && h(PakkiBlurhash, {
		blurhash: hash,
		height,
		width,
		onlyAvgColor,
		show: hide || sensitive,
		className: styles.canvas,
	});

	return h('div', {
		className: cx('chromatic-ignore', styles.root, cover && styles.cover, className),
		title: title ?? '',
		style,
	},
	sensitive
		? h(SensitiveCover, {
			hidden: forceBlurhash,
			ready,
			ratio: solidPlaceholder ? `${width} / ${height}` : undefined,
		}, placeholder)
		: placeholder,
	failed && !forceBlurhash && h(PakkiImageRetry, { onRetry: () => setFailedSrc(null) }),
	!failed && (!solidPlaceholder || src) && h('img', {
		key: src,
		ref: imgRef,
		height: height || undefined,
		width: width || undefined,
		className: styles.img,
		src: src ?? undefined,
		title: title ?? undefined,
		alt: alt ?? undefined,
		'data-marker': marker ?? undefined,
		loading: effectiveLoading,
		fetchPriority,
		decoding: 'async',
		draggable: false,
		tabIndex: -1,
		style: lazyHiddenWhileLoading
			? {
				WebkitUserDrag: 'none',
				position: 'absolute',
				inset: 0,
				opacity: 0,
				pointerEvents: 'none',
			}
			: {
				WebkitUserDrag: 'none',
				display: hide ? 'none' : undefined,
			},
		onLoad: (ev) => {
			if (!src) return;
			if (sensitive) {
				revealImage(src);
				return;
			}
			decodeAndReveal(ev.currentTarget, src, true);
		},
		onError: () => {
			if (src) {
				evictPakkiDecodedImage(src);
				setEvictedSrc(src);
				setLoadedSrc(prev => (prev === src ? null : prev));
			}
			if (sensitive) setFailedSrc(src);
		},
	}),
	);
}
