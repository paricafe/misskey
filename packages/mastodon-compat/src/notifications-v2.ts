/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isFavouriteReaction, mergeUser, notificationNote } from './entities.js';
import { collectNoteUserIds } from './metadata.js';
import { array, boolean, compareIds, HttpError, integer, string, strings } from './parameters.js';
import type { RequestContext, Routes } from './routes.js';
import type { Json } from './types.js';

interface NotificationPage { notifications: Json[]; cursors: Json[]; }
interface ParsedGroupKey { kind: 'ungrouped'; id: string; }
interface ParsedMultiGroupKey { kind: 'grouped'; type: 'favourite' | 'reblog'; anchorId: string; }
interface GroupedCandidate {
	type: string;
	statusId: string | null;
	targetNote: Json | null;
	actors: Json[];
	count: number;
	memberIds: string[];
	minId: string;
	maxId: string;
	latestAt: string;
	nativeGrouped: boolean;
}
interface BuiltGroupPage {
	accounts: Json[];
	statuses: Json[];
	notification_groups: Json[];
	cursors: Json[];
	partial_accounts?: Json[];
	groupActors: Map<string, Json[]>;
}

const MAX_SCAN_PAGES = 10;
const EPOCH = new Date(0).toISOString();
const isObject = (value: unknown): value is Json => value != null && typeof value === 'object' && !Array.isArray(value);

function parseGroupKey(value: unknown): ParsedGroupKey | ParsedMultiGroupKey {
	const key = string(value);
	if (key.startsWith('ungrouped-')) {
		const id = key.slice('ungrouped-'.length);
		if (!id || id.length > 128 || !/^[A-Za-z0-9_-]+$/u.test(id)) throw new HttpError(404, 'Record not found');
		return { kind: 'ungrouped', id };
	}
	const match = /^grouped-(favourite|reblog)-([A-Za-z0-9_-]{1,128})$/u.exec(key);
	if (match) return { kind: 'grouped', type: match[1] as 'favourite' | 'reblog', anchorId: match[2] };
	throw new HttpError(404, 'Record not found');
}

function isoDate(value: unknown): string {
	if (typeof value !== 'string' && !(value instanceof Date)) return EPOCH;
	const parsed = new Date(value);
	return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : EPOCH;
}

function maxIsoDate(a: string, b: string): string {
	return a >= b ? a : b;
}

function wantsGroupedNative(query: Json): boolean {
	const groupedTypes = strings(query.grouped_types);
	return groupedTypes.includes('favourite') || groupedTypes.includes('reblog');
}

async function isDismissed(routes: Routes, c: RequestContext, id: string): Promise<boolean> {
	const cleared = await routes.deps.store.get<string>('notifications', c.userId, 'cleared');
	return !!((cleared && compareIds(id, cleared) <= 0) || await routes.deps.store.get('dismissed-notification', c.userId, id));
}

async function convert(routes: Routes, c: RequestContext, row: Json, hydrate = true): Promise<Json | null> {
	const result = routes.deps.entities.notification(row, { viewerId: c.userId || null, allowLocalOnly: true });
	if (!result) return null;
	const rawActor = row.user && typeof row.user === 'object' ? row.user : row.note?.user;
	const targetNote = notificationNote(row);
	if (!hydrate) return result;
	const ids = new Set<string>();
	if (typeof result.account?.id === 'string' && result.account.id) ids.add(result.account.id);
	if (targetNote) {
		const noteUsers = collectNoteUserIds([targetNote]);
		for (const uid of [...noteUsers.authors, ...noteUsers.mentions]) ids.add(uid);
	}
	const users = await routes.prefetchUsers(c, [...ids]);
	if (rawActor && typeof result.account?.id === 'string') {
		const mergedActor = mergeUser(rawActor, users.get(result.account.id));
		result.account = await routes.account(mergedActor, c);
	}
	if (result.status && targetNote) {
		try { result.status = await routes.status(targetNote, c); } catch (error) {
			if (error instanceof HttpError && error.statusCode === 404) return null;
			throw error;
		}
	}
	return result;
}

function grouped(notifications: Json[], c: RequestContext, paginated: boolean): Json {
	const accounts = new Map<string, Json>();
	const statuses = new Map<string, Json>();
	const notificationGroups = notifications.map(notification => {
		accounts.set(notification.account.id, notification.account);
		if (notification.status) statuses.set(notification.status.id, notification.status);
		return {
			group_key: `ungrouped-${notification.id}`,
			notifications_count: 1,
			type: notification.type,
			most_recent_notification_id: notification.id,
			...(paginated ? { page_min_id: notification.id, page_max_id: notification.id, latest_page_notification_at: notification.created_at } : {}),
			sample_account_ids: [notification.account.id],
			...(notification.status ? { status_id: notification.status.id } : {}),
		};
	});
	return { accounts: [...accounts.values()], statuses: [...statuses.values()], notification_groups: notificationGroups, ...(c.query.expand_accounts === 'partial_avatars' ? { partial_accounts: [] } : {}) };
}

