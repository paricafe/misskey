/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiNavMove } from '@/runtime/global-events.js';
import type { PakkiNavLayout } from '@/runtime/preferences.js';
import { emitGlobalEvent, subscribeGlobalEvent } from '@/runtime/global-events.js';
import { commitPakkiNavLayout, getPref } from '@/runtime/preferences.js';
import { getAccount } from '@/runtime/session.js';
import { pakkiStorage } from '@/runtime/storage.js';
import { startPakkiLayoutSync } from './registry-sync.js';
import {
	DEFAULT_PAKKI_MORE_NAV_IDS,
	DEFAULT_PAKKI_PRIMARY_NAV_IDS,
	PAKKI_NAV_MORE_FOLDER_ID,
	addItemToPrimaryNav,
	buildNavItems,
	flattenPakkiNavItems,
	removeItemFromPrimaryNav,
	reorderDrawerNavIds,
	reorderPrimaryNav,
} from './nav-model.js';

const SCOPE = ['client', 'pakki', 'navigation'];
const KEY = 'layout';
type NavRecord = PakkiNavLayout & { version: number };

function isId(value: unknown): value is string {
	return typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(value);
}

function isOrder(value: unknown): value is string[] | null {
	return value === null || (Array.isArray(value) && value.every(isId) && new Set(value).size === value.length);
}

function isMove(move: PakkiNavMove) {
	if (!isId(move?.itemId) || !['primary', 'add', 'remove', 'drawer', 'more'].includes(move.kind)) return false;
	if (move.itemId === PAKKI_NAV_MORE_FOLDER_ID && move.kind !== 'drawer') return false;
	if (move.fromPrimary !== undefined && typeof move.fromPrimary !== 'boolean') return false;
	return (move.targetId === null ? (move.kind === 'add' || move.kind === 'remove' || move.kind === 'more') : isId(move.targetId))
		&& (move.position === 'before' || move.position === 'after');
}

function cleanMoreOrder(ids: string[] | null | undefined): string[] | null {
	if (ids == null) return null;
	return [...new Set(ids.filter((id) => isId(id) && id !== PAKKI_NAV_MORE_FOLDER_ID && id !== 'timeline'))];
}

function readLayout(): PakkiNavLayout {
	const clean = (ids: string[] | null) => ids ? [...new Set(ids.filter(isId))] : null;
	const primary = clean(getPref('pakkiNavPrimaryIds'))?.filter((id) => id !== PAKKI_NAV_MORE_FOLDER_ID) ?? null;
	if (primary && !primary.includes('timeline')) primary.unshift('timeline');
	return {
		primary,
		drawer: clean(getPref('pakkiMobileDrawerIds')),
		more: cleanMoreOrder(getPref('pakkiNavMoreIds')),
	};
}

function sameOrder(a: string[] | null | undefined, b: string[] | null | undefined) {
	const left = a ?? null;
	const right = b ?? null;
	return left === right || (left != null && right != null && left.length === right.length && left.every((key, i) => key === right[i]));
}

function sameLayout(a: PakkiNavLayout, b: PakkiNavLayout) {
	return sameOrder(a.primary, b.primary) && sameOrder(a.drawer, b.drawer) && sameOrder(a.more, b.more);
}

function removeIdFromMore(more: string[] | null | undefined, itemId: string): string[] | null {
	if (itemId === PAKKI_NAV_MORE_FOLDER_ID) return more ?? null;
	const current = more ?? [...DEFAULT_PAKKI_MORE_NAV_IDS];
	if (!current.includes(itemId)) return more ?? null;
	return current.filter((id) => id !== itemId);
}

// The drawer order is shared. Desktop hides primary items and mobile hides its fixed dock.
function applyMove(layout: PakkiNavLayout, move: PakkiNavMove): PakkiNavLayout {
	const { kind, itemId, targetId, position, fromPrimary } = move;
	const ids = layout.primary ?? DEFAULT_PAKKI_PRIMARY_NAV_IDS;
	if (kind === 'primary' && targetId && itemId !== PAKKI_NAV_MORE_FOLDER_ID) {
		return { ...layout, primary: reorderPrimaryNav(ids, itemId, targetId, position) };
	}
	if (kind === 'add' && itemId !== PAKKI_NAV_MORE_FOLDER_ID) {
		return {
			primary: addItemToPrimaryNav(ids, itemId, targetId, position),
			drawer: layout.drawer,
			more: removeIdFromMore(layout.more, itemId),
		};
	}
	if (kind === 'more') {
		if (itemId === PAKKI_NAV_MORE_FOLDER_ID || itemId === 'timeline') return layout;
		const nextPrimary = fromPrimary ? removeItemFromPrimaryNav(ids, itemId) : layout.primary;
		const baseMore = layout.more ?? [...DEFAULT_PAKKI_MORE_NAV_IDS];
		const nextMore = addItemToPrimaryNav(baseMore, itemId, targetId !== itemId ? targetId : null, position);
		return {
			primary: nextPrimary,
			drawer: layout.drawer,
			more: nextMore,
		};
	}
	if (kind === 'remove' && (itemId === 'timeline' || itemId === PAKKI_NAV_MORE_FOLDER_ID)) {
		return layout;
	}
	const primary = kind === 'remove' ? removeItemFromPrimaryNav(ids, itemId) : layout.primary;
	const more = itemId === PAKKI_NAV_MORE_FOLDER_ID ? (layout.more ?? null) : removeIdFromMore(layout.more, itemId);
	if (!targetId) return { primary, drawer: layout.drawer, more };
	const { secondary } = buildNavItems(getAccount(), primary, null, more);
	const catalog = [
		...(primary ?? DEFAULT_PAKKI_PRIMARY_NAV_IDS),
		...secondary.map(item => item.id),
		...(layout.drawer ?? []),
		itemId, targetId,
	];
	return {
		primary,
		drawer: reorderDrawerNavIds(catalog, layout.drawer, itemId, targetId, position),
		more,
	};
}

