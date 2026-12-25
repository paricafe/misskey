/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useLayoutEffect, useRef, useState } from 'react';
import { PAKKI_LAYER_BANDS } from '../core/pakki-layers.js';
import { PAKKI_EASING, onPakkiMotionInterrupt, shouldAnimatePakki } from '../core/pakki-motion.js';
import { clearProfileSource, findReturnRoot, historyKey, measurePart, parts, profileSource } from './pakki-profile-origin.js';
import type { Arrival, Origin, Part } from './pakki-profile-origin.js';

export { capturePakkiProfile } from './pakki-profile-origin.js';

function movement(part: Part, from: Origin, to: Origin, stacked: boolean): Keyframe[] {
	const scale = part === 'avatar' ? from.rect.width / to.rect.width : from.font / to.font;
	const x = from.rect.left - to.rect.left;
	const extraHeight = to.rect.height * scale - from.rect.height;
	const wraps = stacked && part === 'name' && extraHeight > from.rect.height * 0.5;
	const y = from.rect.top - to.rect.top + (from.rect.height - to.rect.height + (wraps ? extraHeight : 0)) / 2;
	// On narrow cards the title moves below the portrait. Leave a clear path for the text.
	const arc = stacked && part === 'avatar' && x < 0;
	const animateColor = Boolean(from.color) && Boolean(to.color) && from.color !== to.color;
	const steps = arc || wraps ? 12 : 1;
	return Array.from({ length: steps + 1 }, (_, i) => {
		const t = i / steps;
		const bend = 4 * t * (1 - t);
		const dx = x * (1 - t) + (arc ? bend * x / 4 : wraps ? bend * 30 : 0);
		const dy = y * (1 - t) - (arc ? bend * Math.min(26, Math.abs(y) / 4) : 0);
		const frame: Keyframe = {
			transform: `translate3d(${dx}px,${dy}px,0) scale(${scale + (1 - scale) * t})`,
		};
		if (animateColor && i === 0) frame.color = from.color;
		if (animateColor && i === steps) frame.color = to.color;
		if (wraps) frame.clipPath = `inset(0 0 ${(1 - t) * extraHeight / scale}px 0)`;
		return frame;
	});
}

// The drawer translates and clips the entire page, including fixed descendants.
function liftProfilePart(el: HTMLElement, rect: DOMRect) {
	const copy = el.cloneNode(true) as HTMLElement;
	const style = getComputedStyle(el);
	copy.inert = true;
	copy.setAttribute('aria-hidden', 'true');
	copy.style.setProperty('position', 'fixed', 'important');
	Object.assign(copy.style, {
		inset: 'auto', margin: '0', pointerEvents: 'none',
		top: `${rect.top}px`, left: `${rect.left}px`, width: `${rect.width}px`, height: `${rect.height}px`,
		font: style.font, color: style.color, textShadow: style.textShadow, textAlign: style.textAlign, letterSpacing: style.letterSpacing,
		whiteSpace: style.whiteSpace, overflowWrap: style.overflowWrap,
		transformOrigin: 'left center', zIndex: String(PAKKI_LAYER_BANDS.shellChrome),
	});
	window.document.body.append(copy);
	el.style.visibility = 'hidden';
	return { copy, restore: () => {
		copy.remove();
		el.style.visibility = '';
	} };
}

function liftBanner(card: HTMLElement) {
	const banner = card.querySelector<HTMLElement>('[data-pakki-user-banner]');
	if (!banner) return null;
	const rect = banner.getBoundingClientRect();
	if (rect.top < 0 || !rect.height) return null;
	const lifted = liftProfilePart(banner, rect);
	const style = getComputedStyle(banner);
	lifted.copy.style.borderRadius = style.borderRadius;
	lifted.copy.style.setProperty('corner-shape', style.getPropertyValue('corner-shape'));
	return lifted;
}

function visibleParts(root: HTMLElement) {
	return parts.flatMap(part => {
		const item = measurePart(root, part);
		if (!item || item.rect.bottom <= 0 || item.rect.top >= window.innerHeight) return [];
		return [{ part, item }];
	});
}

function departingIdentity(card: HTMLElement) {
	const heading = visibleParts(card);
	if (heading.length) return heading;
	// After scrolling past the banner, only use a post by the profile owner.
	const page = card.closest('[data-pakki-user-page]');
	for (const post of page?.querySelectorAll<HTMLElement>('article[data-pakki-profile-note]') ?? []) {
		const avatar = post.querySelector<HTMLElement>('[data-pakki-avatar-id]');
		if (!avatar || avatar.dataset.pakkiAvatarId !== card.dataset.pakkiUserProfileCard) continue;
		const rect = avatar.getBoundingClientRect();
		if (rect.top >= 0 && rect.bottom <= window.innerHeight && rect.height > 0) return visibleParts(post);
	}
	return [];
}

