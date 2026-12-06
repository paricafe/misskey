/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import Chart from './core.js';

export const federationSchema = {
	'deliveredInstances': { uniqueIncrement: true, range: 'small' },
	'inboxInstances': { uniqueIncrement: true, range: 'small' },
	'stalled': { uniqueIncrement: true, range: 'small' },
	'sub': { accumulate: true, range: 'small' },
	'pub': { accumulate: true, range: 'small' },
	'pubsub': { accumulate: true, range: 'small' },
	'subActive': { accumulate: true, range: 'small' },
	'pubActive': { accumulate: true, range: 'small' },
} as const;

export const notesSchema = {
	'local.total': { accumulate: true },
	'local.inc': {},
	'local.dec': {},
	'local.diffs.normal': {},
	'local.diffs.reply': {},
	'local.diffs.renote': {},
	'local.diffs.withFile': {},
	'remote.total': { accumulate: true },
	'remote.inc': {},
	'remote.dec': {},
	'remote.diffs.normal': {},
	'remote.diffs.reply': {},
	'remote.diffs.renote': {},
	'remote.diffs.withFile': {},
} as const;

export const usersSchema = {
	'local.total': { accumulate: true },
	'local.inc': { range: 'small' },
	'local.dec': { range: 'small' },
	'remote.total': { accumulate: true },
	'remote.inc': { range: 'small' },
	'remote.dec': { range: 'small' },
} as const;

export const activeUsersSchema = {
	'readWrite': { intersection: ['read', 'write'] },
	'read': { uniqueIncrement: true },
	'write': { uniqueIncrement: true },
	'registeredWithinWeek': { uniqueIncrement: true },
	'registeredWithinMonth': { uniqueIncrement: true },
	'registeredWithinYear': { uniqueIncrement: true },
	'registeredOutsideWeek': { uniqueIncrement: true },
	'registeredOutsideMonth': { uniqueIncrement: true },
	'registeredOutsideYear': { uniqueIncrement: true },
} as const;

export const instanceSchema = {
	'requests.failed': { range: 'small' },
	'requests.succeeded': { range: 'small' },
	'requests.received': { range: 'small' },
	'notes.total': { accumulate: true },
	'notes.inc': {},
	'notes.dec': {},
	'notes.diffs.normal': {},
	'notes.diffs.reply': {},
	'notes.diffs.renote': {},
	'notes.diffs.withFile': {},
	'users.total': { accumulate: true },
	'users.inc': { range: 'small' },
	'users.dec': { range: 'small' },
	'following.total': { accumulate: true },
	'following.inc': { range: 'small' },
	'following.dec': { range: 'small' },
	'followers.total': { accumulate: true },
	'followers.inc': { range: 'small' },
	'followers.dec': { range: 'small' },
	'drive.totalFiles': { accumulate: true },
	'drive.incFiles': {},
	'drive.decFiles': {},
	'drive.incUsage': {},
	'drive.decUsage': {},
} as const;

export const perUserNotesSchema = {
	'total': { accumulate: true },
	'inc': { range: 'small' },
	'dec': { range: 'small' },
	'diffs.normal': { range: 'small' },
	'diffs.reply': { range: 'small' },
	'diffs.renote': { range: 'small' },
	'diffs.withFile': { range: 'small' },
} as const;

export const perUserPvSchema = {
	'upv.user': { uniqueIncrement: true, range: 'small' },
	'pv.user': { range: 'small' },
	'upv.visitor': { uniqueIncrement: true, range: 'small' },
	'pv.visitor': { range: 'small' },
} as const;

export const driveSchema = {
	'local.incCount': {},
	'local.incSize': {},
	'local.decCount': {},
	'local.decSize': {},
	'remote.incCount': {},
	'remote.incSize': {},
	'remote.decCount': {},
	'remote.decSize': {},
} as const;

export const perUserReactionsSchema = {
	'local.count': { range: 'small' },
	'remote.count': { range: 'small' },
} as const;