function validateQuery(query: Json): void {
	if (query.expand_accounts !== undefined && !['full', 'partial_avatars'].includes(query.expand_accounts)) throw new HttpError(422, 'Invalid account expansion');
	for (const field of ['types', 'exclude_types', 'grouped_types', 'supported_types']) if (query[field] !== undefined) strings(query[field]);
	boolean(query.include_filtered);
}

function extractGroupedCandidate(
	routes: Routes,
	c: RequestContext,
	row: Json,
	types: string[],
	excluded: string[],
	accountId: string,
): GroupedCandidate | null {
	const id = string(row.id);
	const newestId = string(row.newestId);
	const maxId = newestId && compareIds(newestId, id) > 0 ? newestId : id;
	const memberIds = maxId !== id ? [maxId, id] : [id];
	const createdAt = isoDate(row.createdAt);
	if (row.type === 'reaction:grouped') {
		if ((types.length && !types.includes('favourite')) || excluded.includes('favourite')) return null;
		const targetNote = notificationNote(row);
		if (!targetNote || !routes.deps.entities.status(targetNote, { viewerId: c.userId || null, allowLocalOnly: true })) return null;
		const validReactions = array(row.reactions).filter(item =>
			isObject(item)
			&& isFavouriteReaction(item.reaction)
			&& isObject(item.user)
			&& typeof item.user.id === 'string'
			&& item.user.id !== ''
			&& (!accountId || item.user.id === accountId),
		);
		if (!validReactions.length) return null;
		const actors = validReactions.map(item => item.user as Json);
		return {
			type: 'favourite',
			statusId: typeof targetNote.id === 'string' && targetNote.id ? targetNote.id : null,
			targetNote,
			actors,
			count: actors.length,
			memberIds,
			minId: id,
			maxId,
			latestAt: createdAt,
			nativeGrouped: true,
		};
	}
	if (row.type === 'renote:grouped') {
		if ((types.length && !types.includes('reblog')) || excluded.includes('reblog')) return null;
		const targetNote = notificationNote(row);
		if (!targetNote || !routes.deps.entities.status(targetNote, { viewerId: c.userId || null, allowLocalOnly: true })) return null;
		const actors = array(row.users).filter(user =>
			isObject(user)
			&& typeof user.id === 'string'
			&& user.id !== ''
			&& (!accountId || user.id === accountId),
		);
		if (!actors.length) return null;
		return {
			type: 'reblog',
			statusId: typeof targetNote.id === 'string' && targetNote.id ? targetNote.id : null,
			targetNote,
			actors,
			count: actors.length,
			memberIds,
			minId: id,
			maxId,
			latestAt: createdAt,
			nativeGrouped: true,
		};
	}
	const preview = routes.deps.entities.notification(row, { viewerId: c.userId || null, allowLocalOnly: true });
	if (!preview || (types.length && !types.includes(preview.type)) || excluded.includes(preview.type) || (accountId && preview.account.id !== accountId)) return null;
	const targetNote = notificationNote(row);
	const rawActor = isObject(row.user) ? row.user : targetNote?.user;
	if (!isObject(rawActor) || typeof rawActor.id !== 'string' || !rawActor.id) return null;
	return {
		type: preview.type,
		statusId: preview.status && typeof preview.status.id === 'string' ? preview.status.id : null,
		targetNote,
		actors: [rawActor],
		count: 1,
		memberIds: [id],
		minId: id,
		maxId: id,
		latestAt: isoDate(preview.created_at),
		nativeGrouped: false,
	};
}

function resolveGroupKey(type: string, maxId: string, count: number, groupedTypes: readonly string[]): string {
	return (type === 'favourite' || type === 'reblog') && (groupedTypes.includes(type) || count > 1)
		? `grouped-${type}-${maxId}`
		: `ungrouped-${maxId}`;
}

function appendCandidate(
	groups: GroupedCandidate[],
	mergeMap: Map<string, GroupedCandidate>,
	candidate: GroupedCandidate,
	groupedTypes: string[],
): boolean {
	const canMerge = candidate.statusId != null
		&& (candidate.type === 'favourite' || candidate.type === 'reblog')
		&& groupedTypes.includes(candidate.type);
	if (canMerge) {
		const mergeKey = `${candidate.type}:${candidate.statusId}`;
		const existing = mergeMap.get(mergeKey);
		if (existing) {
			existing.actors.push(...candidate.actors);
			existing.count += candidate.count;
			existing.memberIds.push(...candidate.memberIds);
			if (compareIds(candidate.minId, existing.minId) < 0) existing.minId = candidate.minId;
			if (compareIds(candidate.maxId, existing.maxId) > 0) existing.maxId = candidate.maxId;
			existing.latestAt = maxIsoDate(existing.latestAt, candidate.latestAt);
			return false;
		}
		mergeMap.set(mergeKey, candidate);
	}
	groups.push(candidate);
	return true;
}

