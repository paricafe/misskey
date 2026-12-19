/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Entity, Index, PrimaryColumn } from 'typeorm';
import type { Serialized } from '@/types.js';
import { bool, boolN, colId, en, fkMany, int, intN, jsonb, jsonbN, pkId, ts, tsN, vc, vcArr, vcN } from './util/columns.js';
import { MiUser } from './User.js';

export const systemWebhookEventTypes = [
	'abuseReport',
	'abuseReportResolved',
	'userCreated',
	'inactiveModeratorsWarning',
	'inactiveModeratorsInvitationOnlyChanged',
] as const;
export type SystemWebhookEventType = typeof systemWebhookEventTypes[number];

export const webhookEventTypes = ['mention', 'unfollow', 'follow', 'followed', 'note', 'reply', 'renote', 'reaction'] as const;
export type WebhookEventTypes = typeof webhookEventTypes[number];

@Entity('instance')
export class MiInstance {
	@pkId() public id: string;
	@ts({ idx: true, comment: 'The caught date of the Instance.' }) public firstRetrievedAt: Date;
	@vc(128, { idx: { unique: true }, comment: 'The host of the Instance.' }) public host: string;
	@int(0, { comment: 'The count of the users of the Instance.' }) public usersCount: number;
	@int(0, { comment: 'The count of the notes of the Instance.' }) public notesCount: number;
	@int(0) public followingCount: number;
	@int(0) public followersCount: number;
	@tsN() public latestRequestReceivedAt: Date | null;
	@bool(false) public isNotResponding: boolean;
	@tsN() public notRespondingSince: Date | null;
	@en(['none', 'manuallySuspended', 'goneSuspended', 'autoSuspendedForNotResponding'], { idx: true, default: 'none' })
	public suspensionState: 'none' | 'manuallySuspended' | 'goneSuspended' | 'autoSuspendedForNotResponding';
	@vcN(64, { comment: 'The software of the Instance.' }) public softwareName: string | null;
	@vcN(64) public softwareVersion: string | null;
	@boolN() public openRegistrations: boolean | null;
	@vcN(256) public name: string | null;
	@vcN(4096) public description: string | null;
	@vcN(128) public maintainerName: string | null;
	@vcN(256) public maintainerEmail: string | null;
	@vcN(256) public iconUrl: string | null;
	@vcN(256) public faviconUrl: string | null;
	@vcN(64) public themeColor: string | null;
	@tsN() public infoUpdatedAt: Date | null;
	@vc(16384, { default: '' }) public moderationNote: string;
}

@Entity('relay')
export class MiRelay {
	@pkId() public id: string;
	@vc(512, { idx: { unique: true }, nullable: false }) public inbox: string;
	@en(['requesting', 'accepted', 'rejected']) public status: 'requesting' | 'accepted' | 'rejected';
}

@Entity('system_account')
@Index(['type'], { unique: true })
export class MiSystemAccount {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@vc(256) public type: string;
}

@Entity('system_webhook')
export class MiSystemWebhook {
	@pkId() public id: string;
	@Index('IDX_system_webhook_isActive', { synchronize: false })
	@bool(true) public isActive: boolean;
	@ts({ default: () => 'CURRENT_TIMESTAMP' }) public updatedAt: Date;
	@tsN() public latestSentAt: Date | null;
	@intN() public latestStatus: number | null;
	@vc(255) public name: string;
	@Index('IDX_system_webhook_on', { synchronize: false })
	@vcArr(128) public on: SystemWebhookEventType[];
	@vc(1024) public url: string;
	@vc(1024) public secret: string;

	static deserialize(obj: Serialized<MiSystemWebhook>): MiSystemWebhook {
		return { ...obj, updatedAt: new Date(obj.updatedAt), latestSentAt: obj.latestSentAt ? new Date(obj.latestSentAt) : null };
	}
}

