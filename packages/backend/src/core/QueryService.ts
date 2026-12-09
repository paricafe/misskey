/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { Brackets, ObjectLiteral } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { MiUser } from '@/models/User.js';
import type { UserProfilesRepository, FollowingsRepository, ChannelFollowingsRepository, BlockingsRepository, NoteThreadMutingsRepository, MutingsRepository, RenoteMutingsRepository, MiMeta } from '@/models/_.js';
import { bindThis } from '@/decorators.js';
import { IdService } from '@/core/IdService.js';
import type { SelectQueryBuilder } from 'typeorm';

export type NoteFilterContext = {
	mutedUserIds?: ReadonlySet<MiUser['id']>;
	blockedByUserIds?: ReadonlySet<MiUser['id']>;
	renoteMutedUserIds?: ReadonlySet<MiUser['id']>;
	mutedInstances?: readonly string[];
	followingUserIds?: readonly MiUser['id'][];
};

const INLINE_FILTER_LIMIT = 500;

@Injectable()
export class QueryService {
	constructor(
		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		@Inject(DI.followingsRepository)
		private followingsRepository: FollowingsRepository,

		@Inject(DI.channelFollowingsRepository)
		private channelFollowingsRepository: ChannelFollowingsRepository,

		@Inject(DI.blockingsRepository)
		private blockingsRepository: BlockingsRepository,

		@Inject(DI.noteThreadMutingsRepository)
		private noteThreadMutingsRepository: NoteThreadMutingsRepository,

		@Inject(DI.mutingsRepository)
		private mutingsRepository: MutingsRepository,

		@Inject(DI.renoteMutingsRepository)
		private renoteMutingsRepository: RenoteMutingsRepository,

		@Inject(DI.meta)
		private meta: MiMeta,

		private idService: IdService,
	) {
	}

	public makePaginationQuery<T extends ObjectLiteral>(
		q: SelectQueryBuilder<T>,
		sinceId?: string | null,
		untilId?: string | null,
		sinceDate?: number | null,
		untilDate?: number | null,
		targetColumn = 'id',
	): SelectQueryBuilder<T> {
		if (sinceId && untilId) {
			q.andWhere(`${q.alias}.${targetColumn} > :sinceId`, { sinceId: sinceId });
			q.andWhere(`${q.alias}.${targetColumn} < :untilId`, { untilId: untilId });
			q.orderBy(`${q.alias}.${targetColumn}`, 'DESC');
		} else if (sinceId) {
			q.andWhere(`${q.alias}.${targetColumn} > :sinceId`, { sinceId: sinceId });
			q.orderBy(`${q.alias}.${targetColumn}`, 'ASC');
		} else if (untilId) {
			q.andWhere(`${q.alias}.${targetColumn} < :untilId`, { untilId: untilId });
			q.orderBy(`${q.alias}.${targetColumn}`, 'DESC');
		} else if (sinceDate && untilDate) {
			q.andWhere(`${q.alias}.${targetColumn} > :sinceId`, { sinceId: this.idService.gen(sinceDate) });
			q.andWhere(`${q.alias}.${targetColumn} < :untilId`, { untilId: this.idService.gen(untilDate) });
			q.orderBy(`${q.alias}.${targetColumn}`, 'DESC');
		} else if (sinceDate) {
			q.andWhere(`${q.alias}.${targetColumn} > :sinceId`, { sinceId: this.idService.gen(sinceDate) });
			q.orderBy(`${q.alias}.${targetColumn}`, 'ASC');
		} else if (untilDate) {
			q.andWhere(`${q.alias}.${targetColumn} < :untilId`, { untilId: this.idService.gen(untilDate) });
			q.orderBy(`${q.alias}.${targetColumn}`, 'DESC');
		} else {
			q.orderBy(`${q.alias}.${targetColumn}`, 'DESC');
		}
		return q;
	}

	@bindThis
	public generateBaseNoteFilteringQuery(
		query: SelectQueryBuilder<any>,
		me: { id: MiUser['id'] } | null,
		{
			excludeUserFromMute,
			excludeAuthor,
			filterContext,
		}: {
			excludeUserFromMute?: MiUser['id'],
			excludeAuthor?: boolean,
			filterContext?: NoteFilterContext,
		} = {},
	): void {
		this.generateBlockedHostQueryForNote(query, excludeAuthor);
		this.generateSuspendedUserQueryForNote(query, excludeAuthor);
		if (me) {
			this.generateMutedUserQueryForNotes(query, me, {
				excludeUserFromMute,
				mutedUserIds: filterContext?.mutedUserIds,
				mutedInstances: filterContext?.mutedInstances,
			});
			this.generateBlockedUserQueryForNotes(query, me, {
				blockedByUserIds: filterContext?.blockedByUserIds,
			});
			this.generateMutedUserQueryForNotes(query, me, {
				noteColumn: 'renote',
				excludeUserFromMute,
				mutedUserIds: filterContext?.mutedUserIds,
				mutedInstances: filterContext?.mutedInstances,
			});
			this.generateBlockedUserQueryForNotes(query, me, {
				noteColumn: 'renote',
				blockedByUserIds: filterContext?.blockedByUserIds,
			});
		}
	}

