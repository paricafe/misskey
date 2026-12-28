/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

type GroupedReactionEntry = {
	user?: { id?: unknown } | null;
	reaction?: unknown;
};

type GroupedUserEntry = {
	id?: unknown;
};

type NotificationCursorRecord = {
	id: string;
	newestId?: unknown;
	createdAt?: unknown;
	type?: unknown;
	note?: {
		id?: unknown;
		renoteId?: unknown;
		renote?: { id?: unknown } | null;
	} | null;
	user?: { id?: unknown } | null;
	reaction?: unknown;
	reactions?: readonly GroupedReactionEntry[];
	users?: readonly GroupedUserEntry[];
};

export function getEntityNewestCursorId(item: { id: string }): string {
	const candidate = (item as { newestId?: unknown }).newestId;
	return typeof candidate === 'string' && candidate.length > 0 && candidate > item.id
		? candidate
		: item.id;
}

export function maxEntityNewestCursorId<T extends { id: string }>(items: readonly T[]): string | null {
	if (items.length === 0) return null;
	let newest = getEntityNewestCursorId(items[0]!);
	for (let i = 1; i < items.length; i++) {
		const id = getEntityNewestCursorId(items[i]!);
		if (id > newest) newest = id;
	}
	return newest;
}

export function compareEntitiesNewestFirst(a: { id: string }, b: { id: string }): number {
	const aNewest = getEntityNewestCursorId(a);
	const bNewest = getEntityNewestCursorId(b);
	if (aNewest !== bNewest) {
		return aNewest > bNewest ? -1 : 1;
	}
	return a.id === b.id ? 0 : a.id > b.id ? -1 : 1;
}

export function countRawFetchedEntities(batch: readonly unknown[]): number {
	let count = 0;
	for (const item of batch) {
		if (item && typeof item === 'object' && 'type' in item) {
			const rec = item as { type?: unknown; reactions?: unknown; users?: unknown };
			if (rec.type === 'reaction:grouped') {
				count += Math.max(2, Array.isArray(rec.reactions) ? rec.reactions.length : 2);
				continue;
			}
			if (rec.type === 'renote:grouped') {
				count += Math.max(2, Array.isArray(rec.users) ? rec.users.length : 2);
				continue;
			}
		}
		count += 1;
	}
	return count;
}

function isGroupedNotificationRecord(item: unknown): item is NotificationCursorRecord {
	if (!item || typeof item !== 'object' || !('type' in item)) return false;
	const t = (item as { type?: unknown }).type;
	return t === 'reaction:grouped' || t === 'renote:grouped';
}

export function hasGroupedNotificationRecord(items: readonly unknown[]): boolean {
	return items.some(isGroupedNotificationRecord);
}

function extractNoteId(rec: NotificationCursorRecord): string | null {
	const id = rec.note?.id;
	return typeof id === 'string' && id.length > 0 ? id : null;
}

function extractRenoteTargetId(rec: NotificationCursorRecord): string | null {
	const nested = rec.note?.renote?.id;
	if (typeof nested === 'string' && nested.length > 0) return nested;
	const refId = rec.note?.renoteId;
	if (typeof refId === 'string' && refId.length > 0) return refId;
	return extractNoteId(rec);
}

function encodeReactionEntryKey(entry: GroupedReactionEntry | undefined): string | null {
	const uid = entry?.user?.id;
	const reaction = entry?.reaction;
	if (typeof uid !== 'string' || uid.length === 0 || typeof reaction !== 'string' || reaction.length === 0) {
		return null;
	}
	return `${uid}\u0000${reaction}`;
}

function extractReactionKeys(rec: NotificationCursorRecord): string[] | null {
	if (rec.type === 'reaction') {
		const key = encodeReactionEntryKey({ user: rec.user, reaction: rec.reaction });
		return key ? [key] : null;
	}
	if (rec.type === 'reaction:grouped' && Array.isArray(rec.reactions)) {
		const keys: string[] = [];
		for (const entry of rec.reactions) {
			const key = encodeReactionEntryKey(entry);
			if (!key) return null;
			keys.push(key);
		}
		return keys.length > 0 ? keys : null;
	}
	return null;
}

function extractRenoteUserIds(rec: NotificationCursorRecord): string[] | null {
	if (rec.type === 'renote') {
		const uid = rec.user?.id;
		return typeof uid === 'string' && uid.length > 0 ? [uid] : null;
	}
	if (rec.type === 'renote:grouped' && Array.isArray(rec.users)) {
		const ids: string[] = [];
		for (const user of rec.users) {
			const uid = user?.id;
			if (typeof uid !== 'string' || uid.length === 0) return null;
			ids.push(uid);
		}
		return ids.length > 0 ? ids : null;
	}
	return null;
}

