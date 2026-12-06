/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { IsNull, MoreThan } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { Config } from '@/config.js';
import { MetaService } from '@/core/MetaService.js';
import { MAX_NOTE_TEXT_LENGTH } from '@/const.js';
import { MemorySingleCache } from '@/misc/cache.js';
import { bindThis } from '@/decorators.js';
import { NotesChart, UsersChart } from '@/core/chart/charts.js';
import { DEFAULT_POLICIES } from '@/core/RoleService.js';
import { SystemAccountService } from '@/core/SystemAccountService.js';
import type { UsersRepository } from '@/models/_.js';
import type { FastifyInstance, FastifyPluginOptions, FastifyReply } from 'fastify';

const NODEINFO_PATHS = { 21: '/nodeinfo/2.1', 20: '/nodeinfo/2.0' } as const;

@Injectable()
export class NodeinfoServerService {
	constructor(
		@Inject(DI.config) private config: Config,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		private systemAccountService: SystemAccountService,
		private metaService: MetaService,
		private notesChart: NotesChart,
		private usersChart: UsersChart,
	) {}

	@bindThis
	public getLinks() {
		return [
			{ rel: 'http://nodeinfo.diaspora.software/ns/schema/2.1', href: this.config.url + NODEINFO_PATHS[21] },
			{ rel: 'http://nodeinfo.diaspora.software/ns/schema/2.0', href: this.config.url + NODEINFO_PATHS[20] },
		];
	}

	@bindThis
	public createServer(fastify: FastifyInstance, _options: FastifyPluginOptions, done: (err?: Error) => void) {
		const buildNodeinfo = async (version: 20 | 21) => {
			const now = Date.now();
			const [notesChart, usersChart, meta, activeHalfyear, activeMonth, proxyAccount] = await Promise.all([
				this.notesChart.getChart('hour', 1, null),
				this.usersChart.getChart('hour', 1, null),
				this.metaService.fetch(true),
				this.usersRepository.count({ where: { host: IsNull(), lastActiveDate: MoreThan(new Date(now - 15_552_000_000)) } }),
				this.usersRepository.count({ where: { host: IsNull(), lastActiveDate: MoreThan(new Date(now - 2_592_000_000)) } }),
				this.systemAccountService.fetch('proxy'),
			]);
			const basePolicies = { ...DEFAULT_POLICIES, ...meta.policies };
			const maintainer = { name: meta.maintainerName, email: meta.maintainerEmail };
			return {
				software: {
					name: 'misskey',
					version: this.config.version,
					homepage: version >= 21 ? meta.repositoryUrl : 'https://misskey-hub.net',
					...(version >= 21 ? { repository: meta.repositoryUrl } : {}),
				},
				protocols: ['activitypub'],
				services: { inbound: [] as string[], outbound: ['atom1.0', 'rss2.0'] },
				openRegistrations: !meta.disableRegistration,
				usage: { users: { total: usersChart.local.total[0], activeHalfyear, activeMonth }, localPosts: notesChart.local.total[0], localComments: 0 },
				metadata: {
					nodeName: meta.name, nodeDescription: meta.description, nodeAdmins: [maintainer], maintainer,
					langs: meta.langs, tosUrl: meta.termsOfServiceUrl, privacyPolicyUrl: meta.privacyPolicyUrl,
					inquiryUrl: meta.inquiryUrl, impressumUrl: meta.impressumUrl, repositoryUrl: meta.repositoryUrl, feedbackUrl: meta.feedbackUrl,
					disableRegistration: meta.disableRegistration, disableLocalTimeline: !basePolicies.ltlAvailable, disableGlobalTimeline: !basePolicies.gtlAvailable,
					emailRequiredForSignup: meta.emailRequiredForSignup, enableHcaptcha: meta.enableHcaptcha, enableRecaptcha: meta.enableRecaptcha,
					enableMcaptcha: meta.enableMcaptcha, enableTurnstile: meta.enableTurnstile, maxNoteTextLength: MAX_NOTE_TEXT_LENGTH,
					enableEmail: meta.enableEmail, enableServiceWorker: meta.enableServiceWorker, proxyAccountName: proxyAccount.username,
					themeColor: meta.themeColor ?? '#86b300',
				},
			};
		};

		const cache = new MemorySingleCache<Awaited<ReturnType<typeof buildNodeinfo>>>(600_000);
		const replyVersion = async (version: 20 | 21, schemaVersion: '2.0' | '2.1', reply: FastifyReply) => {
			const base = await cache.fetch(() => buildNodeinfo(version));
			if (version === 20) delete base.software.repository;
			reply
				.type(`application/json; profile="http://nodeinfo.diaspora.software/ns/schema/${schemaVersion}#"`)
				.header('Cache-Control', 'public, max-age=600')
				.header('Access-Control-Allow-Headers', 'Accept')
				.header('Access-Control-Allow-Methods', 'GET, OPTIONS')
				.header('Access-Control-Allow-Origin', '*')
				.header('Access-Control-Expose-Headers', 'Vary');
			return { version: schemaVersion, ...base };
		};

		fastify.get(NODEINFO_PATHS[21], (_req, reply) => replyVersion(21, '2.1', reply));
		fastify.get(NODEINFO_PATHS[20], (_req, reply) => replyVersion(20, '2.0', reply));
		done();
	}
}