	@bindThis
	public generateUgcVisibilityQueryForVisitor(q: SelectQueryBuilder<any>): void {
		if (this.meta.ugcVisibilityForVisitor === 'none') {
			q.andWhere('1=0');
		} else if (this.meta.ugcVisibilityForVisitor === 'local') {
			q.andWhere(`${q.alias}.userHost IS NULL`);
		}
	}

	@bindThis
	public generateBlockedUserQueryForNotes(
		q: SelectQueryBuilder<any>,
		me: { id: MiUser['id'] },
		{
			noteColumn = 'note',
			blockedByUserIds,
		}: {
			noteColumn?: string,
			blockedByUserIds?: ReadonlySet<MiUser['id']>,
		} = {},
	): void {
		if (blockedByUserIds != null) {
			if (blockedByUserIds.size === 0) return;
			if (blockedByUserIds.size <= INLINE_FILTER_LIMIT) {
				const paramName = `${noteColumn}_blockedByIds`;
				if (noteColumn === 'note') {
					q.andWhere(`${noteColumn}.userId != ALL(:${paramName}::varchar[])`);
				} else {
					q.andWhere(new Brackets(qb => {
						qb
							.where(`${noteColumn}.userId IS NULL`)
							.orWhere(`${noteColumn}.userId != ALL(:${paramName}::varchar[])`);
					}));
				}
				q
					.andWhere(new Brackets(qb => {
						qb
							.where(`${noteColumn}.replyUserId IS NULL`)
							.orWhere(`${noteColumn}.replyUserId != ALL(:${paramName}::varchar[])`);
					}))
					.andWhere(new Brackets(qb => {
						qb
							.where(`${noteColumn}.renoteUserId IS NULL`)
							.orWhere(`${noteColumn}.renoteUserId != ALL(:${paramName}::varchar[])`);
					}));
				q.setParameters({ [paramName]: [...blockedByUserIds] });
				return;
			}
		}

		const blockingQuery = this.blockingsRepository.createQueryBuilder('blocking')
			.select('blocking.blockerId')
			.where('blocking.blockeeId = :blockeeId', { blockeeId: me.id });

		q
			.andWhere(new Brackets(qb => {
				qb
					.where(`${noteColumn}.userId IS NULL`)
					.orWhere(`${noteColumn}.userId NOT IN (${ blockingQuery.getQuery() })`);
			}))
			.andWhere(new Brackets(qb => {
				qb
					.where(`${noteColumn}.replyUserId IS NULL`)
					.orWhere(`${noteColumn}.replyUserId NOT IN (${ blockingQuery.getQuery() })`);
			}))
			.andWhere(new Brackets(qb => {
				qb
					.where(`${noteColumn}.renoteUserId IS NULL`)
					.orWhere(`${noteColumn}.renoteUserId NOT IN (${ blockingQuery.getQuery() })`);
			}));

		q.setParameters(blockingQuery.getParameters());
	}

	@bindThis
	public generateBlockQueryForUsers(q: SelectQueryBuilder<any>, me: { id: MiUser['id'] }): void {
		const blockingQuery = this.blockingsRepository.createQueryBuilder('blocking')
			.select('blocking.blockeeId')
			.where('blocking.blockerId = :blockerId', { blockerId: me.id });

		const blockedQuery = this.blockingsRepository.createQueryBuilder('blocking')
			.select('blocking.blockerId')
			.where('blocking.blockeeId = :blockeeId', { blockeeId: me.id });

		q.andWhere(`user.id NOT IN (${ blockingQuery.getQuery() })`);
		q.setParameters(blockingQuery.getParameters());

		q.andWhere(`user.id NOT IN (${ blockedQuery.getQuery() })`);
		q.setParameters(blockedQuery.getParameters());
	}

