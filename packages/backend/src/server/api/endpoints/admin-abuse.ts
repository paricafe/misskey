/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { WebhookTestService } from '@/core/WebhookTestService.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { systemWebhookEventTypes } from '@/models/SystemWebhook.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';

export const adminAbuseEndpoints = {
	'admin/abuse-report/notification-recipient/create': defineEndpoint({
		tags: ['admin', 'abuse-report', 'notification-recipient'],
		requireCredential: true,
		requireModerator: true,
		secure: true,
		kind: 'write:admin:abuse-report:notification-recipient',
		res: { type: 'object', ref: 'AbuseReportNotificationRecipient' },
		errors: {
			correlationCheckEmail: {
				message: 'If "method" is email, "userId" must be set.',
				code: 'CORRELATION_CHECK_EMAIL',
				id: '348bb8ae-575a-6fe9-4327-5811999def8f',
				httpStatusCode: 400,
			},
			correlationCheckWebhook: {
				message: 'If "method" is webhook, "systemWebhookId" must be set.',
				code: 'CORRELATION_CHECK_WEBHOOK',
				id: 'b0c15051-de2d-29ef-260c-9585cddd701a',
				httpStatusCode: 400,
			},
			emailAddressNotSet: {
				message: 'Email address is not set.',
				code: 'EMAIL_ADDRESS_NOT_SET',
				id: '7cc1d85e-2f58-fc31-b644-3de8d0d3421f',
				httpStatusCode: 400,
			},
		},
	}, p.obj({
		isActive: p.bool(),
		name: p.str({ minLength: 1, maxLength: 255 }),
		method: p.en(['email', 'webhook']),
		userId: p.id(),
		systemWebhookId: p.id(),
	}, ['isActive', 'name', 'method']), async (ps, me, ctx, ext) => {
		if (ps.method === 'email') {
			const userProfile = await ctx.userProfilesRepository.findOneBy({ userId: ps.userId });
			if (!ps.userId || !userProfile) {
				throw new ApiError(ext.errors.correlationCheckEmail);
			}

			if (!userProfile.email || !userProfile.emailVerified) {
				throw new ApiError(ext.errors.emailAddressNotSet);
			}
		}

		if (ps.method === 'webhook' && !ps.systemWebhookId) {
			throw new ApiError(ext.errors.correlationCheckWebhook);
		}

		const userId = ps.method === 'email' ? ps.userId : null;
		const systemWebhookId = ps.method === 'webhook' ? ps.systemWebhookId : null;
		const result = await ctx.abuseReportNotificationService.createRecipient(
			{
				isActive: ps.isActive,
				name: ps.name,
				method: ps.method,
				userId: userId ?? null,
				systemWebhookId: systemWebhookId ?? null,
			},
			me,
		);

		return ctx.abuseReportNotificationRecipientEntityService.pack(result);
	}),
	'admin/abuse-report/notification-recipient/delete': defineEndpoint({
		tags: ['admin', 'abuse-report', 'notification-recipient'],
		requireCredential: true,
		requireModerator: true,
		secure: true,
		kind: 'write:admin:abuse-report:notification-recipient',
	}, p.obj({ id: p.id() }, ['id']), async (ps, me, ctx) => {
		await ctx.abuseReportNotificationService.deleteRecipient(
			ps.id,
			me,
		);
	}),
	'admin/abuse-report/notification-recipient/list': defineEndpoint({
		tags: ['admin', 'abuse-report', 'notification-recipient'],
		requireCredential: true,
		requireModerator: true,
		secure: true,
		kind: 'read:admin:abuse-report:notification-recipient',
		res: s.bareArr({ type: 'object', ref: 'AbuseReportNotificationRecipient' }),
	}, p.obj({ method: p.arr(p.en(['email', 'webhook'])) }, []), async (ps, _me, ctx) => {
		const recipients = await ctx.abuseReportNotificationService.fetchRecipients({ method: ps.method });
		return ctx.abuseReportNotificationRecipientEntityService.packMany(recipients);
	}),
	'admin/abuse-report/notification-recipient/show': defineEndpoint({
		tags: ['admin', 'abuse-report', 'notification-recipient'],
		requireCredential: true,
		requireModerator: true,
		secure: true,
		kind: 'read:admin:abuse-report:notification-recipient',
		res: { type: 'object', ref: 'AbuseReportNotificationRecipient' },
		errors: {
			noSuchRecipient: {
				message: 'No such recipient.',
				code: 'NO_SUCH_RECIPIENT',
				id: '013de6a8-f757-04cb-4d73-cc2a7e3368e4',
				kind: 'server',
				httpStatusCode: 404,
			},
		},
	}, p.obj({ id: p.id() }, ['id']), async (ps, _me, ctx, ext) => {
		const recipients = await ctx.abuseReportNotificationService.fetchRecipients({ ids: [ps.id] });
		if (recipients.length === 0) {
			throw new ApiError(ext.errors.noSuchRecipient);
		}

		return ctx.abuseReportNotificationRecipientEntityService.pack(recipients[0]);
	}),
	'admin/abuse-report/notification-recipient/update': defineEndpoint({
		tags: ['admin', 'abuse-report', 'notification-recipient'],
		requireCredential: true,
		requireModerator: true,
		secure: true,
		kind: 'write:admin:abuse-report:notification-recipient',
		res: { type: 'object', ref: 'AbuseReportNotificationRecipient' },
		errors: {
			correlationCheckEmail: {
				message: 'If "method" is email, "userId" must be set.',
				code: 'CORRELATION_CHECK_EMAIL',
				id: '348bb8ae-575a-6fe9-4327-5811999def8f',
				httpStatusCode: 400,
			},
			correlationCheckWebhook: {
				message: 'If "method" is webhook, "systemWebhookId" must be set.',
				code: 'CORRELATION_CHECK_WEBHOOK',
				id: 'b0c15051-de2d-29ef-260c-9585cddd701a',
				httpStatusCode: 400,
			},
			emailAddressNotSet: {
				message: 'Email address is not set.',
				code: 'EMAIL_ADDRESS_NOT_SET',
				id: '7cc1d85e-2f58-fc31-b644-3de8d0d3421f',
				httpStatusCode: 400,
			},
		},
	}, p.obj({
		id: p.id(),
		isActive: p.bool(),
		name: p.str({ minLength: 1, maxLength: 255 }),
		method: p.en(['email', 'webhook']),
		userId: p.id(),
		systemWebhookId: p.id(),
	}, ['id', 'isActive', 'name', 'method']), async (ps, me, ctx, ext) => {
		if (ps.method === 'email') {
			const userProfile = await ctx.userProfilesRepository.findOneBy({ userId: ps.userId });
			if (!ps.userId || !userProfile) {
				throw new ApiError(ext.errors.correlationCheckEmail);
			}

			if (!userProfile.email || !userProfile.emailVerified) {
				throw new ApiError(ext.errors.emailAddressNotSet);
			}
		}

		if (ps.method === 'webhook' && !ps.systemWebhookId) {
			throw new ApiError(ext.errors.correlationCheckWebhook);
		}

		const userId = ps.method === 'email' ? ps.userId : null;
		const systemWebhookId = ps.method === 'webhook' ? ps.systemWebhookId : null;
		const result = await ctx.abuseReportNotificationService.updateRecipient(
			{
				id: ps.id,
				isActive: ps.isActive,
				name: ps.name,
				method: ps.method,
				userId: userId ?? null,
				systemWebhookId: systemWebhookId ?? null,
			},
			me,
		);

		return ctx.abuseReportNotificationRecipientEntityService.pack(result);
	}),
	'admin/abuse-user-reports': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'read:admin:abuse-user-reports',
		res: s.arr(s.obj({
			id: s.id({ example: 'xxxxxxxxxx' }),
			createdAt: s.date(),
			comment: s.str(),
			resolved: s.bool({ example: false }),
			reporterId: s.id(),
			targetUserId: s.id(),
			assigneeId: s.idN(),
			reporter: s.ref('UserDetailedNotMe'),
			targetUser: s.ref('UserDetailedNotMe'),
			assignee: s.refN('UserDetailedNotMe'),
			forwarded: s.bool(),
			resolvedAs: s.enN(['accept', 'reject', null]),
			moderationNote: s.str(),
		})),
	}, p.paged({
		state: p.strN({ default: null }),
		reporterOrigin: p.en(['combined', 'local', 'remote'], { default: 'combined' }),
		targetUserOrigin: p.en(['combined', 'local', 'remote'], { default: 'combined' }),
	}, []), async (ps, _me, ctx) => {
		const query = ctx.queryService.makePaginationQuery(ctx.abuseUserReportsRepository.createQueryBuilder('report'), ps.sinceId, ps.untilId, ps.sinceDate, ps.untilDate);

		switch (ps.state) {
			case 'resolved': query.andWhere('report.resolved = TRUE'); break;
			case 'unresolved': query.andWhere('report.resolved = FALSE'); break;
		}

		switch (ps.reporterOrigin) {
			case 'local': query.andWhere('report.reporterHost IS NULL'); break;
			case 'remote': query.andWhere('report.reporterHost IS NOT NULL'); break;
		}

		switch (ps.targetUserOrigin) {
			case 'local': query.andWhere('report.targetUserHost IS NULL'); break;
			case 'remote': query.andWhere('report.targetUserHost IS NOT NULL'); break;
		}

		const reports = await query.limit(ps.limit).getMany();

		return await ctx.abuseUserReportEntityService.packMany(reports);
	}),
	'admin/forward-abuse-user-report': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:resolve-abuse-user-report',
		errors: {
			noSuchAbuseReport: {
				message: 'No such abuse report.',
				code: 'NO_SUCH_ABUSE_REPORT',
				id: '8763e21b-d9bc-40be-acf6-54c1a6986493',
				kind: 'server',
				httpStatusCode: 404,
			},
		},
	}, p.obj({ reportId: p.id() }, ['reportId']), async (ps, me, ctx, ext) => {
		const report = await ctx.abuseUserReportsRepository.findOneBy({ id: ps.reportId });
		if (!report) {
			throw new ApiError(ext.errors.noSuchAbuseReport);
		}

		await ctx.abuseReportService.forward(report.id, me);
	}),
	'admin/resolve-abuse-user-report': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:resolve-abuse-user-report',
		errors: {
			noSuchAbuseReport: {
				message: 'No such abuse report.',
				code: 'NO_SUCH_ABUSE_REPORT',
				id: 'ac3794dd-2ce4-d878-e546-73c60c06b398',
				kind: 'server',
				httpStatusCode: 404,
			},
		},
	}, p.obj({ reportId: p.id(), resolvedAs: p.enN(['accept', 'reject', null]) }, ['reportId']), async (ps, me, ctx, ext) => {
		const report = await ctx.abuseUserReportsRepository.findOneBy({ id: ps.reportId });
		if (!report) {
			throw new ApiError(ext.errors.noSuchAbuseReport);
		}

		await ctx.abuseReportService.resolve([{ reportId: report.id, resolvedAs: ps.resolvedAs ?? null }], me);
	}),
	'admin/system-webhook/create': defineEndpoint({
		tags: ['admin', 'system-webhook'],
		requireCredential: true,
		requireModerator: true,
		secure: true,
		kind: 'write:admin:system-webhook',
		res: { type: 'object', ref: 'SystemWebhook' },
	}, p.obj({
		isActive: p.bool(),
		name: p.str({ minLength: 1, maxLength: 255 }),
		on: p.arr(p.en(systemWebhookEventTypes)),
		url: p.str({ minLength: 1, maxLength: 1024 }),
		secret: p.str({ maxLength: 1024, default: '' }),
	}, ['isActive', 'name', 'on', 'url']), async (ps, me, ctx) => {
		const result = await ctx.systemWebhookService.createSystemWebhook(
			{
				isActive: ps.isActive,
				name: ps.name,
				on: ps.on,
				url: ps.url,
				secret: ps.secret,
			},
			me,
		);

		return ctx.systemWebhookEntityService.pack(result);
	}),
	'admin/system-webhook/delete': defineEndpoint({
		tags: ['admin', 'system-webhook'],
		requireCredential: true,
		requireModerator: true,
		secure: true,
		kind: 'write:admin:system-webhook',
	}, p.obj({ id: p.id() }, ['id']), async (ps, me, ctx) => {
		await ctx.systemWebhookService.deleteSystemWebhook(
			ps.id,
			me,
		);
	}),
	'admin/system-webhook/list': defineEndpoint({
		tags: ['admin', 'system-webhook'],
		requireCredential: true,
		requireModerator: true,
		secure: true,
		kind: 'write:admin:system-webhook',
		res: s.bareArr({ type: 'object', ref: 'SystemWebhook' }),
	}, p.obj({ isActive: p.bool(), on: p.arr(p.en(systemWebhookEventTypes)) }, []), async (ps, _me, ctx) => {
		const webhooks = await ctx.systemWebhookService.fetchSystemWebhooks({
			isActive: ps.isActive,
			on: ps.on,
		});
		return ctx.systemWebhookEntityService.packMany(webhooks);
	}),
	'admin/system-webhook/show': defineEndpoint({
		tags: ['admin', 'system-webhook'],
		requireCredential: true,
		requireModerator: true,
		secure: true,
		kind: 'write:admin:system-webhook',
		res: { type: 'object', ref: 'SystemWebhook' },
		errors: {
			noSuchSystemWebhook: {
				message: 'No such SystemWebhook.',
				code: 'NO_SUCH_SYSTEM_WEBHOOK',
				id: '38dd1ffe-04b4-6ff5-d8ba-4e6a6ae22c9d',
				kind: 'server',
				httpStatusCode: 404,
			},
		},
	}, p.obj({ id: p.id() }, ['id']), async (ps, _me, ctx, ext) => {
		const webhooks = await ctx.systemWebhookService.fetchSystemWebhooks({ ids: [ps.id] });
		if (webhooks.length === 0) {
			throw new ApiError(ext.errors.noSuchSystemWebhook);
		}

		return ctx.systemWebhookEntityService.pack(webhooks[0]);
	}),
	'admin/system-webhook/test': defineEndpoint({
		tags: ['webhooks'],
		requireCredential: true,
		requireModerator: true,
		secure: true,
		kind: 'read:admin:system-webhook',
		limit: {
			duration: ms('15min'),
			max: 60,
		},
		errors: {
			noSuchWebhook: err('NO_SUCH_WEBHOOK', 'No such webhook.', '0c52149c-e913-18f8-5dc7-74870bfe0cf9'),
		},
	}, p.obj({
		webhookId: p.id(),
		type: p.en(systemWebhookEventTypes),
		override: p.obj({ url: { type: 'string', nullable: false }, secret: { type: 'string', nullable: false } }),
	}, ['webhookId', 'type']), async (ps, _me, ctx, ext) => {
		try {
			await ctx.webhookTestService.testSystemWebhook({
				webhookId: ps.webhookId,
				type: ps.type,
				override: ps.override,
			});
		} catch (e) {
			if (e instanceof WebhookTestService.NoSuchWebhookError) {
				throw new ApiError(ext.errors.noSuchWebhook);
			}
			throw e;
		}
	}),
	'admin/system-webhook/update': defineEndpoint({
		tags: ['admin', 'system-webhook'],
		requireCredential: true,
		requireModerator: true,
		secure: true,
		kind: 'write:admin:system-webhook',
		res: { type: 'object', ref: 'SystemWebhook' },
	}, p.obj({
		id: p.id(),
		isActive: p.bool(),
		name: p.str({ minLength: 1, maxLength: 255 }),
		on: p.arr(p.en(systemWebhookEventTypes)),
		url: p.str({ minLength: 1, maxLength: 1024 }),
		secret: p.str({ maxLength: 1024, default: '' }),
	}, ['id', 'isActive', 'name', 'on', 'url']), async (ps, me, ctx) => {
		const result = await ctx.systemWebhookService.updateSystemWebhook(
			{
				id: ps.id,
				isActive: ps.isActive,
				name: ps.name,
				on: ps.on,
				url: ps.url,
				secret: ps.secret,
			},
			me,
		);

		return ctx.systemWebhookEntityService.pack(result);
	}),
	'admin/update-abuse-user-report': defineEndpoint({
		tags: ['admin'],
		requireCredential: true,
		requireModerator: true,
		kind: 'write:admin:resolve-abuse-user-report',
		errors: {
			noSuchAbuseReport: {
				message: 'No such abuse report.',
				code: 'NO_SUCH_ABUSE_REPORT',
				id: '15f51cf5-46d1-4b1d-a618-b35bcbed0662',
				kind: 'server',
				httpStatusCode: 404,
			},
		},
	}, p.obj({ reportId: p.id(), moderationNote: p.str() }, ['reportId']), async (ps, me, ctx, ext) => {
		const report = await ctx.abuseUserReportsRepository.findOneBy({ id: ps.reportId });
		if (!report) {
			throw new ApiError(ext.errors.noSuchAbuseReport);
		}

		await ctx.abuseReportService.update(report.id, {
			moderationNote: ps.moderationNote,
		}, me);
	}),
};