export const perUserFollowingSchema = {
	'local.followings.total': { accumulate: true },
	'local.followings.inc': { range: 'small' },
	'local.followings.dec': { range: 'small' },
	'local.followers.total': { accumulate: true },
	'local.followers.inc': { range: 'small' },
	'local.followers.dec': { range: 'small' },
	'remote.followings.total': { accumulate: true },
	'remote.followings.inc': { range: 'small' },
	'remote.followings.dec': { range: 'small' },
	'remote.followers.total': { accumulate: true },
	'remote.followers.inc': { range: 'small' },
	'remote.followers.dec': { range: 'small' },
} as const;

export const perUserDriveSchema = {
	'totalCount': { accumulate: true },
	'totalSize': { accumulate: true },
	'incCount': { range: 'small' },
	'incSize': {},
	'decCount': { range: 'small' },
	'decSize': {},
} as const;

export const apRequestSchema = {
	'deliverFailed': {},
	'deliverSucceeded': {},
	'inboxReceived': {},
} as const;

export const testSchema = {
	'foo.total': { accumulate: true },
	'foo.inc': {},
	'foo.dec': {},
} as const;

export const testGroupedSchema = {
	'foo.total': { accumulate: true },
	'foo.inc': {},
	'foo.dec': {},
} as const;

export const testUniqueSchema = {
	'foo': { uniqueIncrement: true },
} as const;

export const testIntersectionSchema = {
	'a': { uniqueIncrement: true },
	'b': { uniqueIncrement: true },
	'aAndB': { intersection: ['a', 'b'] },
} as const;

const federationEntity = Chart.schemaToEntity('federation', federationSchema);
const notesEntity = Chart.schemaToEntity('notes', notesSchema);
const usersEntity = Chart.schemaToEntity('users', usersSchema);
const activeUsersEntity = Chart.schemaToEntity('activeUsers', activeUsersSchema);
const instanceEntity = Chart.schemaToEntity('instance', instanceSchema, true);
const perUserNotesEntity = Chart.schemaToEntity('perUserNotes', perUserNotesSchema, true);
const perUserPvEntity = Chart.schemaToEntity('perUserPv', perUserPvSchema, true);
const driveEntity = Chart.schemaToEntity('drive', driveSchema);
const perUserReactionsEntity = Chart.schemaToEntity('perUserReaction', perUserReactionsSchema, true);
const perUserFollowingEntity = Chart.schemaToEntity('perUserFollowing', perUserFollowingSchema, true);
const perUserDriveEntity = Chart.schemaToEntity('perUserDrive', perUserDriveSchema, true);
const apRequestEntity = Chart.schemaToEntity('apRequest', apRequestSchema);

export const testChartEntity = Chart.schemaToEntity('test', testSchema);
export const testGroupedChartEntity = Chart.schemaToEntity('testGrouped', testGroupedSchema, true);
export const testUniqueChartEntity = Chart.schemaToEntity('testUnique', testUniqueSchema);
export const testIntersectionChartEntity = Chart.schemaToEntity('testIntersection', testIntersectionSchema);

export const entities = [
	federationEntity.hour, federationEntity.day,
	notesEntity.hour, notesEntity.day,
	usersEntity.hour, usersEntity.day,
	activeUsersEntity.hour, activeUsersEntity.day,
	instanceEntity.hour, instanceEntity.day,
	perUserNotesEntity.hour, perUserNotesEntity.day,
	perUserPvEntity.hour, perUserPvEntity.day,
	driveEntity.hour, driveEntity.day,
	perUserReactionsEntity.hour, perUserReactionsEntity.day,
	perUserFollowingEntity.hour, perUserFollowingEntity.day,
	perUserDriveEntity.hour, perUserDriveEntity.day,
	apRequestEntity.hour, apRequestEntity.day,
	...(process.env.NODE_ENV === 'test' ? [
		testChartEntity.hour, testChartEntity.day,
		testGroupedChartEntity.hour, testGroupedChartEntity.day,
		testUniqueChartEntity.hour, testUniqueChartEntity.day,
		testIntersectionChartEntity.hour, testIntersectionChartEntity.day,
	] : []),
];