	@bindThis
	public generateMutedNoteThreadQuery(q: SelectQueryBuilder<any>, me: { id: MiUser['id'] }): void {
		const mutedQuery = this.noteThreadMutingsRepository.createQueryBuilder('threadMuted')
			.select('threadMuted.threadId')
			.where('threadMuted.userId = :userId', { userId: me.id });

		q.andWhere(`note.id NOT IN (${ mutedQuery.getQuery() })`);
		q.andWhere(new Brackets(qb => {
			qb
				.where('note.threadId IS NULL')
				.orWhere(`note.threadId NOT IN (${ mutedQuery.getQuery() })`);
		}));

		q.setParameters(mutedQuery.getParameters());
	}

	@bindThis
	public generateMutedUserQueryForNotes(
		q: SelectQueryBuilder<any>,
		me: { id: MiUser['id'] },
		{
			excludeUserFromMute,
			noteColumn = 'note',
			mutedUserIds,
			mutedInstances,
		}: {
			excludeUserFromMute?: MiUser['id'],
			noteColumn?: string,
			mutedUserIds?: ReadonlySet<MiUser['id']>,
			mutedInstances?: readonly string[],
		} = {},
	): void {
		let inlineUserMutedHandled = false;
		if (mutedUserIds != null) {
			let filteredMuteIds: MiUser['id'][];
			if (excludeUserFromMute != null && mutedUserIds.has(excludeUserFromMute)) {
				filteredMuteIds = [];
				for (const id of mutedUserIds) {
					if (id !== excludeUserFromMute) filteredMuteIds.push(id);
				}
			} else {
				filteredMuteIds = [...mutedUserIds];
			}

			if (filteredMuteIds.length === 0) {
				inlineUserMutedHandled = true;
			} else if (filteredMuteIds.length <= INLINE_FILTER_LIMIT) {
				inlineUserMutedHandled = true;
				const paramName = `${noteColumn}_mutedUserIds`;
				if (noteColumn === 'note') {
					q.andWhere(`${noteColumn}.userId != ALL(:${paramName}::varchar[])`);
				} else {
					q.andWhere(new Brackets(qb => {
						qb
							.where(`${noteColumn}.userId IS NULL`)
							.orWhere(`${noteColumn}.userId != ALL(:${paramName}::varchar[])`);
					}));
				}
				q
					.andWhere(new Brackets(qb => {
						qb
							.where(`${noteColumn}.replyUserId IS NULL`)
							.orWhere(`${noteColumn}.replyUserId != ALL(:${paramName}::varchar[])`);
					}))
					.andWhere(new Brackets(qb => {
						qb
							.where(`${noteColumn}.renoteUserId IS NULL`)
							.orWhere(`${noteColumn}.renoteUserId != ALL(:${paramName}::varchar[])`);
					}));
				q.setParameters({ [paramName]: filteredMuteIds });
			}
		}

		if (!inlineUserMutedHandled) {
			const mutingQuery = this.mutingsRepository.createQueryBuilder('muting')
				.select('muting.muteeId')
				.where('muting.muterId = :muterId', { muterId: me.id });

			if (excludeUserFromMute) {
				mutingQuery.andWhere('muting.muteeId != :excludeId', { excludeId: excludeUserFromMute });
			}

			q
				.andWhere(new Brackets(qb => {
					qb
						.where(`${noteColumn}.userId IS NULL`)
						.orWhere(`${noteColumn}.userId NOT IN (${ mutingQuery.getQuery() })`);
				}))
				.andWhere(new Brackets(qb => {
					qb
						.where(`${noteColumn}.replyUserId IS NULL`)
						.orWhere(`${noteColumn}.replyUserId NOT IN (${ mutingQuery.getQuery() })`);
				}))
				.andWhere(new Brackets(qb => {
					qb
						.where(`${noteColumn}.renoteUserId IS NULL`)
						.orWhere(`${noteColumn}.renoteUserId NOT IN (${ mutingQuery.getQuery() })`);
				}));
			q.setParameters(mutingQuery.getParameters());
		}

		if (mutedInstances != null) {
			if (mutedInstances.length === 0) return;
			if (mutedInstances.length <= INLINE_FILTER_LIMIT) {
				const paramName = `${noteColumn}_mutedInstances`;
				q
					.andWhere(new Brackets(qb => {
						qb
							.where(`${noteColumn}.userHost IS NULL`)
							.orWhere(`${noteColumn}.userHost != ALL(:${paramName}::varchar[])`);
					}))
					.andWhere(new Brackets(qb => {
						qb
							.where(`${noteColumn}.replyUserHost IS NULL`)
							.orWhere(`${noteColumn}.replyUserHost != ALL(:${paramName}::varchar[])`);
					}))
					.andWhere(new Brackets(qb => {
						qb
							.where(`${noteColumn}.renoteUserHost IS NULL`)
							.orWhere(`${noteColumn}.renoteUserHost != ALL(:${paramName}::varchar[])`);
					}));
				q.setParameters({ [paramName]: [...mutedInstances] });
				return;
			}
		}

		const mutingInstanceQuery = this.userProfilesRepository.createQueryBuilder('user_profile')
			.select('user_profile.mutedInstances')
			.where('user_profile.userId = :muterId', { muterId: me.id });

		q
			.andWhere(new Brackets(qb => {
				qb
					.andWhere(`${noteColumn}.userHost IS NULL`)
					.orWhere(`NOT ((${ mutingInstanceQuery.getQuery() })::jsonb ? ${noteColumn}.userHost)`);
			}))
			.andWhere(new Brackets(qb => {
				qb
					.where(`${noteColumn}.replyUserHost IS NULL`)
					.orWhere(`NOT ((${ mutingInstanceQuery.getQuery() })::jsonb ? ${noteColumn}.replyUserHost)`);
			}))
			.andWhere(new Brackets(qb => {
				qb
					.where(`${noteColumn}.renoteUserHost IS NULL`)
					.orWhere(`NOT ((${ mutingInstanceQuery.getQuery() })::jsonb ? ${noteColumn}.renoteUserHost)`);
			}));

		q.setParameters(mutingInstanceQuery.getParameters());
	}