function isCreatedAtNotAfter(candidate: unknown, ceiling: unknown): boolean {
	if (typeof candidate !== 'string' || typeof ceiling !== 'string') return true;
	const candidateMs = Date.parse(candidate);
	const ceilingMs = Date.parse(ceiling);
	if (Number.isFinite(candidateMs) && Number.isFinite(ceilingMs)) {
		return candidateMs <= ceilingMs;
	}
	return candidate <= ceiling;
}

type GroupCoverageBudget = {
	kind: 'reaction' | 'renote';
	minId: string;
	maxId: string | null;
	upperExclusiveId: string | null;
	createdAt: unknown;
	targetId: string;
	counts: Map<string, number>;
};

function resolveUpperExclusiveId(groupId: string, existing: readonly { id: string }[]): string | null {
	let ceiling: string | null = null;
	for (const other of existing) {
		if (other.id > groupId && (ceiling == null || other.id < ceiling)) {
			ceiling = other.id;
		}
	}
	return ceiling;
}

function buildGroupCoverageBudget(
	group: NotificationCursorRecord,
	existing: readonly { id: string }[],
	excludeOldestWhenLegacy: boolean,
): GroupCoverageBudget | null {
	const maxId = typeof group.newestId === 'string' && group.newestId.length > 0 && group.newestId >= group.id
		? group.newestId
		: null;
	const upperExclusiveId = maxId == null ? resolveUpperExclusiveId(group.id, existing) : null;
	if (group.type === 'reaction:grouped') {
		const targetId = extractNoteId(group);
		const rawKeys = extractReactionKeys(group);
		if (!targetId || !rawKeys) return null;
		const keys = maxId == null && excludeOldestWhenLegacy ? rawKeys.slice(0, -1) : rawKeys;
		if (keys.length === 0) return null;
		const counts = new Map<string, number>();
		for (const key of keys) {
			counts.set(key, (counts.get(key) ?? 0) + 1);
		}
		return {
			kind: 'reaction',
			minId: group.id,
			maxId,
			upperExclusiveId,
			createdAt: group.createdAt,
			targetId,
			counts,
		};
	}
	if (group.type === 'renote:grouped') {
		const targetId = extractRenoteTargetId(group);
		const rawIds = extractRenoteUserIds(group);
		if (!targetId || !rawIds) return null;
		const userIds = maxId == null && excludeOldestWhenLegacy ? rawIds.slice(0, -1) : rawIds;
		if (userIds.length === 0) return null;
		const counts = new Map<string, number>();
		for (const uid of userIds) {
			counts.set(uid, (counts.get(uid) ?? 0) + 1);
		}
		return {
			kind: 'renote',
			minId: group.id,
			maxId,
			upperExclusiveId,
			createdAt: group.createdAt,
			targetId,
			counts,
		};
	}
	return null;
}

function decrementBudgetCount(budget: GroupCoverageBudget, key: string, amount = 1): void {
	const left = (budget.counts.get(key) ?? 0) - amount;
	if (left <= 0) budget.counts.delete(key);
	else budget.counts.set(key, left);
}

function matchesTarget(budget: GroupCoverageBudget, candidate: NotificationCursorRecord): boolean {
	return budget.kind === 'reaction'
		? extractNoteId(candidate) === budget.targetId
		: extractRenoteTargetId(candidate) === budget.targetId;
}

function tryConsumeCoverageBudget(budget: GroupCoverageBudget, candidate: NotificationCursorRecord): boolean {
	const candidateNewest = getEntityNewestCursorId(candidate);
	if (budget.maxId != null) {
		if (candidate.id < budget.minId || candidateNewest > budget.maxId) return false;
	} else {
		if (candidate.id <= budget.minId) return false;
		if (budget.upperExclusiveId != null && candidateNewest >= budget.upperExclusiveId) return false;
		if (budget.kind === 'reaction' && !isCreatedAtNotAfter(candidate.createdAt, budget.createdAt)) {
			return false;
		}
	}
	if (!matchesTarget(budget, candidate)) return false;

	const keys = budget.kind === 'reaction'
		? extractReactionKeys(candidate)
		: extractRenoteUserIds(candidate);
	if (!keys || keys.length === 0) return false;

	const required = new Map<string, number>();
	for (const key of keys) {
		required.set(key, (required.get(key) ?? 0) + 1);
	}
	for (const [key, need] of required) {
		if ((budget.counts.get(key) ?? 0) < need) return false;
	}
	for (const [key, need] of required) {
		decrementBudgetCount(budget, key, need);
	}
	return true;
}

