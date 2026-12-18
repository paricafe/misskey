/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import * as Redis from 'ioredis';
import { In } from 'typeorm';
import { FanoutTimelineService } from '@/core/FanoutTimelineService.js';
import { GlobalEventService, type GlobalEvents } from '@/core/GlobalEventService.js';
import { subscribeInternalEvent } from '@/misc/redis-pubsub-bus.js';
import { UtilityService } from '@/core/UtilityService.js';
import { bindThis } from '@/decorators.js';
import { DI } from '@/di-symbols.js';
import * as Acct from '@/misc/acct.js';
import type { Packed } from '@/misc/json-schema.js';
import type { AntennasRepository, UserListMembershipsRepository } from '@/models/_.js';
import type { MiAntenna } from '@/models/social-models.js';
import type { MiNote } from '@/models/Note.js';
import type { MiUser } from '@/models/User.js';
import type { Serialized } from '@/types.js';
import { CacheService } from './CacheService.js';

type CompiledAntenna = {
	src: MiAntenna['src'];
	caseSensitive: boolean;
	usersRef: MiAntenna['users'];
	keywordsRef: MiAntenna['keywords'];
	excludeKeywordsRef: MiAntenna['excludeKeywords'];
	users: Set<string> | null;
	keywords: string[][];
	excludeKeywords: string[][];
};

type AntennaNoteMatchContext = { noteText: string | null; noteTextLower: string | null; matchUser?: string; matchWildcard?: string };
type NoteAuthor = { id: MiUser['id']; username: string; host: string | null; isBot: boolean };

const hydrateAntenna = (body: Serialized<MiAntenna>): MiAntenna => ({ ...body, lastUsedAt: new Date(body.lastUsedAt), user: null, userList: null });

const INLINE_TOKEN_START_RE = /`[^`\r\n]+`|<https?:\/\/[^\s>]+>|https?:\/\/|(?<![a-z0-9_])@[a-z0-9_]+(?:[.-]+[a-z0-9_]+)*(?:@[a-z0-9_]+(?:[.-]+[a-z0-9_]+)*)?/gi;
const URL_CHAR_RE = /[.,a-z0-9_/:%#@$&?!~=+-]/i;
const MAX_URL_BRACKET_DEPTH = 20;

// Mirror mfm-js URL grammar (urlChar plus balanced (...) and [...] segments) in linear time.
function scanBalancedUrlGroup(text: string, openIndex: number, depth: number): number {
	if (depth >= MAX_URL_BRACKET_DEPTH) return -1;
	const closeChar = text[openIndex] === '(' ? ')' : ']';
	let pos = openIndex + 1;
	while (pos < text.length) {
		const ch = text[pos];
		if (ch === closeChar) return pos + 1;
		if (ch === '(' || ch === '[') {
			const nestedEnd = scanBalancedUrlGroup(text, pos, depth + 1);
			if (nestedEnd === -1) return -1;
			pos = nestedEnd;
			continue;
		}
		if (URL_CHAR_RE.test(ch)) {
			pos += 1;
			continue;
		}
		return -1;
	}
	return -1;
}

function matchMfmUrlEnd(text: string, contentStart: number): number {
	let pos = contentStart;
	while (pos < text.length) {
		const ch = text[pos];
		if (ch === '(' || ch === '[') {
			const groupEnd = scanBalancedUrlGroup(text, pos, 0);
			if (groupEnd === -1) break;
			pos = groupEnd;
			continue;
		}
		if (URL_CHAR_RE.test(ch)) {
			pos += 1;
			continue;
		}
		break;
	}
	while (pos > contentStart && (text[pos - 1] === '.' || text[pos - 1] === ',')) {
		pos -= 1;
	}
	return pos;
}

function stripInlineMentions(segment: string): string {
	if (!segment.includes('@')) return segment;
	let out = '';
	let cursor = 0;
	INLINE_TOKEN_START_RE.lastIndex = 0;

	while (cursor < segment.length) {
		const match = INLINE_TOKEN_START_RE.exec(segment);
		if (!match) {
			out += segment.slice(cursor);
			break;
		}
		const token = match[0];
		const start = match.index;
		if (start > cursor) {
			out += segment.slice(cursor, start);
		}
		if (token.startsWith('`') || token.startsWith('<')) {
			out += token;
			cursor = start + token.length;
			continue;
		}
		if (token[0] === 'h' || token[0] === 'H') {
			const urlEnd = matchMfmUrlEnd(segment, start + token.length);
			if (urlEnd > start + token.length) {
				out += segment.slice(start, urlEnd);
				cursor = urlEnd;
				INLINE_TOKEN_START_RE.lastIndex = urlEnd;
			} else {
				out += token;
				cursor = start + token.length;
			}
			continue;
		}
		out += '\n';
		cursor = start + token.length;
	}

	return out;
}

