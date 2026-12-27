/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { URL } from 'node:url';
import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import httpSignature from '@peertube/http-signature';
import * as Bull from 'bullmq';
import type Logger from '@/logger.js';
import { FederatedInstanceService } from '@/core/FederatedInstanceService.js';
import { FetchInstanceMetadataService } from '@/core/FetchInstanceMetadataService.js';
import { ApRequestChart, FederationChart, InstanceChart } from '@/core/chart/charts.js';
import { getApId, isActor, isDelete, type IActivity } from '@/core/activitypub/type.js';
import type { MiRemoteUser } from '@/models/User.js';
import type { MiUserPublickey } from '@/models/user-models.js';
import { ApDbResolverService } from '@/core/activitypub/ApDbResolverService.js';
import { StatusError } from '@/misc/status-error.js';
import { UtilityService } from '@/core/UtilityService.js';
import { ApPersonService } from '@/core/activitypub/models/ApPersonService.js';
import { JsonLdError, JsonLdService } from '@/core/activitypub/JsonLdService.js';
import { ApInboxService } from '@/core/activitypub/ApInboxService.js';
import { bindThis } from '@/decorators.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { CollapsedQueue } from '@/misc/collapsed-queue.js';
import { MiNote } from '@/models/Note.js';
import { MiMeta } from '@/models/Meta.js';
import { DI } from '@/di-symbols.js';
import { QueueLoggerService } from '../QueueLoggerService.js';
import type { InboxJobData } from '../types.js';

type UpdateInstanceJob = { latestRequestReceivedAt: Date; shouldUnsuspend: boolean };

const INBOX_IDENTIFIABLE_ERRORS: Record<string, string | null> = {
	'689ee33f-f97c-479a-ac49-1b9f8140af99': 'blocked notes with prohibited words',
	'85ab9bd7-3a41-4530-959d-f07073900109': 'actor has been suspended',
	'd450b8a9-48e4-4dab-ae36-f4db763fda7c': null,
	'9f466dab-c856-48cd-9e65-ff90ff750580': 'note contains too many mentions',
	'09d79f9e-64f1-4316-9cfa-e75c4d091574': 'skip: blocked instance',
};

const isUnrecoverableJsonLdError = (error: unknown): boolean => {
	if (error instanceof JsonLdError) return true;
	if (!(error instanceof Error)) return false;
	if (error.name === 'jsonld.ValidationError' || error.name === 'jsonld.SyntaxError') return true;
	const details = (error as { details?: { cause?: unknown } }).details;
	return details?.cause instanceof JsonLdError || error.cause instanceof JsonLdError;
};

@Injectable()
export class InboxProcessorService implements OnApplicationShutdown {
	private logger: Logger;
	private updateInstanceQueue: CollapsedQueue<MiNote['id'], UpdateInstanceJob>;

	constructor(
		@Inject(DI.meta) private meta: MiMeta,
		private utilityService: UtilityService,
		private apInboxService: ApInboxService,
		private federatedInstanceService: FederatedInstanceService,
		private fetchInstanceMetadataService: FetchInstanceMetadataService,
		private jsonLdService: JsonLdService,
		private apPersonService: ApPersonService,
		private apDbResolverService: ApDbResolverService,
		private instanceChart: InstanceChart,
		private apRequestChart: ApRequestChart,
		private federationChart: FederationChart,
		private queueLoggerService: QueueLoggerService,
	) {
		this.logger = this.queueLoggerService.logger.createSubLogger('inbox');
		this.updateInstanceQueue = new CollapsedQueue(process.env.NODE_ENV !== 'test' ? 60 * 1000 * 5 : 0, this.collapseUpdateInstanceJobs, this.performUpdateInstance);
	}