function trimCoveredTailFromGroupedCandidate<T extends { id: string }>(
	budget: GroupCoverageBudget,
	item: T,
): T | null {
	const rec = item as unknown as NotificationCursorRecord;
	if (!isGroupedNotificationRecord(rec) || !matchesTarget(budget, rec)) return item;
	const itemMaxId = getEntityNewestCursorId(item);
	if (budget.maxId != null) {
		if (item.id > budget.maxId || itemMaxId <= budget.maxId) return item;
	} else {
		if (item.id <= budget.minId) return item;
		if (budget.upperExclusiveId != null && item.id >= budget.upperExclusiveId) return item;
	}

	if (budget.kind === 'reaction' && rec.type === 'reaction:grouped' && Array.isArray(rec.reactions)) {
		let end = rec.reactions.length;
		while (end > 0) {
			const tailKey = encodeReactionEntryKey(rec.reactions[end - 1]);
			if (!tailKey || (budget.counts.get(tailKey) ?? 0) <= 0) break;
			decrementBudgetCount(budget, tailKey, 1);
			end -= 1;
		}
		if (end === rec.reactions.length) return item;
		if (end === 0) return null;
		const nextReactions = rec.reactions.slice(0, end);
		return {
			...item,
			...(nextReactions.length === 1 ? { id: itemMaxId } : {}),
			reactions: nextReactions,
		};
	}

	if (budget.kind === 'renote' && rec.type === 'renote:grouped' && Array.isArray(rec.users)) {
		let end = rec.users.length;
		while (end > 0) {
			const tailUid = rec.users[end - 1]?.id;
			if (typeof tailUid !== 'string' || (budget.counts.get(tailUid) ?? 0) <= 0) break;
			decrementBudgetCount(budget, tailUid, 1);
			end -= 1;
		}
		if (end === rec.users.length) return item;
		if (end === 0) return null;
		const nextUsers = rec.users.slice(0, end);
		return {
			...item,
			...(nextUsers.length === 1 ? { id: itemMaxId } : {}),
			users: nextUsers,
		};
	}

	return item;
}

export function filterRedundantGroupedNotifications<T extends { id: string }>(
	incoming: readonly T[],
	existing: readonly T[],
): T[] {
	if (incoming.length === 0 || existing.length === 0) return [...incoming];
	const budgets: GroupCoverageBudget[] = [];
	for (const item of existing) {
		if (!isGroupedNotificationRecord(item)) continue;
		const budget = buildGroupCoverageBudget(item, existing, true);
		if (budget) budgets.push(budget);
	}
	if (budgets.length === 0) return [...incoming];

	const out: T[] = [];
	for (const item of incoming) {
		let current: T | null = item;
		for (const budget of budgets) {
			if (!current) break;
			const rec = current as unknown as NotificationCursorRecord;
			if (tryConsumeCoverageBudget(budget, rec)) {
				current = null;
				break;
			}
			current = trimCoveredTailFromGroupedCandidate(budget, current);
		}
		if (current != null) {
			out.push(current);
		}
	}
	return out;
}

function groupedConstituentLength(rec: NotificationCursorRecord): number {
	if (rec.type === 'reaction:grouped' && Array.isArray(rec.reactions)) return rec.reactions.length;
	if (rec.type === 'renote:grouped' && Array.isArray(rec.users)) return rec.users.length;
	return 1;
}

export function mergeFetchedGroupedNotificationsIntoExisting<T extends { id: string }>(
	fetched: readonly T[],
	existing: readonly T[],
): { nextExisting: T[]; changed: boolean } {
	if (fetched.length === 0 || existing.length === 0) {
		return { nextExisting: [...existing], changed: false };
	}
	const groupedById = new Map<string, T>();
	const budgets: GroupCoverageBudget[] = [];
	for (const item of fetched) {
		if (!isGroupedNotificationRecord(item)) continue;
		groupedById.set(item.id, item);
		const budget = buildGroupCoverageBudget(item, fetched, false);
		if (budget && budget.maxId != null) {
			budgets.push(budget);
		}
	}
	if (groupedById.size === 0) {
		return { nextExisting: [...existing], changed: false };
	}

	const nextExisting: T[] = [];
	let changed = false;
	for (const cur of existing) {
		const replacement = groupedById.get(cur.id);
		if (replacement) {
			const curRec = cur as unknown as NotificationCursorRecord;
			const repRec = replacement as unknown as NotificationCursorRecord;
			if (
				curRec.type !== repRec.type
				|| getEntityNewestCursorId(cur) !== getEntityNewestCursorId(replacement)
				|| groupedConstituentLength(curRec) !== groupedConstituentLength(repRec)
			) {
				nextExisting.push(replacement);
				changed = true;
			} else {
				nextExisting.push(cur);
			}
			continue;
		}
		const curRec = cur as unknown as NotificationCursorRecord;
		let absorbed = false;
		for (const budget of budgets) {
			if (tryConsumeCoverageBudget(budget, curRec)) {
				absorbed = true;
				break;
			}
		}
		if (absorbed) {
			changed = true;
			continue;
		}
		nextExisting.push(cur);
	}
	return { nextExisting, changed };
}