// Replace MFM @user / @user@host mentions with line breaks so handles/domains never pollute antenna keywords or glue adjacent words.
export function stripMentionsForAntenna(input: string): string {
	if (!input.includes('@')) return input;
	const hasFence = input.includes('```');
	const hasPlain = /<plain>/i.test(input);
	if (!hasFence && !hasPlain) return stripInlineMentions(input);

	const lower = hasPlain ? input.toLowerCase() : '';
	let out = '';
	let cursor = 0;
	let fenceSearchFrom = 0;
	let canHaveFence = hasFence;
	let canHavePlain = hasPlain;

	while (cursor < input.length) {
		let fenceStart = -1;
		let fenceEnd = -1;
		if (canHaveFence) {
			let searchFrom = Math.max(cursor, fenceSearchFrom);
			while (searchFrom < input.length) {
				const idx = input.indexOf('```', searchFrom);
				if (idx === -1) {
					canHaveFence = false;
					break;
				}
				const atLineStart = idx === 0 || input[idx - 1] === '\n' || input[idx - 1] === '\r';
				const lineBreak = input.indexOf('\n', idx + 3);
				if (!atLineStart) {
					searchFrom = idx + 3;
					fenceSearchFrom = searchFrom;
					continue;
				}
				if (lineBreak === -1) {
					canHaveFence = false;
					break;
				}
				let closeSearch = lineBreak + 1;
				let foundClose = -1;
				while (closeSearch < input.length) {
					const closeIdx = input.indexOf('```', closeSearch);
					if (closeIdx === -1) {
						canHaveFence = false;
						break;
					}
					const closeAtLineStart = input[closeIdx - 1] === '\n' || input[closeIdx - 1] === '\r';
					const afterClose = closeIdx + 3;
					const closeAtLineEnd = afterClose === input.length || input[afterClose] === '\n' || input[afterClose] === '\r';
					if (closeAtLineStart && closeAtLineEnd) {
						foundClose = afterClose;
						break;
					}
					closeSearch = closeIdx + 3;
				}
				if (foundClose !== -1) {
					fenceStart = idx;
					fenceEnd = foundClose;
				} else {
					canHaveFence = false;
				}
				break;
			}
		}

		let plainStart = -1;
		let plainEnd = -1;
		if (canHavePlain) {
			const idx = lower.indexOf('<plain>', cursor);
			if (idx === -1) {
				canHavePlain = false;
			} else {
				const closeIdx = lower.indexOf('</plain>', idx + 7);
				if (closeIdx === -1) {
					canHavePlain = false;
				} else {
					plainStart = idx;
					plainEnd = closeIdx + 8;
				}
			}
		}

		let blockStart = -1;
		let blockEnd = -1;
		if (fenceStart !== -1 && (plainStart === -1 || fenceStart < plainStart)) {
			blockStart = fenceStart;
			blockEnd = fenceEnd;
		} else if (plainStart !== -1) {
			blockStart = plainStart;
			blockEnd = plainEnd;
		}

		if (blockStart === -1) {
			out += stripInlineMentions(input.slice(cursor));
			break;
		}
		out += stripInlineMentions(input.slice(cursor, blockStart));
		out += input.slice(blockStart, blockEnd);
		cursor = blockEnd;
	}

	return out;
}

@Injectable()
export class AntennaService implements OnApplicationShutdown {
	private antennasFetched = false;
	private antennas: MiAntenna[] = [];
	private unsubscribeInternal?: () => void;
	private compiledAntennas = new WeakMap<MiAntenna, CompiledAntenna>();