	@bindThis
	public generateMutedUserQueryForUsers(q: SelectQueryBuilder<any>, me: { id: MiUser['id'] }): void {
		const mutingQuery = this.mutingsRepository.createQueryBuilder('muting')
			.select('muting.muteeId')
			.where('muting.muterId = :muterId', { muterId: me.id });

		q.andWhere(`user.id NOT IN (${ mutingQuery.getQuery() })`);

		q.setParameters(mutingQuery.getParameters());
	}

	@bindThis
	public generateVisibilityQuery(
		q: SelectQueryBuilder<any>,
		me?: { id: MiUser['id'] } | null,
		{ followingUserIds }: { followingUserIds?: readonly MiUser['id'][] } = {},
	): void {
		if (me == null) {
			if (this.meta.ugcVisibilityForVisitor === 'none') q.andWhere('1=0');

			q.andWhere(new Brackets(qb => {
				qb
					.where('note.visibility = \'public\'')
					.orWhere('note.visibility = \'home\'');
			}));
		} else {
			const useInlineFollowings = followingUserIds != null && followingUserIds.length <= INLINE_FILTER_LIMIT;
			const followingQuery = useInlineFollowings
				? null
				: this.followingsRepository.createQueryBuilder('following')
					.select('following.followeeId')
					.where('following.followerId = :meId');

			q.andWhere(new Brackets(qb => {
				qb
					.where(new Brackets(qb => {
						qb
							.where('note.visibility = \'public\'')
							.orWhere('note.visibility = \'home\'');
					}))
					.orWhere('note.userId = :meId')
					.orWhere(':meIdAsList <@ note.visibleUserIds')
					.orWhere(new Brackets(qb => {
						qb
							.where('note.visibility = \'followers\'')
							.andWhere(new Brackets(qb => {
								if (useInlineFollowings) {
									if (followingUserIds.length > 0) {
										qb
											.where('note.userId = ANY(:followingUserIds::varchar[])')
											.orWhere('note.replyUserId = :meId')
											// specified の場合はメンションされていても visibleUserIds に含まれていなければ見れない
											.orWhere(':meIdAsList <@ note.mentions');
									} else {
										qb
											.where('note.replyUserId = :meId')
											.orWhere(':meIdAsList <@ note.mentions');
									}
								} else {
									qb
										.where(`note.userId IN (${ followingQuery!.getQuery() })`)
										.orWhere('note.replyUserId = :meId')
										.orWhere(':meIdAsList <@ note.mentions');
								}
							}));
					}));
			}));

			q.setParameters({
				meId: me.id,
				meIdAsList: [me.id],
				...(useInlineFollowings && followingUserIds.length > 0 ? { followingUserIds: [...followingUserIds] } : {}),
			});
		}
	}