function returnToSource(card: HTMLElement, arrival: Arrival) {
	const { anchor } = arrival;
	if (!anchor.selector || anchor.history !== historyKey() || !shouldAnimatePakki()) return;
	const identity = departingIdentity(card);
	if (!identity.length) return;

	const entering = card.hasAttribute('data-pakki-profile-entering');
	const backdrop = entering ? null : liftBanner(card);
	const copies = identity.map(({ part, item }) => {
		const { copy, restore } = liftProfilePart(item.el, item.rect);
		if (part === 'acct' && item.el.closest('[data-pakki-user-profile-card]') && copy.lastElementChild instanceof HTMLElement) {
			const host = item.el.lastElementChild;
			if (host && getComputedStyle(host).color === item.color) copy.lastElementChild.style.color = 'inherit';
		}
		if (entering && part !== 'avatar') {
			const style = getComputedStyle(item.el);
			const scale = item.rect.width / parseFloat(style.width);
			if (Number.isFinite(scale)) {
				item.font *= scale;
				copy.style.fontSize = `${item.font}px`;
				copy.style.lineHeight = `${parseFloat(style.lineHeight) * scale}px`;
			}
		}
		copy.dataset.pakkiProfileReturn = part;
		return { part, item, copy, restore };
	});

	const avatar = copies.find(entry => entry.part === 'avatar')?.item.rect;
	const name = copies.find(entry => entry.part === 'name')?.item.rect;
	const stacked = Boolean(name && avatar && name.top >= avatar.bottom);
	const duration = entering ? 240 : 360;
	const animations: Animation[] = [];
	const abort = new AbortController();
	const started = performance.now();
	let frame = 0;
	// Run after the router's scroll restoration observer in the same paint.
	const observer = new MutationObserver(() => queueMicrotask(land));
	const finish = () => {
		observer.disconnect();
		abort.abort();
		window.cancelAnimationFrame(frame);
		window.clearTimeout(timeout);
		for (const animation of animations) animation.cancel();
		for (const entry of copies) entry.restore();
		backdrop?.restore();
	};
	const timeout = window.setTimeout(finish, duration + 350);
	onPakkiMotionInterrupt(finish, abort.signal);

	// The old page disappears before the virtual list has mounted and restored scroll.
	const land = () => {
		if (abort.signal.aborted || animations.length) return;
		window.cancelAnimationFrame(frame);
		if (historyKey() !== anchor.history || !shouldAnimatePakki()) return finish();
		const root = !card.isConnected ? findReturnRoot(anchor) : null;
		const scrollTop = root?.closest('[data-pakki-shell]')?.scrollTop ?? 0;
		if ((!root || Math.abs(scrollTop - anchor.scrollTop) > 2) && performance.now() - started < 125) {
			frame = window.requestAnimationFrame(land);
			return;
		}

		observer.disconnect();
		const targets = copies.map(({ part }) => {
			if (!root || (anchor.compact && part !== 'avatar')) return null;
			const target = measurePart(root, part, anchor.compact);
			return target && target.rect.top < window.innerHeight && target.rect.bottom > 0 ? target : null;
		});
		const landing = targets.find(target => target != null);
		const play = (el: HTMLElement, frames: Keyframe[], easing = 'linear') => {
			animations.push(el.animate(frames, { duration: landing ? duration : 150, easing, fill: 'both' }));
		};
		for (const [index, { part, item, copy }] of copies.entries()) {
			const target = targets[index];
			if (target) {
				play(copy, movement(part, target, item, stacked).reverse(), PAKKI_EASING.move);
				play(target.el, [{ opacity: 0 }, { opacity: 0, offset: 0.72 }, { opacity: getComputedStyle(target.el).opacity }]);
				play(copy, [{ opacity: 1 }, { opacity: 1, offset: 0.72 }, { opacity: 0 }]);
			} else if (landing) {
				const dx = landing.rect.left - item.rect.left;
				const dy = landing.rect.top - item.rect.top;
				play(copy, [
					{ transform: 'none', opacity: 1 },
					{ transform: `translate3d(${dx}px,${dy}px,0) scale(.65)`, opacity: 0, offset: 0.72 },
					{ opacity: 0 },
				], PAKKI_EASING.move);
			} else {
				play(copy, [{ opacity: 1 }, { opacity: 0 }]);
			}
			const host = copy.lastElementChild;
			if (part === 'acct' && !arrival.acct.includes('@') && host instanceof HTMLElement) {
				play(host, [{ opacity: getComputedStyle(host).opacity }, { opacity: 0, offset: 0.35 }, { opacity: 0 }]);
			}
		}
		const page = root?.closest<HTMLElement>('main');
		if (backdrop) {
			animations.push(backdrop.copy.animate([{ opacity: 1 }, { opacity: 0 }], {
				duration: 160, easing: 'ease-out', fill: 'both',
			}));
		}
		if (landing && page) {
			animations.push(page.animate([{ opacity: 0.16 }, { opacity: 1 }], {
				duration: duration * 0.72, easing: 'ease-in-out',
			}));
		}
		animations[0].addEventListener('finish', finish, { once: true });
	};
	const shell = card.closest('[data-pakki-shell]');
	if (shell) observer.observe(shell, { childList: true, subtree: true });
	frame = window.requestAnimationFrame(land);
}

