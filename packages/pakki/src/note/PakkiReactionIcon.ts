/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef } from 'react';
import { isLocalCustomEmojiName, normalizeCustomEmojiName } from '@@/js/emoji-name.js';
import { buildPakkiCustomEmojiCatalog, usePakkiEmojiPickerRuntime } from '../emoji/emoji-catalog.js';
import { PakkiReactionTooltip } from '../emoji/PakkiReactionTooltip.js';
import { usePakkiMfmContext } from '../mfm/mfm-context.js';
import { PakkiCustomEmoji, PakkiEmoji } from '../mfm/PakkiMfmEmojiNodes.js';
import { mountPakkiOverlay } from '../overlays/PakkiOverlayHost.js';
import { h } from '../shell/h.js';
import type { CSSProperties } from 'react';

export type PakkiReactionIconProps = {
	reaction: string;
	noStyle?: boolean;
	emojiUrl?: string;
	withTooltip?: boolean;
	className?: string;
	style?: CSSProperties;
};

function normalizeReactionForTooltip(reaction: string): string {
	return reaction.replace(/^:([^:@\s]+):$/, ':$1@.:');
}

export function PakkiReactionIcon({
	reaction,
	noStyle = false,
	emojiUrl,
	withTooltip = false,
	className,
	style,
}: PakkiReactionIconProps) {
	const mfmCtx = usePakkiMfmContext();
	const emojiRuntime = usePakkiEmojiPickerRuntime();
	const wrapRef = useRef<HTMLSpanElement | null>(null);

	let resolvedEmojiUrl = emojiUrl;
	if (resolvedEmojiUrl == null && reaction[0] === ':') {
		const normalizedName = normalizeCustomEmojiName(reaction);
		if (isLocalCustomEmojiName(normalizedName, undefined) && !mfmCtx?.getLocalCustomEmojiUrl) {
			const catalog = buildPakkiCustomEmojiCatalog(emojiRuntime.customEmojis);
			resolvedEmojiUrl = catalog.customEmojisMap.get(normalizedName)?.url;
		}
	}

	useEffect(() => {
		if (!withTooltip || typeof window === 'undefined') {
			return undefined;
		}
		const wrap = wrapRef.current;
		if (!wrap) return undefined;

		let isHovering = false;
		let shouldIgnoreMouseover = false;
		let timeoutId: number | null = null;
		let autoHidingTimer: number | null = null;
		let activeHandle: ReturnType<typeof mountPakkiOverlay> | null = null;
		let boundEl: HTMLElement | null = null;

		const clearTimers = () => {
			if (timeoutId != null) {
				window.clearTimeout(timeoutId);
				timeoutId = null;
			}
			if (autoHidingTimer != null) {
				window.clearInterval(autoHidingTimer);
				autoHidingTimer = null;
			}
		};

		const close = () => {
			if (activeHandle != null) {
				const handleToClose = activeHandle;
				activeHandle = null;
				const currentAnchor = boundEl;
				handleToClose.update((dispose) => h(PakkiReactionTooltip, {
					showing: false,
					reaction: normalizeReactionForTooltip(reaction),
					anchorElement: currentAnchor,
					emojiUrl: resolvedEmojiUrl,
					onClosed: dispose,
				}));
			}
		};

		const open = () => {
			close();
			if (!isHovering) return;
			const el = boundEl;
			if (el == null || !window.document.body.contains(el)) return;

			const tooltipReaction = normalizeReactionForTooltip(reaction);
			activeHandle = mountPakkiOverlay((dispose) => h(PakkiReactionTooltip, {
				showing: true,
				reaction: tooltipReaction,
				anchorElement: el,
				emojiUrl: resolvedEmojiUrl,
				onClosed: () => {
					activeHandle = null;
					dispose();
				},
			}));

			autoHidingTimer = window.setInterval(() => {
				if (boundEl == null || !window.document.body.contains(boundEl)) {
					if (!isHovering) return;
					isHovering = false;
					clearTimers();
					close();
				}
			}, 1000);
		};

		const onMouseover = () => {
			if (isHovering || shouldIgnoreMouseover) return;
			isHovering = true;
			timeoutId = window.setTimeout(open, 300);
		};

		const onMouseleave = () => {
			if (!isHovering) return;
			isHovering = false;
			clearTimers();
			close();
		};

		const onTouchstart = () => {
			shouldIgnoreMouseover = true;
			if (isHovering) return;
			isHovering = true;
			timeoutId = window.setTimeout(open, 300);
		};

		const onTouchend = () => {
			if (!isHovering) return;
			isHovering = false;
			clearTimers();
			close();
		};

		const onClick = () => {
			if (timeoutId != null) {
				window.clearTimeout(timeoutId);
				timeoutId = null;
			}
			isHovering = false;
			close();
		};

		const addListeners = (el: HTMLElement) => {
			el.addEventListener('mouseover', onMouseover, { passive: true });
			el.addEventListener('mouseleave', onMouseleave, { passive: true });
			el.addEventListener('touchstart', onTouchstart, { passive: true });
			el.addEventListener('touchend', onTouchend, { passive: true });
			el.addEventListener('click', onClick, { passive: true });
		};

		const removeListeners = (el: HTMLElement) => {
			el.removeEventListener('mouseover', onMouseover);
			el.removeEventListener('mouseleave', onMouseleave);
			el.removeEventListener('touchstart', onTouchstart);
			el.removeEventListener('touchend', onTouchend);
			el.removeEventListener('click', onClick);
		};

		const syncTarget = () => {
			const nextEl = wrap.firstElementChild instanceof HTMLElement ? wrap.firstElementChild : wrap;
			if (nextEl === boundEl) return;
			if (boundEl != null) {
				removeListeners(boundEl);
				onMouseleave();
			}
			boundEl = nextEl;
			addListeners(boundEl);
		};

		syncTarget();

		const observer = typeof window.MutationObserver === 'function'
			? new window.MutationObserver(syncTarget)
			: null;
		observer?.observe(wrap, { childList: true });

		return () => {
			observer?.disconnect();
			clearTimers();
			isHovering = false;
			if (activeHandle != null) {
				const staleHandle = activeHandle;
				activeHandle = null;
				staleHandle.dispose();
			}
			if (boundEl != null) {
				removeListeners(boundEl);
				boundEl = null;
			}
		};
	}, [reaction, resolvedEmojiUrl, withTooltip]);

	const iconNode = reaction[0] === ':'
		? h(PakkiCustomEmoji, {
			name: reaction,
			normal: true,
			noStyle,
			url: resolvedEmojiUrl,
			fallbackToImage: true,
			className,
			style,
		})
		: h(PakkiEmoji, {
			emoji: reaction,
			noStyle,
			className,
			style,
		});

	if (!withTooltip) {
		return iconNode;
	}

	return h('span', {
		ref: wrapRef,
		style: { display: 'contents' },
	}, iconNode);
}
