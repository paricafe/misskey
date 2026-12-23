/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { safeURIDecode } from '@@/js/url.js';
import { findPakkiUserByAcct, getPakkiUser } from '../core/entity-store.js';
import { shouldAnimatePakki } from '../core/pakki-motion.js';
import { getActivePakkiHistoryKey } from '../runtime/router.js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export const parts = ['avatar', 'name', 'acct'] as const;
export type Part = typeof parts[number];
export type Origin = { rect: DOMRect; font: number; color: string };
export type Arrival = {
	anchor: ReturnAnchor;
	fromDrawer: boolean;
	acct: string;
	user: ReturnType<typeof getPakkiUser>;
	name: string | null;
	avatarUrl: string | null;
	origins: Partial<Record<Part, Origin>>;
};
let pending: Arrival | null = null;

const sourceSelector = '[data-pakki-profile-source], [data-pakki-user-card], [data-pakki-user-card-mini], [data-pakki-notification], [data-mention-group-item], article';
const scopes = ['data-pakki-profile-note', 'data-pakki-note-detailed', 'data-pakki-notification', 'data-pakki-chat-message', 'data-pakki-user-card', 'data-pakki-user-card-mini', 'data-virtual-item'];
type ReturnAnchor = {
	history: string;
	selector: string;
	index: number;
	compact: boolean;
	scrollTop: number;
};

export function historyKey(): string {
	return getActivePakkiHistoryKey();
}

function attr(key: string, value: string): string {
	return `[${key}="${CSS.escape(value)}"]`;
}

function rememberAnchor(root: HTMLElement, link: HTMLAnchorElement | null, fromDrawer: boolean): ReturnAnchor {
	const doc = window.document;
	const anchor = {
		history: historyKey(), selector: '', index: 0, compact: false,
		scrollTop: doc.querySelector('[data-pakki-shell]')?.scrollTop ?? 0,
	};
	if (fromDrawer) return { ...anchor, selector: 'main [data-pakki-drawer-trigger] img', compact: true };
	if (!link) return { ...anchor, selector: `[data-pakki-stage] ${attr('data-pakki-profile-self', root.dataset.pakkiProfileSelf!)}` };

	let origin: HTMLElement = link;
	let selector = 'a' + attr('href', link.getAttribute('href')!);
	const groupId = link.closest('[data-mention-group-popover]')?.id;
	if (groupId) {
		const trigger = doc.querySelector<HTMLElement>(attr('aria-controls', groupId));
		if (!trigger) return anchor;
		const img = 'img' + attr('alt', link.getAttribute('href')!.slice(1));
		const member = trigger.querySelector<HTMLElement>(img) ?? trigger.querySelector<HTMLElement>('[data-mention-overflow]');
		if (!member) return anchor;
		origin = member;
		selector = '[data-mention-group] ' + (member.tagName === 'IMG' ? img : '[data-mention-overflow]');
		anchor.compact = true;
	}
	const scope = origin.closest(scopes.map(key => `[${key}]`).join(', '));
	const key = scopes.find(name => scope?.hasAttribute(name));
	if (key && scope) selector = attr(key, scope.getAttribute(key)!) + ' ' + selector;
	anchor.selector = selector;
	anchor.index = [...doc.querySelectorAll(selector)].indexOf(origin);
	return anchor;
}

function identityRoot(link: HTMLElement) {
	const root = link.closest<HTMLElement>(sourceSelector);
	if (root?.matches('[data-pakki-notification-type$=":grouped"]') && link.hasAttribute('data-pakki-avatar-id')) return link;
	return root ?? link;
}

export function findReturnRoot(anchor: ReturnAnchor) {
	if (!anchor.selector || anchor.index < 0) return null;
	const target = window.document.querySelectorAll<HTMLElement>(anchor.selector)[anchor.index];
	if (!target || target.closest('[inert], [aria-hidden="true"]')) return null;
	return anchor.compact ? target : identityRoot(target);
}

export function profileSource(acct: string) {
	return pending?.acct === acct.toLowerCase() ? pending : null;
}

export function clearProfileSource(source: Arrival | null) {
	if (pending === source) pending = null;
}

export function measurePart(root: HTMLElement, part: Part, compact = false) {
	const selector = `[data-pakki-profile-part="${part}"]`;
	for (const el of compact || root.matches(selector) ? [root] : root.querySelectorAll<HTMLElement>(selector)) {
		const rect = el.getBoundingClientRect();
		if (!rect.width || !rect.height) continue;
		const style = getComputedStyle(el);
		if (style.visibility === 'hidden' || style.opacity === '0') continue;
		return { el, rect, font: parseFloat(style.fontSize), color: style.color };
	}
	return null;
}

export function capturePakkiProfile(ev: ReactMouseEvent<HTMLElement>): void {
	pending = null;
	if (ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.defaultPrevented) return;
	if (!(ev.target instanceof Element)) return;
	const link = ev.target.closest<HTMLAnchorElement>('a[href^="/@"]');
	const nav = ev.target.closest('[data-pakki-nav-id="profile"], [data-pakki-drawer-nav-id="profile"]');
	if ((!link && !nav) || link?.target || !shouldAnimatePakki() || typeof Element.prototype.animate !== 'function') return;
	const self = nav?.closest('aside')?.querySelector<HTMLElement>('[data-pakki-profile-self]');
	const path = link?.getAttribute('href') ?? '';
	const acct = self?.dataset.pakkiProfileSelf ?? /^\/@([^/?#]+)\/?$/.exec(path)?.[1];
	if (!acct) return;
	const root = self ?? (link && identityRoot(link));
	if (!root) return;

	const key = safeURIDecode(acct).toLowerCase();
	const origins: Arrival['origins'] = {};
	let avatar: HTMLElement | undefined;
	let name: string | null = null;
	for (const part of parts) {
		const item = measurePart(root, part);
		if (!item) continue;
		const { el, rect, font, color } = item;
		if (part === 'avatar') avatar = el;
		if (part === 'name') name = el.textContent;
		if (rect.bottom > 0 && rect.top < window.innerHeight) origins[part] = { rect, font, color };
	}
	if (!origins.avatar && !origins.name && !origins.acct) return;
	if (avatar?.title && avatar.title.toLowerCase() !== `@${key}`) return;
	const user = getPakkiUser(avatar?.dataset.pakkiAvatarId) ?? findPakkiUserByAcct(key);
	const image = avatar instanceof HTMLImageElement ? avatar : avatar?.querySelector('img');
	const fromDrawer = Boolean(self?.closest('[data-pakki-drawer]'));
	const source = {
		anchor: rememberAnchor(root, link, fromDrawer),
		acct: key, user, name, avatarUrl: image?.src ?? null, origins,
		fromDrawer,
	};
	pending = source;
	// Only a route committed by this click can claim its starting geometry.
	requestAnimationFrame(() => clearProfileSource(source));
}