async function readGroupedPage(
	routes: Routes,
	c: RequestContext,
	limit: number,
	query = c.query,
	hydrate = true,
	paginated = true,
): Promise<BuiltGroupPage> {
	validateQuery(query);
	const types = strings(query.types);
	const excluded = strings(query.exclude_types);
	const groupedTypes = strings(query.grouped_types);
	const accountId = string(query.account_id);
	const minId = string(query.min_id);
	const sinceId = string(query.since_id);
	const maxId = string(query.max_id);
	const cleared = await routes.deps.store.get<string>('notifications', c.userId, 'cleared');
	const lowerBound = [minId, sinceId, cleared ?? ''].filter(Boolean).sort(compareIds).at(-1) ?? '';
	if (maxId && lowerBound && compareIds(maxId, lowerBound) <= 0) {
		return {
			accounts: [],
			statuses: [],
			notification_groups: [],
			cursors: [],
			...(query.expand_accounts === 'partial_avatars' ? { partial_accounts: [] } : {}),
			groupActors: new Map(),
		};
	}
	const ascending = !!minId;
	let cursor = ascending ? lowerBound : maxId;
	const groups: GroupedCandidate[] = [];
	const mergeMap = new Map<string, GroupedCandidate>();
	const cursors: Json[] = [];
	const seen = new Set<string>();
	const visited = new Set<string>();
	let pages = 0;
	const rowUpperId = (row: Json): string => {
		const id = string(row.id);
		const newestId = string(row.newestId);
		return newestId && compareIds(newestId, id) > 0 ? newestId : id;
	};
	const pushRowCursors = (row: Json): void => {
		const id = string(row.id);
		const upperId = rowUpperId(row);
		cursors.push(row);
		if (upperId !== id) {
			cursors.push({ id: upperId });
		}
	};
	while (groups.length < limit && pages++ < MAX_SCAN_PAGES) {
		if (visited.has(cursor)) break;
		visited.add(cursor);
		const batchLimit = !hydrate && (types.length > 0 || excluded.length > 0 || accountId.length > 0) ? 100 : Math.min(100, Math.max(limit - groups.length, 20));
		const rows = await c.call<Json[]>('i/notifications-grouped', { limit: batchLimit, markAsRead: false, ...(cursor ? { [ascending ? 'sinceId' : 'untilId']: cursor } : {}) });
		if (!rows.length) break;
		const ordered = [...rows].sort((a, b) => {
			const cmp = compareIds(rowUpperId(a), rowUpperId(b));
			return (ascending ? 1 : -1) * (cmp !== 0 ? cmp : compareIds(string(a.id), string(b.id)));
		});
		const expandedRows: Json[] = [];
		let crossedBound = false;
		for (const row of ordered) {
			const id = string(row.id);
			const upperId = rowUpperId(row);
			const isNativeGroup = (row.type === 'reaction:grouped' || row.type === 'renote:grouped') && compareIds(upperId, id) > 0;
			const straddlesLower = Boolean(lowerBound && compareIds(id, lowerBound) <= 0 && compareIds(upperId, lowerBound) > 0);
			const straddlesMax = Boolean(maxId && compareIds(id, maxId) < 0 && compareIds(upperId, maxId) >= 0);
			if (isNativeGroup && (straddlesLower || straddlesMax)) {
				const rawSlice = await c.call<Json[]>(
					'i/notifications',
					straddlesLower
						? { limit: 100, markAsRead: false, sinceId: lowerBound }
						: { limit: 100, markAsRead: false, untilId: maxId },
				);
				const inRangeDesc = rawSlice
					.filter(item => {
						const itemId = string(item.id);
						return compareIds(itemId, id) >= 0
							&& compareIds(itemId, upperId) <= 0
							&& (!lowerBound || compareIds(itemId, lowerBound) > 0)
							&& (!maxId || compareIds(itemId, maxId) < 0);
					})
					.sort((a, b) => compareIds(string(b.id), string(a.id)));
				if (inRangeDesc.length >= 2 && row.type === 'reaction:grouped') {
					const reactions = inRangeDesc
						.filter(item => isObject(item.user) && typeof item.reaction === 'string')
						.map(item => ({ user: item.user, reaction: item.reaction }));
					if (reactions.length > 0) {
						expandedRows.push({
							...row,
							id: string(inRangeDesc.at(-1)!.id),
							newestId: string(inRangeDesc[0]!.id),
							createdAt: inRangeDesc[0]!.createdAt ?? row.createdAt,
							reactions,
						});
					}
				} else if (inRangeDesc.length >= 2 && row.type === 'renote:grouped') {
					const users = inRangeDesc
						.map(item => (isObject(item.user) ? item.user : null))
						.filter((u): u is Json => u != null);
					if (users.length > 0) {
						expandedRows.push({
							...row,
							id: string(inRangeDesc.at(-1)!.id),
							newestId: string(inRangeDesc[0]!.id),
							createdAt: inRangeDesc[0]!.createdAt ?? row.createdAt,
							note: isObject(inRangeDesc[0]!.note) ? inRangeDesc[0]!.note : row.note,
							users,
						});
					}
				} else {
					const orderedSlice = ascending ? [...inRangeDesc].reverse() : inRangeDesc;
					expandedRows.push(...orderedSlice);
				}
				if ((!ascending && straddlesLower) || (ascending && straddlesMax)) {
					crossedBound = true;
					break;
				}
				continue;
			}
			expandedRows.push(row);
		}
		const candidates: Json[] = [];
		let reachedLimit = false;
		for (const row of expandedRows) {
			const id = string(row.id);
			const upperId = rowUpperId(row);
			if ((ascending && maxId && compareIds(upperId, maxId) >= 0) || (!ascending && lowerBound && compareIds(upperId, lowerBound) <= 0)) { crossedBound = true; break; }
			const seenKey = `${id}:${upperId}`;
			if (seen.has(seenKey)) continue;
			seen.add(seenKey);
			candidates.push(row);
		}
		if (candidates.length) {
			const dismissKeys: Array<{ namespace: string; owner: string; key: string }> = [];
			for (const row of candidates) {
				const id = string(row.id);
				const upperId = rowUpperId(row);
				dismissKeys.push({ namespace: 'dismissed-notification', owner: c.userId, key: id });
				if (upperId !== id) {
					dismissKeys.push({ namespace: 'dismissed-notification', owner: c.userId, key: upperId });
				}
				if (row.type === 'reaction' || row.type === 'reaction:grouped') {
					dismissKeys.push({ namespace: 'dismissed-notification', owner: c.userId, key: `grouped-favourite-${id}` });
					if (upperId !== id) {
						dismissKeys.push({ namespace: 'dismissed-notification', owner: c.userId, key: `grouped-favourite-${upperId}` });
					}
				} else if (row.type === 'renote' || row.type === 'renote:grouped') {
					dismissKeys.push({ namespace: 'dismissed-notification', owner: c.userId, key: `grouped-reblog-${id}` });
					if (upperId !== id) {
						dismissKeys.push({ namespace: 'dismissed-notification', owner: c.userId, key: `grouped-reblog-${upperId}` });
					}
				}
			}
			const dismissedEntries = await routes.deps.store.getMany(dismissKeys);
			const dismissed = new Set(dismissedEntries.map(entry => entry.key));
			for (const row of candidates) {
				const id = string(row.id);
				const upperId = rowUpperId(row);
				if ((cleared && compareIds(upperId, cleared) <= 0) || dismissed.has(id) || dismissed.has(upperId)) {
					pushRowCursors(row);
					continue;
				}
				const extracted = extractGroupedCandidate(routes, c, row, types, excluded, accountId);
				if (!extracted) {
					pushRowCursors(row);
					continue;
				}
				const groupKey = resolveGroupKey(extracted.type, extracted.maxId, extracted.count, groupedTypes);
				if (dismissed.has(groupKey)) {
					pushRowCursors(row);
					continue;
				}
				const canMerge = extracted.statusId != null
					&& (extracted.type === 'favourite' || extracted.type === 'reblog')
					&& groupedTypes.includes(extracted.type)
					&& mergeMap.has(`${extracted.type}:${extracted.statusId}`);
				if (!canMerge && groups.length >= limit) {
					reachedLimit = true;
					break;
				}
				pushRowCursors(row);
				appendCandidate(groups, mergeMap, extracted, groupedTypes);
			}
		}
		if (crossedBound || reachedLimit || groups.length >= limit || rows.length < batchLimit) break;
		const lastRow = ordered.at(-1)!;
		const next = ascending ? rowUpperId(lastRow) : string(lastRow.id);
		if (cursor && (ascending ? compareIds(next, cursor) <= 0 : compareIds(next, cursor) >= 0)) break;
		cursor = next;
	}

	const sortedGroups = [...groups].sort((a, b) => compareIds(b.maxId, a.maxId));
	const groupDismissChecks = sortedGroups.flatMap(group => {
		const groupKey = resolveGroupKey(group.type, group.maxId, group.count, groupedTypes);
		return groupKey.startsWith('grouped-')
			? [
				{ namespace: 'dismissed-notification', owner: c.userId, key: groupKey },
				{ namespace: 'dismissed-notification', owner: c.userId, key: group.maxId },
			]
			: [{ namespace: 'dismissed-notification', owner: c.userId, key: group.maxId }];
	});
	const dismissedGroupKeys = new Set((await routes.deps.store.getMany(groupDismissChecks)).map(entry => entry.key));
	const activeGroups = sortedGroups.filter(group => {
		const groupKey = resolveGroupKey(group.type, group.maxId, group.count, groupedTypes);
		return !dismissedGroupKeys.has(groupKey) && !dismissedGroupKeys.has(group.maxId);
	});

	if (!hydrate) {
		const notificationGroups = activeGroups.map(group => {
			const uniqueActorIds: string[] = [];
			for (const actor of group.actors) {
				const actorId = string(actor.id);
				if (!uniqueActorIds.includes(actorId)) uniqueActorIds.push(actorId);
			}
			const groupKey = resolveGroupKey(group.type, group.maxId, group.count, groupedTypes);
			return {
				group_key: groupKey,
				notifications_count: group.count,
				type: group.type,
				most_recent_notification_id: group.maxId,
				...(paginated ? { page_min_id: group.minId, page_max_id: group.maxId, latest_page_notification_at: group.latestAt } : {}),
				sample_account_ids: uniqueActorIds.slice(0, 8),
				...(group.statusId ? { status_id: group.statusId } : {}),
			};
		});
		return {
			accounts: [],
			statuses: [],
			notification_groups: notificationGroups,
			cursors: cursors.sort((a, b) => compareIds(string(b.id), string(a.id))),
			...(query.expand_accounts === 'partial_avatars' ? { partial_accounts: [] } : {}),
			groupActors: new Map(),
		};
	}

	const uniqueNotes = new Map<string, Json>();
	const actorIds = new Set<string>();
	for (const group of activeGroups) {
		for (const actor of group.actors) actorIds.add(string(actor.id));
		if (group.targetNote && group.statusId) uniqueNotes.set(group.statusId, group.targetNote);
	}
	const noteList = [...uniqueNotes.values()];
	const noteUsers = collectNoteUserIds(noteList);
	const prefetched = await routes.prefetchUsers(c, [...new Set([...actorIds, ...noteUsers.authors, ...noteUsers.mentions])]);
	const hydratedStatuses = noteList.length ? await routes.statuses(noteList, c) : [];
	const rawActors: Json[] = [];
	for (const group of activeGroups) {
		for (const actor of group.actors) rawActors.push(mergeUser(actor, prefetched.get(string(actor.id))));
	}
	const actorLocalEmojis = await routes.localEmojis.forUsers(rawActors, { ip: c.request.ip, userAgent: c.request.headers['user-agent'] });
	const hydratedStatusMap = new Map(hydratedStatuses.map(status => [string(status.id), status]));
	const accountsMap = new Map<string, Json>();
	const statusesMap = new Map<string, Json>();
	const notificationGroups: Json[] = [];
	const groupActors = new Map<string, Json[]>();

	for (const group of activeGroups) {
		if (group.statusId != null) {
			const hydratedStatus = hydratedStatusMap.get(group.statusId);
			if (!hydratedStatus) continue;
			statusesMap.set(group.statusId, hydratedStatus);
		}
		const uniqueGroupActors: Json[] = [];
		const seenActors = new Set<string>();
		for (const rawActor of group.actors) {
			const actorId = string(rawActor.id);
			if (seenActors.has(actorId)) continue;
			seenActors.add(actorId);
			let account = accountsMap.get(actorId);
			if (!account) {
				account = routes.deps.entities.account(mergeUser(rawActor, prefetched.get(actorId)), false, { localEmojis: actorLocalEmojis });
				accountsMap.set(actorId, account);
			}
			uniqueGroupActors.push(account);
		}
		const groupKey = resolveGroupKey(group.type, group.maxId, group.count, groupedTypes);
		groupActors.set(groupKey, uniqueGroupActors);
		notificationGroups.push({
			group_key: groupKey,
			notifications_count: group.count,
			type: group.type,
			most_recent_notification_id: group.maxId,
			...(paginated ? { page_min_id: group.minId, page_max_id: group.maxId, latest_page_notification_at: group.latestAt } : {}),
			sample_account_ids: uniqueGroupActors.slice(0, 8).map(account => string(account.id)),
			...(group.statusId ? { status_id: group.statusId } : {}),
		});
	}

	return {
		accounts: [...accountsMap.values()],
		statuses: [...statusesMap.values()],
		notification_groups: notificationGroups,
		cursors: cursors.sort((a, b) => compareIds(string(b.id), string(a.id))),
		...(query.expand_accounts === 'partial_avatars' ? { partial_accounts: [] } : {}),
		groupActors,
	};
}

