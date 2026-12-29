/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { char2fluentEmojiFilePath, char2twemojiFilePath } from '@@/js/emoji-base.js';
import {
	getCustomEmojiImagePath,
	isLocalCustomEmojiName,
	normalizeCustomEmojiName,
} from '@@/js/emoji-name.js';
import { abortUnloadedEmojiImg, isEmojiImageKnownLoaded, markEmojiImageLoaded } from '@@/js/emoji-picker-viewport.js';
import { resolveCustomEmojiRenderUrl } from '@@/js/emoji-render-url.js';
import { colorizeEmoji, getEmojiName } from '@@/js/emojilist.js';
import { pakkiI18n } from '../core/runtime.js';
import { ensurePakkiNotoEmojiFontLoaded, getBlobmojiStyle, getNotoGlyph } from '../emoji/emoji-glyphs.js';
import { DEFAULT_PAKKI_EMOJI_STYLE } from '../emoji/emoji-styles.js';
import { pakkiConfirm, pakkiPopupMenu } from '../overlays/PakkiOverlayHost.js';
import { cx, h } from '../shell/h.js';
import { copyMfmText, usePakkiMfmContext } from './mfm-context.js';
import styles from './pakki-mfm.module.scss';
import type { PakkiMenuItemInput } from '../overlays/PakkiMenu.js';
import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';

export type GetEmojiReactionAction = (emoji: string) => (() => void) | undefined;

function emojiReactionAction(menu: boolean | GetEmojiReactionAction, emoji: string, react?: ((emoji: string) => void) | null) {
	if (typeof menu === 'function') return menu(emoji);
	return menu && react ? () => react(emoji) : undefined;
}

export type PakkiEmojiProps = {
	emoji: string;
	menu?: boolean;
	menuReaction?: boolean | GetEmojiReactionAction;
	ignoreMuted?: boolean;
	noStyle?: boolean;
	eager?: boolean;
	fetchPriority?: 'high' | 'low';
	className?: string;
	style?: CSSProperties;
};

export function PakkiEmoji({
	emoji,
	menu = false,
	menuReaction = false,
	ignoreMuted = false,
	noStyle = false,
	eager = false,
	fetchPriority,
	className,
	style,
}: PakkiEmojiProps) {
	const mfmCtx = usePakkiMfmContext();
	const emojiStyle = mfmCtx?.emojiStyle ?? DEFAULT_PAKKI_EMOJI_STYLE;
	const isMuted = Boolean(mfmCtx?.isEmojiMuted?.(emoji));
	const shouldMute = isMuted && !ignoreMuted;
	const notoGlyph = !shouldMute && emojiStyle === 'noto' ? getNotoGlyph(emoji) : null;

	useEffect(() => {
		if (notoGlyph) {
			void ensurePakkiNotoEmojiFontLoaded();
		}
	}, [notoGlyph]);

	const computeTitle = useCallback((ev: ReactPointerEvent<HTMLElement>) => {
		ev.currentTarget.title = getEmojiName(emoji);
	}, [emoji]);

	const handleClick = useCallback((ev: ReactMouseEvent<HTMLElement>) => {
		if (!menu) return;
		ev.stopPropagation();
		const target = ev.currentTarget;
		const items: PakkiMenuItemInput[] = [
			{ type: 'label', text: emoji },
			{
				text: pakkiI18n.ts.copy,
				icon: 'ti ti-copy',
				action: () => copyMfmText(mfmCtx, emoji),
			},
		];
		const react = emojiReactionAction(menuReaction, emoji, mfmCtx?.onEmojiReact);
		if (react) {
			items.push({
				text: pakkiI18n.ts.doReaction,
				icon: 'ti ti-plus',
				action: react,
			});
		}
		items.push({ type: 'divider' });
		if (isMuted) {
			items.push({
				text: pakkiI18n.ts.emojiUnmute,
				icon: 'ti ti-mood-smile',
				action: async () => {
					const { canceled } = await pakkiConfirm({
						type: 'question',
						title: pakkiI18n.tsx.unmuteX({ x: emoji }),
					});
					if (!canceled) {
						await mfmCtx?.onUnmuteEmoji?.(emoji, emoji);
					}
				},
			});
		} else {
			items.push({
				text: pakkiI18n.ts.emojiMute,
				icon: 'ti ti-mood-off',
				action: async () => {
					const { canceled } = await pakkiConfirm({
						type: 'question',
						title: pakkiI18n.tsx.muteX({ x: emoji }),
					});
					if (!canceled) {
						await mfmCtx?.onMuteEmoji?.(emoji, emoji);
					}
				},
			});
		}
		items.push({
			text: pakkiI18n.ts.addToEmojiPalette,
			icon: 'ti ti-palette',
			action: () => mfmCtx?.onAddToEmojiPalette?.(emoji),
		});
		void pakkiPopupMenu(items, target);
	}, [emoji, isMuted, menu, menuReaction, mfmCtx]);

	const props = { style, onPointerEnter: computeTitle, onClick: handleClick };
	if (!shouldMute && emojiStyle === 'native') {
		return h('span', { ...props, className }, colorizeEmoji(emoji));
	}

	if (!shouldMute && (emojiStyle === 'blobmoji' || emojiStyle === 'noto')) {
		const tile = emojiStyle === 'blobmoji' ? getBlobmojiStyle(emoji) : null;
		if (tile || notoGlyph) {
			return h('span', {
				...props,
				className: cx(styles.emojiGlyph, !noStyle && styles.emojiRoot, className),
				role: 'img',
				'aria-label': emoji,
			}, tile
				? h('span', { className: styles.blobmoji, style: tile })
				: h('span', { className: styles.notoEmoji }, notoGlyph));
		}
	}

	return h('img', {
		...props,
		className: cx(!noStyle && styles.emojiRoot, className),
		src: shouldMute ? '/client-assets/unknown.png'
			: emojiStyle === 'fluent' || emojiStyle === 'fluentEmoji' ? char2fluentEmojiFilePath(emoji) : char2twemojiFilePath(emoji),
		alt: emoji,
		loading: eager ? 'eager' : 'lazy',
		fetchPriority,
		decoding: 'async',
	});
}