	@bindThis
	public generateMutedUserRenotesQueryForNotes(
		q: SelectQueryBuilder<any>,
		me: { id: MiUser['id'] },
		{ renoteMutedUserIds }: { renoteMutedUserIds?: ReadonlySet<MiUser['id']> } = {},
	): void {
		if (renoteMutedUserIds != null) {
			if (renoteMutedUserIds.size === 0) return;
			if (renoteMutedUserIds.size <= INLINE_FILTER_LIMIT) {
				q.andWhere(new Brackets(qb => {
					qb
						.where(new Brackets(qb => {
							qb.where('note.renoteId IS NOT NULL');
							qb.andWhere('note.text IS NULL');
							qb.andWhere('note.userId != ALL(:renoteMutedIds::varchar[])');
						}))
						.orWhere('note.renoteId IS NULL')
						.orWhere('note.text IS NOT NULL');
				}));
				q.setParameters({ renoteMutedIds: [...renoteMutedUserIds] });
				return;
			}
		}

		const mutingQuery = this.renoteMutingsRepository.createQueryBuilder('renote_muting')
			.select('renote_muting.muteeId')
			.where('renote_muting.muterId = :muterId', { muterId: me.id });

		q.andWhere(new Brackets(qb => {
			qb
				.where(new Brackets(qb => {
					qb.where('note.renoteId IS NOT NULL');
					qb.andWhere('note.text IS NULL');
					qb.andWhere(`note.userId NOT IN (${ mutingQuery.getQuery() })`);
				}))
				.orWhere('note.renoteId IS NULL')
				.orWhere('note.text IS NOT NULL');
		}));

		q.setParameters(mutingQuery.getParameters());
	}

	@bindThis
	public generateBlockedHostQueryForNote(q: SelectQueryBuilder<any>, excludeAuthor?: boolean): void {
		if (this.meta.blockedHosts.length === 0) {
			return;
		}
		const nonBlockedHostQuery = (match: string) => `${match} NOT ILIKE ALL(ARRAY[:...blocked])`;
		q.setParameters({ blocked: this.meta.blockedHosts.flatMap(x => [x, `%.${x}`]) });

		if (excludeAuthor) {
			const instanceSuspension = (user: string) => new Brackets(qb => qb
				.where(`note.${user}Id IS NULL`)
				.orWhere(`note.userId = note.${user}Id`)
				.orWhere(`note.${user}Host IS NULL`)
				.orWhere(nonBlockedHostQuery(`note.${user}Host`)));

			q
				.andWhere(instanceSuspension('replyUser'))
				.andWhere(instanceSuspension('renoteUser'));
		} else {
			const instanceSuspension = (user: string) => new Brackets(qb => qb
				.where(`note.${user}Id IS NULL`)
				.orWhere(`note.${user}Host IS NULL`)
				.orWhere(nonBlockedHostQuery(`note.${user}Host`)));

			q
				.andWhere(instanceSuspension('user'))
				.andWhere(instanceSuspension('replyUser'))
				.andWhere(instanceSuspension('renoteUser'));
		}
	}

	@bindThis
	public generateSuspendedUserQueryForNote(q: SelectQueryBuilder<any>, excludeAuthor?: boolean): void {
		if (excludeAuthor) {
			const brakets = (user: string) => new Brackets(qb => qb
				.where(`${user}.id IS NULL`)
				.orWhere(`user.id = ${user}.id`)
				.orWhere(`${user}.isSuspended = FALSE`));
			q
				.andWhere(brakets('replyUser'))
				.andWhere(brakets('renoteUser'));
		} else {
			const brakets = (user: string) => new Brackets(qb => qb
				.where(`${user}.id IS NULL`)
				.orWhere(`${user}.isSuspended = FALSE`));
			q
				.andWhere('user.isSuspended = FALSE')
				.andWhere(brakets('replyUser'))
				.andWhere(brakets('renoteUser'));
		}
	}

	@bindThis
	public generateFollowingRelationVisibilityQuery(q: SelectQueryBuilder<any>, list: 'followers' | 'following', me?: { id: MiUser['id'] } | null): void {
		const alias = q.alias;
		const ownerColumn = list === 'followers' ? `${alias}.followeeId` : `${alias}.followerId`;
		const visibilityColumn = list === 'followers' ? 'ownerProfile.followersVisibility' : 'ownerProfile.followingVisibility';

		q.innerJoin(this.userProfilesRepository.metadata.targetName, 'ownerProfile', `ownerProfile.userId = ${ownerColumn}`);

		if (me == null) {
			q.andWhere(`${visibilityColumn} = 'public'`);
			return;
		}

		const meFollowingQuery = this.followingsRepository.createQueryBuilder('meFollowing')
			.select('meFollowing.followeeId')
			.where('meFollowing.followerId = :meId');

		q.andWhere(new Brackets(qb => {
			qb
				.where(`${visibilityColumn} = 'public'`)
				.orWhere(`${ownerColumn} = :meId`)
				.orWhere(new Brackets(qb => {
					qb
						.where(`${visibilityColumn} = 'followers'`)
						.andWhere(`${ownerColumn} IN (${ meFollowingQuery.getQuery() })`);
				}));
		}));

		q.setParameters({ meId: me.id });
	}
}