async function findGroupedNotification(routes: Routes, c: RequestContext, parsed: ParsedMultiGroupKey, rawKey: string): Promise<{ body: Json; accounts: Json[] }> {
	if (await isDismissed(routes, c, rawKey) || await isDismissed(routes, c, parsed.anchorId)) throw new HttpError(404, 'Record not found');
	let maxId: string | undefined;
	const visited = new Set<string>();
	for (let attempt = 0; attempt < MAX_SCAN_PAGES; attempt++) {
		const page = await readGroupedPage(routes, c, 80, {
			grouped_types: [parsed.type],
			types: [parsed.type],
			...(maxId ? { max_id: maxId } : {}),
			...(c.query.expand_accounts !== undefined ? { expand_accounts: c.query.expand_accounts } : {}),
		}, true, false);
		const foundIndex = page.notification_groups.findIndex(group => group.group_key === rawKey || group.most_recent_notification_id === parsed.anchorId);
		if (foundIndex !== -1) {
			const group = page.notification_groups[foundIndex];
			const groupAccounts = page.groupActors.get(string(group.group_key)) ?? [];
			const status = group.status_id ? page.statuses.find(item => item.id === group.status_id) : undefined;
			return {
				body: {
					accounts: groupAccounts,
					statuses: status ? [status] : [],
					notification_groups: [group],
					...(c.query.expand_accounts === 'partial_avatars' ? { partial_accounts: [] } : {}),
				},
				accounts: groupAccounts,
			};
		}
		const oldestCursor = page.cursors.at(-1);
		const oldestId = oldestCursor ? string(oldestCursor.id) : '';
		if (!oldestId || compareIds(oldestId, parsed.anchorId) <= 0 || visited.has(oldestId)) break;
		visited.add(oldestId);
		maxId = oldestId;
	}
	throw new HttpError(404, 'Record not found');
}

