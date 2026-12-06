/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { URL } from 'node:url';
import { err, p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';

export const adminFederationEndpoints = {
	'admin/federation/delete-all-files': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:federation',
	}, p.obj({ host: p.str() }, ['host']), async (ps, _me, ctx) => {
		const files = await ctx.driveFilesRepository.findBy({
			userHost: ps.host,
		});

		for (const file of files) {
			ctx.driveService.deleteFile(file);
		}
	}),
	'admin/federation/refresh-remote-instance-metadata': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:federation',
	}, p.obj({ host: p.str() }, ['host']), async (ps, _me, ctx) => {
		const instance = await ctx.instancesRepository.findOneBy({ host: ctx.utilityService.toPuny(ps.host) });

		if (instance == null) {
			throw new Error('instance not found');
		}

		ctx.fetchInstanceMetadataService.fetchInstanceMetadata(instance, true);
	}),
	'admin/federation/remove-all-following': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:federation',
	}, p.obj({ host: p.str() }, ['host']), async (ps, _me, ctx) => {
		const followings = await ctx.followingsRepository.findBy({
			followerHost: ps.host,
		});

		const pairs = await Promise.all(followings.map(f => Promise.all([
			ctx.usersRepository.findOneByOrFail({ id: f.followerId }),
			ctx.usersRepository.findOneByOrFail({ id: f.followeeId }),
		]).then(([from, to]) => [{ id: from.id }, { id: to.id }])));

		ctx.queueService.createUnfollowJob(pairs.map(p => ({ from: p[0], to: p[1], silent: true })));
	}),
	'admin/federation/update-instance': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:federation',
	}, p.obj({ host: p.str(), isSuspended: p.bool(), moderationNote: p.str() }, ['host']), async (ps, me, ctx) => {
		const instance = await ctx.instancesRepository.findOneBy({ host: ctx.utilityService.toPuny(ps.host) });

		if (instance == null) {
			throw new Error('instance not found');
		}

		const isSuspendedBefore = instance.suspensionState !== 'none';
		let suspensionState: undefined | 'manuallySuspended' | 'none';

		if (ps.isSuspended != null && isSuspendedBefore !== ps.isSuspended) {
			suspensionState = ps.isSuspended ? 'manuallySuspended' : 'none';
		}

		await ctx.federatedInstanceService.update(instance.id, {
			suspensionState,
			moderationNote: ps.moderationNote,
		});

		if (ps.isSuspended != null && isSuspendedBefore !== ps.isSuspended) {
			if (ps.isSuspended) {
				ctx.moderationLogService.log(me, 'suspendRemoteInstance', {
					id: instance.id,
					host: instance.host,
				});
			} else {
				ctx.moderationLogService.log(me, 'unsuspendRemoteInstance', {
					id: instance.id,
					host: instance.host,
				});
			}
		}

		if (ps.moderationNote != null && instance.moderationNote !== ps.moderationNote) {
			ctx.moderationLogService.log(me, 'updateRemoteInstanceNote', {
				id: instance.id,
				host: instance.host,
				before: instance.moderationNote,
				after: ps.moderationNote,
			});
		}
	}),
	'admin/relays/add': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:relays',
		errors: { invalidUrl: err('INVALID_URL', 'Invalid URL', 'fb8c92d3-d4e5-44e7-b3d4-800d5cef8b2c') },
		res: s.obj({
			id: s.id(),
			inbox: s.url(),
			status: s.en(['requesting', 'accepted', 'rejected'], { default: 'requesting' }),
		}),
	}, p.obj({ inbox: p.str() }, ['inbox']), async (ps, _me, ctx, ext) => {
		try {
			if (new URL(ps.inbox).protocol !== 'https:') throw new Error('https only');
		} catch {
			throw new ApiError(ext.errors.invalidUrl);
		}

		return await ctx.relayService.addRelay(ps.inbox);
	}),
	'admin/relays/list': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:relays',
		res: s.arr(s.obj({
			id: s.id(),
			inbox: s.url(),
			status: s.en(['requesting', 'accepted', 'rejected'], { default: 'requesting' }),
		})),
	}, p.obj({}, []), async (_ps, _me, ctx) => {
		return await ctx.relayService.listRelay();
	}),
	'admin/relays/remove': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:relays',
	}, p.obj({ inbox: p.str() }, ['inbox']), async (ps, _me, ctx) => {
		return await ctx.relayService.removeRelay(ps.inbox);
	}),
};
