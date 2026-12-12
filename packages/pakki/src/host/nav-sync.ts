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
	DEFAULT_PAKKI_PRIMARY_NAV_IDS,
	addItemToPrimaryNav,
	buildNavItems,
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
	return isId(move?.itemId) && ['primary', 'add', 'remove', 'drawer'].includes(move.kind)
		&& (move.targetId === null ? move.kind === 'add' || move.kind === 'remove' : isId(move.targetId))
		&& (move.position === 'before' || move.position === 'after');
}

function readLayout(): PakkiNavLayout {
	const clean = (ids: string[] | null) => ids ? [...new Set(ids.filter(isId))] : null;
	const primary = clean(getPref('pakkiNavPrimaryIds'));
	if (primary && !primary.includes('timeline')) primary.unshift('timeline');
	return { primary, drawer: clean(getPref('pakkiMobileDrawerIds')) };
}

function sameOrder(a: string[] | null, b: string[] | null) {
	return a === b || (a != null && b != null && a.length === b.length && a.every((key, i) => key === b[i]));
}

function sameLayout(a: PakkiNavLayout, b: PakkiNavLayout) {
	return sameOrder(a.primary, b.primary) && sameOrder(a.drawer, b.drawer);
}

// The drawer order is shared. Desktop hides primary items and mobile hides its fixed dock.
function applyMove(layout: PakkiNavLayout, { kind, itemId, targetId, position }: PakkiNavMove): PakkiNavLayout {
	const ids = layout.primary ?? DEFAULT_PAKKI_PRIMARY_NAV_IDS;
	if (kind === 'primary' && targetId) {
		return { ...layout, primary: reorderPrimaryNav(ids, itemId, targetId, position) };
	}
	if (kind === 'add') {
		return { ...layout, primary: addItemToPrimaryNav(ids, itemId, targetId, position) };
	}
	const primary = kind === 'remove' ? removeItemFromPrimaryNav(ids, itemId) : layout.primary;
	if (!targetId) return { primary, drawer: layout.drawer };
	const { secondary } = buildNavItems(getAccount(), primary, null);
	const catalog = [
		...(primary ?? DEFAULT_PAKKI_PRIMARY_NAV_IDS),
		...secondary.map(item => item.id),
		...(layout.drawer ?? []),
		itemId, targetId,
	];
	return { primary, drawer: reorderDrawerNavIds(catalog, layout.drawer, itemId, targetId, position) };
}

export function movePakkiNavItem(move: PakkiNavMove) {
	const account = getAccount();
	if (!account || move.itemId === move.targetId || (move.kind === 'remove' && move.itemId === 'timeline')) return;
	const { primary, secondary, mobileDrawer } = buildNavItems(account);
	const source = move.kind === 'primary' || move.kind === 'remove' ? primary : [...secondary, ...mobileDrawer];
	const target = move.kind === 'primary' || move.kind === 'add' ? primary : [...secondary, ...mobileDrawer];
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
				|| (record.primary && !record.primary.includes('timeline')))) {
				console.warn('[pakki] Ignoring unsupported navigation layout');
				return;
			}
			const local = readLayout();
			const edits = pending;
			// Replay the moves, not a stale copy of the other device's entire sidebar.
			const desired = record ? edits.reduce<PakkiNavLayout>(applyMove, { primary: record.primary, drawer: record.drawer }) : local;
			const seed = !record && (local.primary !== null || local.drawer !== null);
			if (seed || (record && !sameLayout(record, desired))) {
				await save({ version: 1, ...desired });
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