async function readPage(routes: Routes, c: RequestContext, limit: number, query = c.query, hydrate = true): Promise<NotificationPage> {
	validateQuery(query);
	const types = strings(query.types);
	const excluded = strings(query.exclude_types);
	const accountId = string(query.account_id);
	const minId = string(query.min_id);
	const sinceId = string(query.since_id);
	const maxId = string(query.max_id);
	const cleared = await routes.deps.store.get<string>('notifications', c.userId, 'cleared');
	const lowerBound = [minId, sinceId, cleared ?? ''].filter(Boolean).sort(compareIds).at(-1) ?? '';
	if (maxId && lowerBound && compareIds(maxId, lowerBound) <= 0) return { notifications: [], cursors: [] };
	const ascending = !!minId;
	let cursor = ascending ? lowerBound : maxId;
	const notifications: Json[] = [];
	const cursors: Json[] = [];
	const seen = new Set<string>();
	const visited = new Set<string>();
	let pages = 0;
	const expandScanBatch = !hydrate && (types.length > 0 || excluded.length > 0 || accountId.length > 0);
	while (notifications.length < limit && pages++ < MAX_SCAN_PAGES) {
		if (visited.has(cursor)) break;
		visited.add(cursor);
		const batchLimit = expandScanBatch ? 100 : Math.min(100, limit - notifications.length);
		const rows = await c.call<Json[]>('i/notifications', { limit: batchLimit, markAsRead: false, ...(cursor ? { [ascending ? 'sinceId' : 'untilId']: cursor } : {}) });
		if (!rows.length) break;
		const ordered = [...rows].sort((a, b) => (ascending ? 1 : -1) * compareIds(string(a.id), string(b.id)));
		const candidates: Json[] = [];
		let crossedBound = false;
		for (const row of ordered) {
			const id = string(row.id);
			if ((ascending && maxId && compareIds(id, maxId) >= 0) || (!ascending && lowerBound && compareIds(id, lowerBound) <= 0)) { crossedBound = true; break; }
			if (seen.has(id)) continue;
			seen.add(id);
			candidates.push(row);
		}
		if (candidates.length) {
			const dismissedEntries = await routes.deps.store.getMany(candidates.map(row => ({ namespace: 'dismissed-notification', owner: c.userId, key: string(row.id) })));
			const dismissed = new Set(dismissedEntries.map(entry => entry.key));
			const matched: Array<{ row: Json; preview: Json }> = [];
			const remaining = limit - notifications.length;
			for (const row of candidates) {
				const id = string(row.id);
				cursors.push(row);
				if ((cleared && compareIds(id, cleared) <= 0) || dismissed.has(id)) continue;
				const preview = routes.deps.entities.notification(row, { viewerId: c.userId || null, allowLocalOnly: true });
				if (!preview || (types.length && !types.includes(preview.type)) || excluded.includes(preview.type) || (accountId && preview.account.id !== accountId)) continue;
				matched.push({ row, preview });
				if (matched.length === remaining) break;
			}
			if (!hydrate) {
				for (const item of matched) notifications.push(item.preview);
			} else if (matched.length) {
				const uniqueNotes = new Map<string, Json>();
				const actorIds = new Set<string>();
				for (const item of matched) {
					if (typeof item.preview.account?.id === 'string' && item.preview.account.id) actorIds.add(item.preview.account.id);
					const targetNote = notificationNote(item.row);
					if (item.preview.status && targetNote && typeof targetNote.id === 'string') {
						uniqueNotes.set(targetNote.id, targetNote);
					}
				}
				const noteList = [...uniqueNotes.values()];
				const noteUsers = collectNoteUserIds(noteList);
				const prefetched = await routes.prefetchUsers(c, [...new Set([...actorIds, ...noteUsers.authors, ...noteUsers.mentions])]);
				const mergedActors: Json[] = [];
				for (const item of matched) {
					const actorId = string(item.preview.account.id);
					const rawActor = item.row.user && typeof item.row.user === 'object' ? item.row.user : notificationNote(item.row)?.user;
					if (rawActor) mergedActors.push(mergeUser(rawActor, prefetched.get(actorId)));
				}
				const actorLocalEmojis = await routes.localEmojis.forUsers(mergedActors, { ip: c.request.ip, userAgent: c.request.headers['user-agent'] });
				const hydratedList = noteList.length ? await routes.statuses(noteList, c) : [];
				const hydratedById = new Map(hydratedList.map(status => [string(status.id), status]));
				for (const item of matched) {
					const actorId = string(item.preview.account.id);
					const rawActor = item.row.user && typeof item.row.user === 'object' ? item.row.user : notificationNote(item.row)?.user;
					const account = rawActor ? routes.deps.entities.account(mergeUser(rawActor, prefetched.get(actorId)), false, { localEmojis: actorLocalEmojis }) : item.preview.account;
					if (!item.preview.status) {
						notifications.push({ ...item.preview, account });
						continue;
					}
					const hydratedStatus = hydratedById.get(string(item.preview.status.id));
					if (!hydratedStatus) continue;
					notifications.push({ ...item.preview, account, status: hydratedStatus });
				}
			}
		}
		if (crossedBound || notifications.length === limit) break;
		const next = string(ordered.at(-1)!.id);
		if (cursor && (ascending ? compareIds(next, cursor) <= 0 : compareIds(next, cursor) >= 0)) break;
		cursor = next;
	}
	return { notifications: notifications.sort((a, b) => compareIds(b.id, a.id)), cursors: cursors.sort((a, b) => compareIds(b.id, a.id)) };
}