export function usePakkiProfileArrival(acct: string, enabled: boolean, loadedId?: string) {
	const pageRef = useRef<HTMLDivElement>(null);
	const [source] = useState(() => enabled ? profileSource(acct) : null);
	const start = useRef<number | null>(null);
	const hasOrigin = source?.acct === acct.toLowerCase() && (!loadedId || !source.user || source.user.id === loadedId);
	const arrival = enabled && hasOrigin ? source : null;

	useLayoutEffect(() => {
		if (!arrival) return;
		const onBack = () => {
			const card = pageRef.current?.querySelector<HTMLElement>('[data-pakki-user-profile-card]');
			if (card) returnToSource(card, arrival);
		};
		window.addEventListener('pakki:before-history-restore', onBack);
		return () => window.removeEventListener('pakki:before-history-restore', onBack);
	}, [arrival]);

	useLayoutEffect(() => {
		clearProfileSource(source);
		const card = pageRef.current?.querySelector<HTMLElement>('[data-pakki-user-profile-card]');
		if (!card || !arrival || !shouldAnimatePakki()) return;
		// Share the document clock across the preview and the fully loaded profile.
		const duration = 420;
		const now = Number(window.document.timeline?.currentTime ?? performance.now());
		start.current ??= now;
		const startedAt = start.current;
		if (now - startedAt >= duration) return;

		const animations: Animation[] = [];
		const restore: Array<() => void> = [];
		const stage = arrival.fromDrawer ? card.closest('[data-pakki-stage]') : null;
		const offset = stage?.getBoundingClientRect().left ?? 0;
		const play = (el: HTMLElement, frames: Keyframe[]) => {
			const animation = el.animate(frames, { duration, easing: PAKKI_EASING.move });
			animation.startTime = startedAt;
			animations.push(animation);
		};
		card.dataset.pakkiProfileEntering = '';
		const enteringAncestors: HTMLElement[] = [];
		for (let el = card.parentElement; el; el = el.parentElement) {
			if (
				el.hasAttribute('data-pakki-swiper')
				|| el.hasAttribute('data-pakki-tab-deck')
				|| el.hasAttribute('data-pakki-timeline-deck')
				|| el.hasAttribute('data-pakki-user-deck')
				|| el.hasAttribute('data-pakki-user-notes-deck')
				|| el.hasAttribute('data-pakki-viewport')
			) {
				el.dataset.pakkiProfileEnteringAncestor = '';
				enteringAncestors.push(el);
			}
		}
		const targets = {
			avatar: measurePart(card, 'avatar'),
			name: measurePart(card, 'name'),
			acct: measurePart(card, 'acct'),
		};
		const stacked = Boolean(targets.name && targets.avatar && targets.name.rect.top >= targets.avatar.rect.bottom);
		for (const part of parts) {
			const target = targets[part];
			if (!target) continue;
			if (stage) {
				const { left, top, width, height } = target.rect;
				target.rect = new DOMRect(left - offset, top, width, height);
				const lifted = liftProfilePart(target.el, target.rect);
				target.el = lifted.copy;
				restore.push(lifted.restore);
			}
			const from = arrival.origins[part];
			if (from) {
				play(target.el, movement(part, from, target, stacked));
			} else {
				play(target.el, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }]);
			}
		}
		const banner = card.querySelector<HTMLElement>('[data-pakki-user-banner]');
		if (banner) play(banner, [{ opacity: 0 }, { opacity: 1 }]);
		const localHost = targets.acct?.el.lastElementChild;
		if (!arrival.acct.includes('@') && localHost instanceof HTMLElement) {
			play(localHost, [{ opacity: 0 }, { opacity: 0, offset: 0.6 }, { opacity: getComputedStyle(localHost).opacity }]);
		}
		const finish = () => {
			delete card.dataset.pakkiProfileEntering;
			for (const el of enteringAncestors) delete el.dataset.pakkiProfileEnteringAncestor;
			for (const release of restore.splice(0)) release();
		};
		if (!animations.length) return finish();
		animations[0].addEventListener('finish', finish);
		return () => {
			finish();
			for (const animation of animations) animation.cancel();
		};
	}, [arrival, source, loadedId]);

	return { pageRef, arrival, hasOrigin };
}