	constructor(
		@Inject(DI.redisForTimelines) private redisForTimelines: Redis.Redis,
		@Inject(DI.redisForSub) private redisForSub: Redis.Redis,
		@Inject(DI.antennasRepository) private antennasRepository: AntennasRepository,
		@Inject(DI.userListMembershipsRepository) private userListMembershipsRepository: UserListMembershipsRepository,
		private cacheService: CacheService,
		private utilityService: UtilityService,
		private globalEventService: GlobalEventService,
		private fanoutTimelineService: FanoutTimelineService,
	) {
		this.unsubscribeInternal = subscribeInternalEvent(this.redisForSub, this.onInternalEvent);
	}

	@bindThis
	private async onInternalEvent(event: GlobalEvents['internal']['payload']): Promise<void> {
		if (event.type === 'antennaCreated') {
			this.antennas.push(hydrateAntenna(event.body));
		} else if (event.type === 'antennaUpdated') {
			const idx = this.antennas.findIndex(a => a.id === event.body.id);
			const next = hydrateAntenna(event.body);
			if (idx >= 0) this.antennas[idx] = next; else this.antennas.push(next);
		} else if (event.type === 'antennaDeleted') {
			this.antennas = this.antennas.filter(a => a.id !== event.body.id);
		}
	}

	private compileAntenna(antenna: MiAntenna): CompiledAntenna {
		const cached = this.compiledAntennas.get(antenna);
		if (cached && cached.src === antenna.src && cached.caseSensitive === antenna.caseSensitive
			&& cached.usersRef === antenna.users && cached.keywordsRef === antenna.keywords && cached.excludeKeywordsRef === antenna.excludeKeywords) {
			return cached;
		}
		const normGroups = (groups: string[][]) => groups.map(xs => xs.filter(Boolean).map(x => antenna.caseSensitive ? x : x.toLowerCase())).filter(xs => xs.length > 0);
		const users = (antenna.src === 'users' || antenna.src === 'users_blacklist')
			? new Set(antenna.users.map(x => { const { username, host } = Acct.parse(x); return this.utilityService.getFullApAccount(username, host).toLowerCase(); }))
			: null;
		const compiled: CompiledAntenna = {
			src: antenna.src, caseSensitive: antenna.caseSensitive,
			usersRef: antenna.users, keywordsRef: antenna.keywords, excludeKeywordsRef: antenna.excludeKeywords,
			users, keywords: normGroups(antenna.keywords), excludeKeywords: normGroups(antenna.excludeKeywords),
		};
		this.compiledAntennas.set(antenna, compiled);
		return compiled;
	}

	private createMatchContext(note: MiNote | Packed<'Note'>): AntennaNoteMatchContext {
		if (note.text == null && note.cw == null) return { noteText: null, noteTextLower: null };
		return { noteText: stripMentionsForAntenna((note.text ?? '') + '\n' + (note.cw ?? '')), noteTextLower: null };
	}

	private matchKeywords(groups: string[][], caseSensitive: boolean, ctx: AntennaNoteMatchContext): boolean {
		if (ctx.noteText == null) return false;
		const text = caseSensitive ? ctx.noteText : (ctx.noteTextLower ??= ctx.noteText.toLowerCase());
		return groups.some(and => and.every(k => text.includes(k)));
	}

	private checkSyncFilters(antenna: MiAntenna, note: MiNote | Packed<'Note'>, noteUser: NoteAuthor, ctx: AntennaNoteMatchContext): boolean {
		if (antenna.excludeNotesInSensitiveChannel && note.channel?.isSensitive) return false;
		if (antenna.excludeBots && noteUser.isBot) return false;
		if (antenna.localOnly && noteUser.host != null) return false;
		if (!antenna.withReplies && note.replyId != null) return false;
		if (note.visibility === 'specified' && note.userId !== antenna.userId && !note.visibleUserIds?.includes(antenna.userId)) return false;
		if (antenna.withFile && note.fileIds && note.fileIds.length === 0) return false;
		if (antenna.src === 'list' && antenna.userListId == null) return false;

		const compiled = this.compileAntenna(antenna);
		if (compiled.users != null) {
			ctx.matchUser ??= this.utilityService.getFullApAccount(noteUser.username, noteUser.host).toLowerCase();
			ctx.matchWildcard ??= this.utilityService.getFullApAccount('*', noteUser.host).toLowerCase();
			const inUsers = compiled.users.has(ctx.matchUser) || compiled.users.has(ctx.matchWildcard);
			if ((antenna.src === 'users' && !inUsers) || (antenna.src === 'users_blacklist' && inUsers)) return false;
		}
		if (compiled.keywords.length > 0 && !this.matchKeywords(compiled.keywords, antenna.caseSensitive, ctx)) return false;
		if (compiled.excludeKeywords.length > 0 && this.matchKeywords(compiled.excludeKeywords, antenna.caseSensitive, ctx)) return false;
		return true;
	}