const BASE36_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';
const ULID_CHARS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const HEX_LOWER_CHARS = '0123456789abcdef';
const HEX_UPPER_CHARS = '0123456789ABCDEF';

function incrementAlphabet(id: string, alphabet: string): string | undefined {
	const chars = id.split('');
	for (let i = chars.length - 1; i >= 0; i--) {
		const index = alphabet.indexOf(chars[i]);
		if (index === -1) return undefined;
		if (index < alphabet.length - 1) {
			chars[i] = alphabet[index + 1];
			return chars.join('');
		}
		chars[i] = alphabet[0];
	}
	return undefined;
}

function nextProbeId(id: string): string | undefined {
	if (/^[0-9A-HJKMNP-TV-Z]{26}$/u.test(id)) return incrementAlphabet(id, ULID_CHARS);
	if (/^g[0-9a-f]{23}$/u.test(id)) {
		const nextHex = incrementAlphabet(id.slice(1), HEX_LOWER_CHARS);
		return nextHex ? `g${nextHex}` : undefined;
	}
	if (/^[0-9a-f]{16}$/u.test(id) || /^[0-9a-f]{24}$/u.test(id)) return incrementAlphabet(id, HEX_LOWER_CHARS);
	if (/^[0-9A-F]{16}$/u.test(id) || /^[0-9A-F]{24}$/u.test(id)) return incrementAlphabet(id, HEX_UPPER_CHARS);
	if (/^[0-9a-z]{1,32}$/u.test(id)) return incrementAlphabet(id, BASE36_CHARS);
	return undefined;
}