@Entity('webhook')
export class MiWebhook {
	@pkId() public id: string;
	@colId({ idx: true, comment: 'The owner ID.' }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@vc(128, { comment: 'The name of the Antenna.' }) public name: string;
	@vcArr(128, { idx: true }) public on: (typeof webhookEventTypes)[number][];
	@vc(1024) public url: string;
	@vc(1024) public secret: string;
	@bool(true, { idx: true }) public active: boolean;
	@tsN() public latestSentAt: Date | null;
	@intN() public latestStatus: number | null;
}

@Entity('mastodon_compat_entry')
@Index('IDX_mastodon_compat_entry_expires_at', ['expiresAt', 'namespace', 'owner', 'key'], { where: '"expiresAt" IS NOT NULL' })
export class MiMastodonCompatEntry {
	@PrimaryColumn('varchar', { length: 96, primaryKeyConstraintName: 'PK_mastodon_compat_entry' }) public namespace: string;
	@PrimaryColumn('text', { primaryKeyConstraintName: 'PK_mastodon_compat_entry' }) public owner: string;
	@PrimaryColumn('text', { primaryKeyConstraintName: 'PK_mastodon_compat_entry' }) public key: string;
	@jsonb() public value: unknown;
	@Column('bigint', { nullable: true }) public expiresAt: string | null;
}

@Entity('registry_item')
export class MiRegistryItem {
	@pkId() public id: string;
	@ts({ comment: 'The updated date of the RegistryItem.' }) public updatedAt: Date;
	@colId({ idx: true, comment: 'The owner ID.' }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@vc(1024, { comment: 'The key of the RegistryItem.' }) public key: string;
	@jsonbN({ default: {}, comment: 'The value of the RegistryItem.' }) public value: any | null;
	@vcArr(1024, { idx: true }) public scope: string[];
	@vcN(512, { idx: true }) public domain: string | null;
}

@Entity('client_telemetry_histogram_hourly')
@Index('IDX_client_telemetry_histogram_hourly_metric_bucketHour', ['metric', 'bucketHour'])
export class MiClientTelemetryHistogramHourly {
	@PrimaryColumn('timestamp with time zone', { primaryKeyConstraintName: 'PK_client_telemetry_histogram_hourly' }) public bucketHour: Date;
	@PrimaryColumn('varchar', { length: 16, primaryKeyConstraintName: 'PK_client_telemetry_histogram_hourly' }) public client: string;
	@PrimaryColumn('varchar', { length: 32, primaryKeyConstraintName: 'PK_client_telemetry_histogram_hourly' }) public version: string;
	@PrimaryColumn('varchar', { length: 40, primaryKeyConstraintName: 'PK_client_telemetry_histogram_hourly' }) public metric: string;
	@PrimaryColumn('varchar', { length: 48, primaryKeyConstraintName: 'PK_client_telemetry_histogram_hourly' }) public scope: string;
	@PrimaryColumn('varchar', { length: 20, primaryKeyConstraintName: 'PK_client_telemetry_histogram_hourly' }) public platform: string;
	@PrimaryColumn('varchar', { length: 12, primaryKeyConstraintName: 'PK_client_telemetry_histogram_hourly' }) public netClass: string;
	@Column('integer', { default: 0 }) public sampleCount: number;
	@Column('bigint', { default: 0 }) public valueSum: string;
	@Column('integer', { default: 0 }) public valueMax: number;
	@Column('integer', { array: true, default: '{}' }) public bins: number[];
}

@Entity('client_telemetry_counter_hourly')
@Index('IDX_client_telemetry_counter_hourly_metric_bucketHour', ['metric', 'bucketHour'])
export class MiClientTelemetryCounterHourly {
	@PrimaryColumn('timestamp with time zone', { primaryKeyConstraintName: 'PK_client_telemetry_counter_hourly' }) public bucketHour: Date;
	@PrimaryColumn('varchar', { length: 16, primaryKeyConstraintName: 'PK_client_telemetry_counter_hourly' }) public client: string;
	@PrimaryColumn('varchar', { length: 32, primaryKeyConstraintName: 'PK_client_telemetry_counter_hourly' }) public version: string;
	@PrimaryColumn('varchar', { length: 40, primaryKeyConstraintName: 'PK_client_telemetry_counter_hourly' }) public metric: string;
	@PrimaryColumn('varchar', { length: 48, primaryKeyConstraintName: 'PK_client_telemetry_counter_hourly' }) public scope: string;
	@PrimaryColumn('varchar', { length: 20, primaryKeyConstraintName: 'PK_client_telemetry_counter_hourly' }) public platform: string;
	@PrimaryColumn('varchar', { length: 12, primaryKeyConstraintName: 'PK_client_telemetry_counter_hourly' }) public netClass: string;
	@Column('bigint', { default: 0 }) public totalCount: string;
}

@Entity('retention_aggregation')
export class MiRetentionAggregation {
	@pkId() public id: string;
	@ts({ idx: true, comment: 'The created date of the Note.' }) public createdAt: Date;
	@ts({ comment: 'The updated date of the GalleryPost.' }) public updatedAt: Date;
	@vc(512, { idx: { unique: true }, nullable: false }) public dateKey: string;
	@colId({ array: true }) public userIds: MiUser['id'][];
	@int() public usersCount: number;
	@jsonb({}) public data: Record<string, number>;
}