function trimCoveredHeadFromOlderGroup<T extends { id: string }>(
	newerBudgets: readonly GroupCoverageBudget[],
	olderItem: T,
	latestMinId: string,
): T | null {
	const rec = olderItem as unknown as NotificationCursorRecord;
	const itemNewest = getEntityNewestCursorId(olderItem);
	if (itemNewest < latestMinId) return olderItem;
	if (!isGroupedNotificationRecord(rec)) {
		return olderItem.id >= latestMinId ? null : olderItem;
	}
	for (const budget of newerBudgets) {
		if (!matchesTarget(budget, rec)) continue;
		if (budget.kind === 'reaction' && rec.type === 'reaction:grouped' && Array.isArray(rec.reactions)) {
			let start = 0;
			while (start < rec.reactions.length) {
				const headKey = encodeReactionEntryKey(rec.reactions[start]);
				if (!headKey || (budget.counts.get(headKey) ?? 0) <= 0) break;
				decrementBudgetCount(budget, headKey, 1);
				start += 1;
			}
			if (start === 0) continue;
			if (start >= rec.reactions.length) return null;
			const remaining = rec.reactions.slice(start);
			return {
				...olderItem,
				newestId: olderItem.id,
				reactions: remaining,
			};
		}
		if (budget.kind === 'renote' && rec.type === 'renote:grouped' && Array.isArray(rec.users)) {
			let start = 0;
			while (start < rec.users.length) {
				const headUid = rec.users[start]?.id;
				if (typeof headUid !== 'string' || (budget.counts.get(headUid) ?? 0) <= 0) break;
				decrementBudgetCount(budget, headUid, 1);
				start += 1;
			}
			if (start === 0) continue;
			if (start >= rec.users.length) return null;
			const remaining = rec.users.slice(start);
			return {
				...olderItem,
				newestId: olderItem.id,
				users: remaining,
			};
		}
	}
	return olderItem.id >= latestMinId ? null : olderItem;
}

function buildLatestWindowItemBudget(raw: unknown): GroupCoverageBudget | null {
	if (!raw || typeof raw !== 'object' || !('id' in raw)) return null;
	const item = raw as NotificationCursorRecord;
	if (item.type === 'reaction:grouped' || item.type === 'renote:grouped') {
		return buildGroupCoverageBudget(item, [], false);
	}
	if (item.type === 'reaction') {
		const targetId = extractNoteId(item);
		const keys = extractReactionKeys(item);
		if (!targetId || !keys || keys.length === 0) return null;
		return {
			kind: 'reaction',
			minId: item.id,
			maxId: item.id,
			upperExclusiveId: null,
			createdAt: item.createdAt,
			targetId,
			counts: new Map([[keys[0]!, 1]]),
		};
	}
	if (item.type === 'renote') {
		const targetId = extractRenoteTargetId(item);
		const userIds = extractRenoteUserIds(item);
		if (!targetId || !userIds || userIds.length === 0) return null;
		return {
			kind: 'renote',
			minId: item.id,
			maxId: item.id,
			upperExclusiveId: null,
			createdAt: item.createdAt,
			targetId,
			counts: new Map([[userIds[0]!, 1]]),
		};
	}
	return null;
}

export function stitchCatchUpLatestWindow<T extends { id: string }>(
	ascendingPrefix: readonly T[],
	latestWindowDesc: readonly T[],
	ascMaxId: string,
): {
	itemsAsc: T[];
	hasGap: boolean;
	latestOldestId: string | null;
} {
	if (latestWindowDesc.length === 0) {
		return {
			itemsAsc: [...ascendingPrefix],
			hasGap: false,
			latestOldestId: null,
		};
	}
	let latestMinId = latestWindowDesc[0]!.id;
	for (let i = 1; i < latestWindowDesc.length; i++) {
		if (latestWindowDesc[i]!.id < latestMinId) {
			latestMinId = latestWindowDesc[i]!.id;
		}
	}
	const latestAsc = [...latestWindowDesc].reverse();
	if (latestMinId > ascMaxId) {
		return {
			itemsAsc: latestAsc,
			hasGap: true,
			latestOldestId: latestMinId,
		};
	}
	const newerBudgets: GroupCoverageBudget[] = [];
	for (const item of latestWindowDesc) {
		const budget = buildLatestWindowItemBudget(item as unknown as NotificationCursorRecord);
		if (budget) newerBudgets.push(budget);
	}
	const stitchedPrefix: T[] = [];
	for (const item of ascendingPrefix) {
		const trimmed = trimCoveredHeadFromOlderGroup(newerBudgets, item, latestMinId);
		if (trimmed != null) {
			stitchedPrefix.push(trimmed);
		}
	}
	return {
		itemsAsc: [...stitchedPrefix, ...latestAsc],
		hasGap: false,
		latestOldestId: latestMinId,
	};
}