async function findNotification(routes: Routes, c: RequestContext, target: string): Promise<Json> {
	if (await isDismissed(routes, c, target)) throw new HttpError(404, 'Record not found');
	const cleared = await routes.deps.store.get<string>('notifications', c.userId, 'cleared');
	if (cleared && compareIds(target, cleared) <= 0) throw new HttpError(404, 'Record not found');
	const probeUntilId = nextProbeId(target);
	if (probeUntilId) {
		const probe = await c.call<Json[]>('i/notifications', { limit: 10, markAsRead: false, untilId: probeUntilId }).catch(() => []);
		const raw = probe.find(row => row.id === target);
		if (raw) {
			const result = await convert(routes, c, raw);
			if (result) return result;
			throw new HttpError(404, 'Record not found');
		}
	}
	let untilId: string | undefined;
	const visited = new Set<string>();
	let pages = 0;
	while (pages++ < MAX_SCAN_PAGES) {
		const rows = await c.call<Json[]>('i/notifications', { limit: 100, markAsRead: false, ...(untilId ? { untilId } : {}) });
		if (!rows.length) break;
		const raw = rows.find(row => row.id === target);
		if (raw) {
			const result = await convert(routes, c, raw);
			if (result) return result;
			break;
		}
		const oldest = rows.map(row => string(row.id)).sort(compareIds)[0];
		if (compareIds(oldest, target) < 0 || visited.has(oldest)) break;
		visited.add(oldest);
		untilId = oldest;
	}
	throw new HttpError(404, 'Record not found');
}