	@bindThis
	public async process(job: Bull.Job<InboxJobData>): Promise<string> {
		const { signature } = job.data;
		let { activity } = job.data;
		this.logger.debug(() => { const info = Object.assign({}, activity); delete info['@context']; return JSON.stringify(info, null, 2); });

		const host = this.utilityService.toPuny(new URL(signature.keyId).hostname);
		if (!this.utilityService.isFederationAllowedHost(host)) return `Blocked request: ${host}`;
		const keyIdLower = signature.keyId.toLowerCase();
		if (keyIdLower.startsWith('acct:')) return `Old keyId is no longer supported. ${keyIdLower}`;

		if (isDelete(activity) && typeof activity.object === 'object' && (isActor(activity.object) || getApId(activity.actor) === getApId(activity.object))) {
			const targetApId = getApId(activity.object);
			if (await this.apDbResolverService.getUserFromApId(targetApId) == null) return `skip: user not found for delete activity. ${getApId(targetApId)}`;
		}

		let authUser: { user: MiRemoteUser; key: MiUserPublickey | null } | null = await this.apDbResolverService.getAuthUserFromKeyId(signature.keyId);
		if (authUser == null) {
			try {
				authUser = await this.apDbResolverService.getAuthUserFromApId(getApId(activity.actor));
			} catch (err) {
				if (err instanceof StatusError && !err.isRetryable) throw new Bull.UnrecoverableError(`skip: Ignored deleted actors on both ends ${getApId(activity.actor)} - ${err.statusCode}`);
				throw err;
			}
		}
		if (authUser == null) throw new Bull.UnrecoverableError(`skip: failed to resolve user ${getApId(activity.actor)}`);
		if (authUser.key == null) throw new Bull.UnrecoverableError(`skip: failed to resolve user publicKey ${getApId(activity.actor)}`);

		if (!httpSignature.verifySignature(signature, authUser.key.keyPem) || authUser.user.uri !== getApId(activity.actor)) {
			const ldSignature = activity.signature;
			if (!ldSignature) throw new Bull.UnrecoverableError(`skip: http-signature verification failed and no LD-Signature. keyId=${signature.keyId}`);
			if (ldSignature.type !== 'RsaSignature2017') throw new Bull.UnrecoverableError(`skip: unsupported LD-signature type ${ldSignature.type}`);
			if (ldSignature.creator) await this.apPersonService.resolvePerson(ldSignature.creator.replace(/#.*/, '')).catch(() => null);

			authUser = await this.apDbResolverService.getAuthUserFromKeyId(ldSignature.creator);
			if (authUser == null) throw new Bull.UnrecoverableError('skip: LD-Signatureのユーザーが取得できませんでした');
			if (authUser.key == null) throw new Bull.UnrecoverableError('skip: LD-SignatureのユーザーはpublicKeyを持っていませんでした');

			const jsonLd = this.jsonLdService.use();
			delete activity.signature;
			try { activity = await jsonLd.compact(activity) as IActivity; } catch (error) {
				if (isUnrecoverableJsonLdError(error)) throw new Bull.UnrecoverableError(`skip: failed to compact activity: ${error}`);
				throw error;
			}
			try { jsonLd.checkForForbiddenDirectives(activity); } catch (error) { throw new Bull.UnrecoverableError(`skip: ${error}`); }

			this.logger.debug(() => { const compactedInfo = Object.assign({}, activity); delete compactedInfo['@context']; return `compacted: ${JSON.stringify(compactedInfo, null, 2)}`; });
			activity.signature = ldSignature;
			jsonLd.freeze();

			try {
				if (!(await jsonLd.verifyRsaSignature2017(activity, authUser.key.keyPem))) throw new Bull.UnrecoverableError('skip: LD-Signatureの検証に失敗しました');
			} catch (error) {
				if (isUnrecoverableJsonLdError(error)) throw new Bull.UnrecoverableError(`skip: encountered a JSON-LD error while verifying signature: ${error}`);
				throw error;
			}
			if (authUser.user.uri !== getApId(activity.actor)) throw new Bull.UnrecoverableError(`skip: LD-Signature user(${authUser.user.uri}) !== activity.actor(${getApId(activity.actor)})`);
			const ldHost = this.utilityService.extractDbHost(authUser.user.uri);
			if (!this.utilityService.isFederationAllowedHost(ldHost)) throw new Bull.UnrecoverableError(`Blocked request: ${ldHost}`);
		}

		if (typeof activity.id === 'string') {
			const signerHost = this.utilityService.extractDbHost(authUser.user.uri!);
			const activityIdHost = this.utilityService.extractDbHost(activity.id);
			if (signerHost !== activityIdHost) throw new Bull.UnrecoverableError(`skip: signerHost(${signerHost}) !== activity.id host(${activityIdHost}`);
		} else if (activity.id == null) {
			delete activity.id;
		} else {
			throw new Bull.UnrecoverableError('skip: activity id is not a string');
		}

		this.apRequestChart.inbox();
		this.federationChart.inbox(authUser.user.host);
		process.nextTick(async () => {
			const i = await (this.meta.enableStatsForFederatedInstances
				? this.federatedInstanceService.fetchOrRegister(authUser.user.host)
				: this.federatedInstanceService.fetch(authUser.user.host));
			if (i == null) return;
			this.updateInstanceQueue.enqueue(i.id, { latestRequestReceivedAt: new Date(), shouldUnsuspend: i.suspensionState === 'autoSuspendedForNotResponding' });
			if (this.meta.enableChartsForFederatedInstances) this.instanceChart.requestReceived(i.host);
			this.fetchInstanceMetadataService.fetchInstanceMetadata(i);
		});

		try {
			const result = await this.apInboxService.performActivity(authUser.user, activity);
			if (result && !result.startsWith('ok')) {
				if (result.startsWith('skip:')) this.logger.info(`inbox activity ignored: id=${activity.id} reason=${result}`);
				else this.logger.warn(`inbox activity failed: id=${activity.id} reason=${result}`);
				return result;
			}
		} catch (e) {
			if (e instanceof StatusError && !e.isRetryable) throw new Bull.UnrecoverableError(`skip: activity object is unavailable - ${e.statusCode}`);
			if (e instanceof IdentifiableError && e.id in INBOX_IDENTIFIABLE_ERRORS) return INBOX_IDENTIFIABLE_ERRORS[e.id] ?? e.message;
			throw e;
		}
		return 'ok';
	}

	@bindThis
	public collapseUpdateInstanceJobs(oldJob: UpdateInstanceJob, newJob: UpdateInstanceJob) {
		return {
			latestRequestReceivedAt: oldJob.latestRequestReceivedAt < newJob.latestRequestReceivedAt ? newJob.latestRequestReceivedAt : oldJob.latestRequestReceivedAt,
			shouldUnsuspend: oldJob.shouldUnsuspend || newJob.shouldUnsuspend,
		};
	}

	@bindThis
	public async performUpdateInstance(id: string, job: UpdateInstanceJob) {
		await this.federatedInstanceService.update(id, {
			latestRequestReceivedAt: new Date(),
			isNotResponding: false,
			suspensionState: job.shouldUnsuspend ? () => `CASE WHEN "suspensionState" = 'autoSuspendedForNotResponding' THEN 'none' ELSE "suspensionState" END` : undefined,
		});
	}

	@bindThis
	public async dispose(): Promise<void> {
		await this.updateInstanceQueue.performAllNow();
	}

	@bindThis
	async onApplicationShutdown() {
		await this.dispose();
	}
}