	@bindThis
	public async addNoteToAntennas(note: MiNote, noteUser: NoteAuthor): Promise<MiAntenna[]> {
		const antennas = await this.getAntennas();
		if (antennas.length === 0) return [];
		const ctx = this.createMatchContext(note);
		let candidates = antennas.filter(a => this.checkSyncFilters(a, note, noteUser, ctx));
		if (candidates.length === 0) return [];

		const listIds = [...new Set(candidates.filter(a => a.src === 'list' && a.userListId != null).map(a => a.userListId!))];
		if (listIds.length > 0) {
			const matched = new Set((await this.userListMembershipsRepository.find({ where: { userId: note.userId, userListId: In(listIds) }, select: { userListId: true } })).map(m => m.userListId));
			candidates = candidates.filter(a => a.src !== 'list' || matched.has(a.userListId!));
			if (candidates.length === 0) return [];
		}

		let matched = candidates;
		if (note.visibility === 'followers') {
			const ownerIds = [...new Set(candidates.filter(a => a.userId !== note.userId).map(a => a.userId))];
			const followingOwners = new Set<MiUser['id']>();
			await Promise.all(ownerIds.map(async id => {
				if (Object.hasOwn(await this.cacheService.userFollowingsCache.fetch(id), note.userId)) followingOwners.add(id);
			}));
			matched = candidates.filter(a => a.userId === note.userId || followingOwners.has(a.userId));
		}
		if (matched.length === 0) return [];

		const pipeline = this.redisForTimelines.pipeline();
		for (const antenna of matched) this.fanoutTimelineService.push(`antennaTimeline:${antenna.id}`, note.id, 200, pipeline);
		pipeline.exec();
		return matched;
	}

	@bindThis
	public async checkHitAntenna(antenna: MiAntenna, note: MiNote | Packed<'Note'>, noteUser: NoteAuthor): Promise<boolean> {
		if (!this.checkSyncFilters(antenna, note, noteUser, this.createMatchContext(note))) return false;
		if (note.visibility === 'followers' && antenna.userId !== note.userId
			&& !Object.hasOwn(await this.cacheService.userFollowingsCache.fetch(antenna.userId), note.userId)) return false;
		if (antenna.src === 'list' && (antenna.userListId == null
			|| !await this.userListMembershipsRepository.exists({ where: { userListId: antenna.userListId, userId: note.userId } }))) return false;
		return true;
	}

	@bindThis
	public async getAntennas() {
		if (!this.antennasFetched) {
			this.antennas = await this.antennasRepository.findBy({ isActive: true });
			this.antennasFetched = true;
		}
		return this.antennas;
	}

	@bindThis
	public async onMoveAccount(src: MiUser, dst: MiUser): Promise<void> {
		const srcAcct = this.utilityService.getFullApAccount(src.username, src.host).toLowerCase();
		const ids = (await this.getAntennas()).filter(a => a.users.some(u => {
			const { username, host } = Acct.parse(u);
			return this.utilityService.getFullApAccount(username, host).toLowerCase() === srcAcct;
		})).map(x => x.id);
		if (ids.length === 0) return;

		const dstUserAcct = '@' + Acct.toString({ username: dst.username, host: dst.host });
		await this.antennasRepository.createQueryBuilder('antenna').update()
			.set({ users: () => 'array_append(antenna.users, :dstUserAcct)' })
			.where('antenna.id IN (:...antennaIds)', { antennaIds: ids }).setParameters({ dstUserAcct }).execute();
		for (const updated of await this.antennasRepository.findBy({ id: In(ids) })) {
			this.globalEventService.publishInternalEvent('antennaUpdated', updated);
		}
	}

	@bindThis
	public dispose(): void {
		this.unsubscribeInternal?.();
		this.unsubscribeInternal = undefined;
	}

	@bindThis
	public onApplicationShutdown(): void {
		this.dispose();
	}
}