async function dismissNotification(routes: Routes, c: RequestContext, keys: string | readonly string[]): Promise<Json> {
	const entries = (Array.isArray(keys) ? keys : [keys]).filter((key): key is string => typeof key === 'string' && key.length > 0 && key.length <= 128 && /^[A-Za-z0-9_-]+$/u.test(key));
	if (!entries.length) throw new HttpError(404, 'Record not found');
	await routes.deps.store.transaction(async () => {
		for (const id of entries) await routes.deps.store.put('dismissed-notification', c.userId, id, true);
	});
	return {};
}

async function clearNotifications(routes: Routes, c: RequestContext): Promise<Json> {
	const latest = await c.call<Json[]>('i/notifications', { limit: 1, markAsRead: false });
	await c.call('notifications/mark-all-as-read');
	if (latest[0]) {
		const latestId = string(latest[0].id);
		await routes.deps.store.transaction(async () => {
			const existing = await routes.deps.store.get<string>('notifications', c.userId, 'cleared');
			if (!existing || compareIds(latestId, existing) > 0) await routes.deps.store.put('notifications', c.userId, 'cleared', latestId);
		});
	}
	return {};
}

async function unreadCount(routes: Routes, c: RequestContext): Promise<Json> {
	const marker = await routes.deps.store.get<Json>('marker', c.userId, 'notifications');
	const query = { types: c.query.types, exclude_types: c.query.exclude_types, account_id: c.query.account_id, grouped_types: c.query.grouped_types, since_id: marker?.last_read_id };
	const limit = integer(c.query.limit, 100, 1, 1000);
	if (wantsGroupedNative(query)) {
		const page = await readGroupedPage(routes, c, limit, query, false);
		return { count: page.notification_groups.length };
	}
	const page = await readPage(routes, c, limit, query, false);
	return { count: page.notifications.length };
}

export function registerNotifications(routes: Routes): void {
	routes.add('GET', '/api/v1/notifications', 'read:notifications', async c => {
		const page = await readPage(routes, c, integer(c.query.limit, 20, 1, 80));
		return routes.page(c, page.cursors, page.notifications);
	});
	routes.add('GET', '/api/v1/notifications/:id', 'read:notifications', c => findNotification(routes, c, string(c.params.id)));
	routes.add('POST', '/api/v1/notifications/:id/dismiss', 'write:notifications', c => dismissNotification(routes, c, string(c.params.id)));
	routes.add('POST', '/api/v1/notifications/clear', 'write:notifications', c => clearNotifications(routes, c));
	routes.add('GET', '/api/v1/notifications/unread_count', 'read:notifications', c => unreadCount(routes, c));
	registerGroupedNotifications(routes);
}

export function registerGroupedNotifications(routes: Routes): void {
	routes.add('GET', '/api/v2/notifications', 'read:notifications', async c => {
		const limit = integer(c.query.limit, 40, 1, 80);
		if (wantsGroupedNative(c.query)) {
			const page = await readGroupedPage(routes, c, limit);
			routes.page(c, page.cursors, []);
			return {
				accounts: page.accounts,
				statuses: page.statuses,
				notification_groups: page.notification_groups,
				...(page.partial_accounts ? { partial_accounts: page.partial_accounts } : {}),
			};
		}
		const page = await readPage(routes, c, limit);
		routes.page(c, page.cursors, []);
		return grouped(page.notifications, c, true);
	});
	routes.add('GET', '/api/v2/notifications/:group_key', 'read:notifications', async c => {
		validateQuery(c.query);
		const rawKey = string(c.params.group_key);
		const parsed = parseGroupKey(rawKey);
		if (parsed.kind === 'ungrouped') return grouped([await findNotification(routes, c, parsed.id)], c, false);
		return (await findGroupedNotification(routes, c, parsed, rawKey)).body;
	});
	routes.add('GET', '/api/v2/notifications/:group_key/accounts', 'read:notifications', async c => {
		const rawKey = string(c.params.group_key);
		const parsed = parseGroupKey(rawKey);
		if (parsed.kind === 'ungrouped') return [(await findNotification(routes, c, parsed.id)).account];
		return (await findGroupedNotification(routes, c, parsed, rawKey)).accounts;
	});
	routes.add('POST', '/api/v2/notifications/:group_key/dismiss', 'write:notifications', c => {
		const rawKey = string(c.params.group_key);
		const parsed = parseGroupKey(rawKey);
		return dismissNotification(routes, c, parsed.kind === 'ungrouped' ? parsed.id : [rawKey, parsed.anchorId]);
	});
	routes.add('POST', '/api/v2/notifications/clear', 'write:notifications', c => clearNotifications(routes, c));
	routes.add('GET', '/api/v2/notifications/unread_count', 'read:notifications', c => unreadCount(routes, c));
}