export type PakkiCustomEmojiProps = {
	name: string;
	normal?: boolean;
	noStyle?: boolean;
	host?: string | null;
	url?: string;
	useOriginalSize?: boolean;
	menu?: boolean;
	menuReaction?: boolean | GetEmojiReactionAction;
	fallbackToImage?: boolean;
	ignoreMuted?: boolean;
	eager?: boolean;
	fetchPriority?: 'high' | 'low';
	deferLoad?: boolean;
	cancelOnUnmount?: boolean;
	className?: string;
	style?: CSSProperties;
};

export function PakkiCustomEmoji({
	name,
	normal = false,
	noStyle = false,
	host,
	url: propUrl,
	useOriginalSize = false,
	menu = false,
	menuReaction = false,
	fallbackToImage = false,
	ignoreMuted = false,
	eager = false,
	fetchPriority,
	deferLoad = false,
	cancelOnUnmount = false,
	className,
	style,
}: PakkiCustomEmojiProps) {
	const mfmCtx = usePakkiMfmContext();
	const customEmojiName = normalizeCustomEmojiName(name);
	const isLocal = isLocalCustomEmojiName(customEmojiName, host);
	const muteKey = host && !host.includes('@') ? `${customEmojiName}@${host}` : customEmojiName;
	const isMuted = Boolean(mfmCtx?.isEmojiMuted?.(muteKey));
	const shouldMute = !ignoreMuted && isMuted;

	const rawUrl = propUrl
		?? (isLocal ? mfmCtx?.getLocalCustomEmojiUrl?.(customEmojiName) ?? null : getCustomEmojiImagePath(customEmojiName, host));

	const resolvedUrl = useMemo(() => resolveCustomEmojiRenderUrl({
		rawUrl,
		isLocal,
		useOriginalSize,
		disableShowingAnimatedImages: mfmCtx?.disableShowingAnimatedImages,
		getProxiedImageUrl: mfmCtx?.getProxiedImageUrl,
		getStaticImageUrl: mfmCtx?.getStaticImageUrl,
	}), [isLocal, mfmCtx, rawUrl, useOriginalSize]);

	const alt = `:${customEmojiName}:`;
	const [errored, setErrored] = useState(resolvedUrl == null);
	const [loadedUrl, setLoadedUrl] = useState<string | null>(() => (
		resolvedUrl && isEmojiImageKnownLoaded(resolvedUrl) ? resolvedUrl : null
	));
	const lastImgElRef = useRef<HTMLImageElement | null>(null);
	const cancelOnUnmountRef = useRef(cancelOnUnmount);
	const resolvedUrlRef = useRef(resolvedUrl);
	const isLoadedRef = useRef(false);
	cancelOnUnmountRef.current = cancelOnUnmount;
	resolvedUrlRef.current = resolvedUrl;
	const isKnownLoaded = Boolean(resolvedUrl && (loadedUrl === resolvedUrl || isEmojiImageKnownLoaded(resolvedUrl)));
	isLoadedRef.current = isKnownLoaded;

	useEffect(() => {
		setErrored(resolvedUrl == null);
		setLoadedUrl(resolvedUrl && isEmojiImageKnownLoaded(resolvedUrl) ? resolvedUrl : null);
	}, [resolvedUrl]);

	const setImgRef = useCallback((node: HTMLImageElement | null) => {
		if (node != null) {
			lastImgElRef.current = node;
			const currentUrl = resolvedUrlRef.current;
			if (currentUrl && node.complete && node.naturalWidth > 0) {
				markEmojiImageLoaded(currentUrl);
				isLoadedRef.current = true;
			}
			return;
		}
		const prev = lastImgElRef.current;
		lastImgElRef.current = null;
		if (cancelOnUnmountRef.current && !isLoadedRef.current && prev) {
			abortUnloadedEmojiImg(prev);
		}
	}, []);

	const handleClick = useCallback((ev: ReactMouseEvent<HTMLElement>) => {
		if (!menu) return;
		ev.stopPropagation();
		const target = ev.currentTarget;
		const titleEmojiName = isLocal ? `:${customEmojiName}:` : muteKey;
		const items: PakkiMenuItemInput[] = [
			{ type: 'label', text: `:${name}:` },
		];
		if (isLocal) {
			items.push({
				text: pakkiI18n.ts.copy,
				icon: 'ti ti-copy',
				action: () => copyMfmText(mfmCtx, `:${name}:`),
			});
		}
		const react = emojiReactionAction(menuReaction, `:${name}:`, mfmCtx?.onEmojiReact);
		if (react) {
			items.push({
				text: pakkiI18n.ts.doReaction,
				icon: 'ti ti-plus',
				action: react,
			});
		}
		if (isLocal && mfmCtx?.onOpenEmojiInfo) {
			items.push({ type: 'divider' }, {
				text: pakkiI18n.ts.info,
				icon: 'ti ti-info-circle',
				action: () => mfmCtx.onOpenEmojiInfo?.(customEmojiName),
			});
		}
		if (isMuted) {
			items.push({
				text: pakkiI18n.ts.emojiUnmute,
				icon: 'ti ti-mood-smile',
				action: async () => {
					const { canceled } = await pakkiConfirm({
						type: 'question',
						title: pakkiI18n.tsx.unmuteX({ x: titleEmojiName }),
					});
					if (!canceled) {
						await mfmCtx?.onUnmuteEmoji?.(muteKey, titleEmojiName);
					}
				},
			});
		} else {
			items.push({
				text: pakkiI18n.ts.emojiMute,
				icon: 'ti ti-mood-off',
				action: async () => {
					const { canceled } = await pakkiConfirm({
						type: 'question',
						title: pakkiI18n.tsx.muteX({ x: titleEmojiName }),
					});
					if (!canceled) {
						await mfmCtx?.onMuteEmoji?.(muteKey, titleEmojiName);
					}
				},
			});
		}
		if (isLocal && mfmCtx?.onAddToEmojiPalette) {
			items.push({
				text: pakkiI18n.ts.addToEmojiPalette,
				icon: 'ti ti-palette',
				action: () => mfmCtx.onAddToEmojiPalette?.(`:${name}:`),
			});
		}
		const canEdit = Boolean(mfmCtx?.currentUser?.isModerator ?? mfmCtx?.currentUser?.isAdmin);
		if (canEdit && isLocal && mfmCtx?.onEditEmoji) {
			items.push({ type: 'divider' }, {
				text: pakkiI18n.ts.edit,
				icon: 'ti ti-pencil',
				action: () => mfmCtx.onEditEmoji?.(name),
			});
		}
		void pakkiPopupMenu(items, target);
	}, [customEmojiName, isLocal, isMuted, menu, menuReaction, mfmCtx, muteKey, name]);

	const imgClass = cx(
		!noStyle && styles.customEmojiRoot,
		!noStyle && normal && styles.customEmojiNormal,
		noStyle && styles.customEmojiNoStyle,
		className,
	);

	if (shouldMute) {
		return h('img', {
			className: imgClass,
			src: '/client-assets/unknown.png',
			title: alt,
			draggable: false,
			style: { WebkitUserDrag: 'none', ...style },
			onClick: handleClick,
		});
	}

	if (errored && fallbackToImage) {
		return h('img', {
			className: imgClass,
			src: '/client-assets/dummy.png',
			title: alt,
			draggable: false,
			style: { WebkitUserDrag: 'none', ...style },
		});
	}

	if (errored) {
		return h('span', { className, style }, `:${customEmojiName}:`);
	}

	if (deferLoad && resolvedUrl && !isKnownLoaded) {
		return h('span', {
			className: imgClass,
			style,
			title: alt,
			'data-deferred-emoji': 'true',
			onClick: handleClick,
		});
	}

	return h('img', {
		ref: setImgRef,
		className: imgClass,
		style,
		src: resolvedUrl,
		alt,
		title: alt,
		loading: eager ? 'eager' : 'lazy',
		fetchPriority,
		decoding: 'async',
		draggable: false,
		onError: (ev) => {
			if (ev.currentTarget !== lastImgElRef.current) return;
			setErrored(true);
		},
		onLoad: (ev) => {
			if (ev.currentTarget !== lastImgElRef.current) return;
			setErrored(false);
			if (resolvedUrl) {
				markEmojiImageLoaded(resolvedUrl);
				setLoadedUrl(resolvedUrl);
			}
		},
		onClick: handleClick,
	});
}