export function movePakkiNavItem(move: PakkiNavMove) {
	const account = getAccount();
	if (!account || move.itemId === move.targetId) return;
	if (move.itemId === PAKKI_NAV_MORE_FOLDER_ID && move.kind !== 'drawer') return;
	if ((move.kind === 'remove' || move.kind === 'more') && move.itemId === 'timeline') return;
	const { primary, secondary, mobileDrawer } = buildNavItems(account);
	const allDrawerEntries = flattenPakkiNavItems([...secondary, ...mobileDrawer]);
	const source = move.kind === 'primary' || move.kind === 'remove'
		? primary
		: move.kind === 'more' && move.fromPrimary
			? primary
			: allDrawerEntries;
	const moreEntries = allDrawerEntries.filter((item) => item.id !== PAKKI_NAV_MORE_FOLDER_ID);
	const target = move.kind === 'primary' || move.kind === 'add'
		? primary
		: move.kind === 'more'
			? moreEntries
			: allDrawerEntries;
	if (!source.some(item => item.id === move.itemId) || (move.targetId && !target.some(item => item.id === move.targetId))) return;
	const local = readLayout();
	const next = applyMove(local, move);
	if (!sameLayout(local, next) && commitPakkiNavLayout(next)) emitGlobalEvent('navLayoutEdited', move);
}

export function startPakkiNavSync() {
	return startPakkiLayoutSync<NavRecord>(SCOPE, KEY, ({ id, current, schedule, save }) => {
		const pendingKey = `miux:pakki:navPending:${id}` as const;
		const stored = pakkiStorage.getItemAsJson<PakkiNavMove[]>(pendingKey);
		let pending = Array.isArray(stored) && stored.every(isMove) ? stored : [];

		function remember(moves: PakkiNavMove[]) {
			pending = moves;
			if (pending.length) pakkiStorage.setItemAsJson(pendingKey, pending);
			else pakkiStorage.removeItem(pendingKey);
		}

		const dispose = subscribeGlobalEvent('navLayoutEdited', move => {
			if (!current()) return;
			remember([...pending, move]);
			schedule(100);
		});

		async function reconcile(record: NavRecord | undefined) {
			if (record !== undefined && (record?.version !== 1 || !isOrder(record.primary) || !isOrder(record.drawer)
				|| (record.more !== undefined && !isOrder(record.more))
				|| (record.primary && (!record.primary.includes('timeline') || record.primary.includes(PAKKI_NAV_MORE_FOLDER_ID))))) {
				console.warn('[pakki] Ignoring unsupported navigation layout');
				return;
			}
			const local = readLayout();
			const edits = pending;
			const remoteLayout: PakkiNavLayout | undefined = record
				? {
					primary: record.primary,
					drawer: record.drawer,
					more: cleanMoreOrder(record.more),
				}
				: undefined;
			// Replay the moves, not a stale copy of the other device's entire sidebar.
			const desired = remoteLayout ? edits.reduce<PakkiNavLayout>(applyMove, remoteLayout) : local;
			const seed = !remoteLayout && (local.primary !== null || local.drawer !== null || (local.more ?? null) !== null);
			if (seed || (remoteLayout && !sameLayout(remoteLayout, desired))) {
				const payload: NavRecord = {
					version: 1,
					primary: desired.primary,
					drawer: desired.drawer,
					...((desired.more ?? null) !== null || record?.more !== undefined ? { more: desired.more ?? null } : {}),
				};
				await save(payload);
				if (!current()) return;
				if (pending !== edits) {
					remember(pending.slice(edits.length));
					return;
				}
			}
			if (!sameLayout(local, desired)) commitPakkiNavLayout(desired);
			if (edits.length) remember([]);
		}

		return { reconcile, dispose };
	});
}
