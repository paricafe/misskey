/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EntityConverter, isFavouriteReaction } from '../src/entities.js';
import type { Json } from '../src/types.js';

const entities = new EntityConverter('https://social.example');
const user = { id: 'user-nonnumeric', username: 'alice', name: 'Alice', host: null };
const baseNote = { id: '18446744073709551617', userId: user.id, user, visibility: 'public', text: 'Hello', createdAt: '2026-09-11T00:00:00Z' };

function assertNoUndefined(value: unknown): void {
	assert.notEqual(value, undefined);
	if (value != null && typeof value === 'object') {
		for (const child of Object.values(value)) assertNoUndefined(child);
	}
}

test('produces complete account and credential-account JSON from a public user DTO', () => {
	const account = entities.account(user, true);
	assert.equal(account.id, user.id);
	assert.equal(account.username, 'alice');
	assert.equal(account.acct, 'alice');
	assert.equal(account.avatar, 'https://social.example/avatar/@alice');
	assert.equal(account.header, 'https://social.example/static-assets/user-unknown.png');
	assert.equal(account.followers_count, 0);
	assert.equal(account.note, '');
	assert.deepEqual(account.fields, []);
	assert.deepEqual(account.source.fields, []);
	assert.equal(account.source.note, '');
	assert.deepEqual(account.role, { id: '-99', name: '', color: '', permissions: '0', highlighted: false });
	assert.equal(entities.account({ ...user, isAdmin: true }, true).role.name, 'Admin');
	assert.equal(entities.account({ ...user, isModerator: true }, true).role.name, 'Moderator');
	const preferences = entities.account({ ...user, alwaysMarkNsfw: true, lang: 'ja' }, true).source;
	assert.equal(preferences.sensitive, true);
	assert.equal(preferences.language, 'ja');
	assertNoUndefined(account);
});

test('uses remote account identities and rejects executable image or profile URLs', () => {
	const account = entities.account({ ...user, host: 'REMOTE.example', url: 'javascript:alert(1)', avatarUrl: 'data:image/svg+xml,<svg/>', bannerUrl: 'file:///private/image', description: '<img src=x onerror=alert(1)>', fields: [{ name: '<name>', value: '[click](javascript:alert(1))' }] });
	assert.equal(account.acct, 'alice@remote.example');
	assert.equal(account.url, 'https://remote.example/@alice');
	assert.match(account.avatar, /^https:\/\/social\.example\//u);
	assert.ok(!account.note.includes('<img'));
	assert.ok(!account.fields[0].value.includes('href="javascript:'));
	assertNoUndefined(account);
});

test('IDs remain strings in every nested entity without numeric conversion', () => {
	const note = { ...baseNote, replyId: 'abc-reply', reply: { userId: '18446744073709551619' }, files: [{ id: 'media+opaque', type: 'image/png', url: 'https://cdn.example/file' }], poll: { multiple: false, choices: [{ text: 'One', votes: 1, isVoted: true }] } };
	const status = entities.status(note)!;
	assert.equal(status.id, '18446744073709551617');
	assert.equal(status.account.id, 'user-nonnumeric');
	assert.equal(status.in_reply_to_id, 'abc-reply');
	assert.equal(status.in_reply_to_account_id, '18446744073709551619');
	assert.equal(status.media_attachments[0].id, 'media+opaque');
	assert.equal(status.poll.id, status.id);
	assert.equal(JSON.parse(JSON.stringify(status)).id, status.id);
	assertNoUndefined(status);
	assert.throws(() => entities.account({ ...user, id: 123 }), /non-empty string/u);
});

test('supplies required status defaults instead of undefined fields', () => {
	const status = entities.status(baseNote)!;
	for (const key of ['replies_count', 'reblogs_count', 'favourites_count']) assert.equal(status[key], 0);
	for (const key of ['media_attachments', 'mentions', 'tags', 'emojis', 'filtered']) assert.deepEqual(status[key], []);
	for (const key of ['reblog', 'quote', 'application', 'poll', 'card', 'edited_at', 'language']) assert.equal(status[key], null);
	assert.equal(status.created_at, '2026-09-11T00:00:00.000Z');
	assert.equal(status.url, 'https://social.example/notes/18446744073709551617');
	assert.equal(status.content, '<p>Hello</p>');
	assertNoUndefined(status);
});

test('resolves mentions from native user IDs without dropping or mispairing implicit recipients', () => {
	const bob = { id: 'user-bob', username: 'bob', host: 'remote.example', url: 'https://remote.example/@bob' };
	const carol = { id: 'user-carol', username: 'carol', host: null };
	const reply = { ...baseNote, text: 'Hi @ghost', mentions: [bob.id, carol.id], replyId: 'parent', reply: { id: 'parent', userId: carol.id, user: carol } };
	const status = entities.status(reply, { mentionUsers: new Map<string, Json>([[bob.id, bob], [carol.id, carol]]) })!;
	assert.deepEqual(status.mentions, [
		{ id: 'user-bob', username: 'bob', acct: 'bob@remote.example', url: 'https://remote.example/@bob' },
		{ id: 'user-carol', username: 'carol', acct: 'carol', url: 'https://social.example/@carol' },
	]);
	const equalCountMispair = entities.status({ ...baseNote, text: 'Hi @ghost', mentions: [carol.id], replyId: 'parent', reply: { id: 'parent', userId: carol.id, user: carol } })!;
	assert.deepEqual(equalCountMispair.mentions, [
		{ id: 'user-carol', username: 'carol', acct: 'carol', url: 'https://social.example/@carol' },
	]);
});

test('maps only Unicode hearts to favourites, never another native emoji', () => {
	const status = entities.status({ ...baseNote, myReaction: '👍', reactions: { '❤': 2, '❤️': 3, '👍': 20, ':heart:': 10 } })!;
	assert.equal(status.favourited, false);
	assert.equal(status.favourites_count, 5);
	for (const reaction of ['❤', '❤️']) assert.equal(entities.status({ ...baseNote, myReaction: reaction })?.favourited, true);
	for (const reaction of ['❤️‍🔥', ':heart:', null, undefined, 1]) assert.equal(isFavouriteReaction(reaction), false);
});

test('renders supported MFM through an explicit safe HTML vocabulary', () => {
	const html = entities.render('**bold** *italic* ~~strike~~ `a < b`\n[link](https://safe.example/a?x=1&y=2) @bob #topic :custom:');
	assert.match(html, /<strong>bold<\/strong>/u);
	assert.match(html, /<em>italic<\/em>/u);
	assert.match(html, /<del>strike<\/del>/u);
	assert.match(html, /<code>a &lt; b<\/code>/u);
	assert.ok(html.includes('href="https://safe.example/a?x=1&amp;y=2"'));
	assert.ok(html.includes('href="https://social.example/@bob"'));
	assert.ok(html.includes('href="https://social.example/tags/topic"'));
	assert.ok(html.includes(':custom:'));
});

test('does not create active HTML from unsafe links, raw tags, or MFM function arguments', () => {
	const html = entities.render('<script>alert(1)</script> [x](javascript:alert(1)) [y](data:text/html,evil) $[xss.onclick=alert(1) safe]');
	assert.ok(!html.includes('<script'));
	assert.ok(!html.includes('href="javascript:'));
	assert.ok(!html.includes('href="data:'));
	assert.ok(!html.includes(' onclick='));
	assert.ok(html.includes('&lt;script&gt;'));
});

test('keeps block code as escaped text and renders quotes with safe descendants', () => {
	const html = entities.render('```html\n<img onerror="evil()">\n```\n\n> **quoted**');
	assert.ok(html.includes('<pre><code>'));
	assert.ok(html.includes('&lt;img onerror=&quot;evil()&quot;&gt;'));
	assert.ok(html.includes('<blockquote>'));
	assert.ok(!html.includes('<img'));
});

test('does not leak hidden roots, boosts, quotes, or direct statuses to anonymous viewers', () => {
	const hidden = { ...baseNote, id: 'secret', isHidden: true, text: 'private content', cw: 'private CW', files: [{ id: 'secret-file', url: 'https://cdn.example/private' }] };
	assert.equal(entities.status(hidden), null);
	assert.equal(entities.status({ ...baseNote, text: null, renote: hidden }), null);
	const quote = entities.status({ ...baseNote, text: 'Public comment', renote: hidden });
	assert.equal(quote?.quote, null);
	assert.ok(!JSON.stringify(quote).includes('private content'));
	assert.ok(!JSON.stringify(quote).includes('secret-file'));
	assert.equal(entities.status({ ...baseNote, visibility: 'followers' }, { viewerId: null }), null);
	assert.equal(entities.status({ ...baseNote, visibility: 'followers' }, { viewerId: '' }), null);
	assert.equal(entities.status({ ...baseNote, visibility: 'specified', visibleUserIds: ['bob'] }, { viewerId: 'charlie' }), null);
	assert.notEqual(entities.status({ ...baseNote, visibility: 'specified', visibleUserIds: ['bob'] }, { viewerId: user.id }), null);
});

test('recursively converts visible reblogs and quotes, terminating malformed cycles', () => {
	const original = { ...baseNote, id: 'original', text: 'Original' };
	const boost = entities.status({ ...baseNote, text: null, renote: original });
	assert.equal(boost?.reblog.id, 'original');
	assert.equal(boost?.reblog.content, '<p>Original</p>');
	const quote = entities.status({ ...baseNote, text: 'Comment', renote: original });
	assert.equal(quote?.quote.quoted_status.id, 'original');
	const cycle: Json = { ...baseNote, text: 'Cycle' };
	cycle.renote = cycle;
	assert.equal(entities.status(cycle)?.quote, null);
	assertNoUndefined(boost);
	assertNoUndefined(quote);
});

test('does not conflate poll votes and voters when multiple selections are possible', () => {
	const note = { ...baseNote, poll: { multiple: true, expiresAt: '2000-01-01T00:00:00Z', choices: [{ text: 'A', votes: 2, isVoted: true }, { text: 'B', votes: 2, isVoted: true }] } };
	const poll = entities.poll(note)!;
	assert.equal(poll.votes_count, 4);
	assert.equal(poll.voters_count, null);
	assert.equal(poll.expired, true);
	assert.deepEqual(poll.own_votes, [0, 1]);
	assert.equal(entities.status(note, { votersCount: new Map([[note.id, 3]]) })?.poll.voters_count, 3);
	assertNoUndefined(poll);
});

test('keeps follow and follow-request notifications that have no status', () => {
	for (const [nativeType, mastodonType] of [['follow', 'follow'], ['followRequestAccepted', 'follow'], ['receiveFollowRequest', 'follow_request']]) {
		const notification = entities.notification({ id: 'notification-opaque', type: nativeType, user, createdAt: '2026-09-11T00:00:00Z' });
		assert.equal(notification?.type, mastodonType);
		assert.equal(notification?.account.id, user.id);
		assert.equal(notification?.status, undefined);
		assertNoUndefined(notification);
	}
});

test('filters non-favourite emoji notifications and notifications whose required status is hidden', () => {
	assert.equal(entities.notification({ id: 'notification', type: 'reaction', reaction: '👍', user, note: baseNote }), null);
	assert.equal(entities.notification({ id: 'notification', type: 'mention', user, note: { ...baseNote, isHidden: true } }), null);
	assert.equal(entities.notification({ id: 'notification', type: 'reaction', reaction: '❤', user, note: baseNote })?.type, 'favourite');
	assert.equal(entities.notification({ id: 'notification', type: 'app', user }), null);
	const pollEnded = entities.notification({ id: 'poll-notif', type: 'pollEnded', note: baseNote, createdAt: '2026-09-11T00:00:00Z' });
	assert.equal(pollEnded?.type, 'poll');
	assert.equal(pollEnded?.account.id, user.id);
	assert.equal(pollEnded?.status.id, baseNote.id);
	assert.equal(entities.notification({ id: 'poll-hidden', type: 'pollEnded', note: { ...baseNote, isHidden: true } }), null);
});

test('handles minimal attachments without dereferencing missing native properties', () => {
	const file = entities.attachment({ id: 'file-id', type: 'image/png', url: 'https://cdn.example/image.png' });
	assert.equal(file.url, file.preview_url);
	assert.equal(file.type, 'image');
	assert.equal(file.description, null);
	assert.equal(file.blurhash, null);
	assert.equal(file.meta.original.width, null);
	assertNoUndefined(file);
	assert.equal(entities.attachment({ id: 'unsafe-file', url: 'javascript:alert(1)' }).url, null);
});

test('maps native relationship state without claiming unsupported settings', () => {
	const relationship = entities.relationship({ ...user, isFollowing: true, isMuted: true, notify: 'normal', isRenoteMuted: true });
	assert.equal(relationship.following, true);
	assert.equal(relationship.muting_notifications, true);
	assert.equal(relationship.notifying, true);
	assert.equal(relationship.showing_reblogs, false);
	assertNoUndefined(relationship);
});

test('provides both instance entity versions with complete collection fields', () => {
	const meta = { name: 'Pari', version: 'test', description: 'A server', serverRules: ['Be kind'], disableRegistration: true };
	const first = entities.instance(meta, { originalUsersCount: 12, originalNotesCount: 50, instances: 7, activeUsersCount: 5 }, 1);
	assert.equal(first.uri, 'social.example');
	assert.equal(first.stats.user_count, 12);
	assert.equal(first.stats.domain_count, 7);
	assert.equal(first.registrations, false);
	assert.equal(first.urls.streaming_api, 'wss://social.example');
	assert.equal(first.configuration.urls.streaming, 'wss://social.example');
	assert.equal(first.configuration.accounts.max_featured_tags, 0);
	const second = entities.instance(meta, { instances: 7, activeUsersCount: 5 }, 2);
	assert.equal(second.domain, 'social.example');
	assert.equal(second.usage.users.active_month, 5);
	assert.equal(second.configuration.urls.streaming, 'wss://social.example');
	assert.equal(second.configuration.accounts.max_featured_tags, 0);
	assert.equal(second.registrations.enabled, false);
	assert.equal(typeof second.thumbnail.url, 'string');
	assert.deepEqual(second.languages, []);
	assert.equal(second.rules[0].id, '1');
	assertNoUndefined(first);
	assertNoUndefined(second);
});

test('formats the instance version for standard clients and NeoDB', () => {
	const meta = { version: '2026.11.0-pari.0' };
	assert.equal(entities.instance(meta).version, '4.3.0 (compatible; Misskey 2026.11.0-pari.0)');
	assert.equal(entities.instance(meta, {}, 2, 'neodb').version, '4.3.0+misskey.2026.11.0-pari.0');
	for (const version of [undefined, '', '(compatible;', 'Sharkey', 'Firefish', 'Pixelfed', 'Friendica', 'Mitra', 'neodb/1']) {
		assert.equal(entities.instance({ version }, {}, 2, 'neodb').version, '4.3.0+misskey.unknown');
	}
});

test('maps verifiedLinks to field verified_at and pendingReceivedFollowRequestsCount to source', () => {
	const account = entities.account({
		...user,
		createdAt: '2026-01-01T00:00:00Z',
		updatedAt: '2026-06-15T12:00:00Z',
		fields: [
			{ name: 'Site', value: 'https://verified.example' },
			{ name: 'Other', value: 'https://unverified.example' },
		],
		verifiedLinks: ['https://verified.example'],
		pendingReceivedFollowRequestsCount: 7,
	}, true);
	assert.equal(account.fields[0].verified_at, '2026-06-15T12:00:00.000Z');
	assert.equal(account.fields[1].verified_at, null);
	assert.equal(account.source.follow_requests_count, 7);
});

test('backfills embedded UserLite accounts from options.users and unwraps renote notifications to the target note', () => {
	const liteUser = { id: 'bob', username: 'bob', name: 'Bob', host: null };
	const detailedUser = { ...liteUser, createdAt: '2024-02-03T04:05:06.000Z', isLocked: true, followersCount: 42, followingCount: 11, notesCount: 99, description: 'Bio' };
	const original = { id: 'orig-note', userId: 'alice', user, visibility: 'public', text: 'Original target', createdAt: '2026-09-10T00:00:00Z' };
	const renoteWrapper = { id: 'renote-note', userId: 'bob', user: liteUser, visibility: 'public', text: null, renoteId: original.id, renote: original, createdAt: '2026-09-11T00:00:00Z' };
	const users = new Map<string, Json>([['bob', detailedUser], [user.id, { ...user, createdAt: '2023-01-01T00:00:00Z', followersCount: 5 }]]);

	const status = entities.status({ ...baseNote, userId: 'bob', user: liteUser }, { users })!;
	assert.equal(status.account.created_at, '2024-02-03T04:05:06.000Z');
	assert.equal(status.account.locked, true);
	assert.equal(status.account.followers_count, 42);
	assert.equal(status.account.following_count, 11);
	assert.equal(status.account.statuses_count, 99);

	const reblogNotif = entities.notification({ id: 'rn-1', type: 'renote', user: liteUser, note: renoteWrapper, createdAt: '2026-09-11T00:00:00Z' }, { users })!;
	assert.equal(reblogNotif.type, 'reblog');
	assert.equal(reblogNotif.account.id, 'bob');
	assert.equal(reblogNotif.account.created_at, '2024-02-03T04:05:06.000Z');
	assert.equal(reblogNotif.status.id, 'orig-note');
	assert.equal(reblogNotif.status.content, '<p>Original target</p>');
	assert.equal(reblogNotif.status.account.followers_count, 5);

	assert.equal(entities.notification({
		id: 'rn-hidden',
		type: 'renote',
		user: liteUser,
		note: { ...renoteWrapper, renote: { ...original, isHidden: true } },
		createdAt: '2026-09-11T00:00:00Z',
	}), null);
});

test('populates local custom emojis on statuses, accounts, and polls without affecting remote notes', () => {
	const localEmojis = new Map<string, Json>([
		['blob_cat', { shortcode: 'blob_cat', url: 'https://social.example/emoji/blob_cat.png', static_url: 'https://social.example/emoji/blob_cat.png', visible_in_picker: true, category: 'Cats' }],
		['sparkle', { shortcode: 'sparkle', url: 'https://social.example/emoji/sparkle.png', static_url: 'https://social.example/emoji/sparkle.png', visible_in_picker: true }],
	]);
	const localAuthor = {
		...user,
		host: null,
		name: 'Alice :blob_cat:',
		description: 'Hi :sparkle:',
		fields: [{ name: 'Mood :blob_cat:', value: 'Happy :sparkle:' }],
		emojis: { blob_cat: 'https://social.example/emoji/blob_cat.png' },
	};
	const account = entities.account(localAuthor, false, { localEmojis });
	assert.deepEqual(account.emojis.map((item: Json) => item.shortcode).sort(), ['blob_cat', 'sparkle']);

	const localNote = {
		...baseNote,
		user: localAuthor,
		text: 'Check :blob_cat: out',
		cw: 'CW :sparkle:',
		emojis: { blob_cat: 'https://social.example/emoji/blob_cat.png' },
		poll: {
			multiple: false,
			expiresAt: '2030-01-01T00:00:00Z',
			choices: [{ text: 'Vote :sparkle:', votes: 1, isVoted: false }],
		},
	};
	const status = entities.status(localNote, { localEmojis })!;
	assert.deepEqual(status.emojis.map((item: Json) => item.shortcode).sort(), ['blob_cat', 'sparkle']);
	assert.deepEqual(status.poll.emojis.map((item: Json) => item.shortcode).sort(), ['blob_cat', 'sparkle']);

	const pollOnlyLocal = entities.poll({
		...baseNote,
		user: { ...user, host: null },
		poll: { multiple: false, expiresAt: '2030-01-01T00:00:00Z', choices: [{ text: 'Vote :sparkle:', votes: 1, isVoted: false }] },
	}, undefined, { localEmojis })!;
	assert.deepEqual(pollOnlyLocal.emojis.map((item: Json) => item.shortcode), ['sparkle']);

	const remoteNote = {
		...baseNote,
		userId: 'remote',
		user: { id: 'remote', username: 'bob', name: 'Bob :blob_cat:', host: 'remote.example' },
		text: 'Remote :sparkle:',
		emojis: { remote_wave: 'https://remote.example/emoji/wave.png' },
	};
	const remoteStatus = entities.status(remoteNote, { localEmojis })!;
	assert.deepEqual(remoteStatus.emojis.map((item: Json) => item.shortcode), ['remote_wave']);
	assert.deepEqual(remoteStatus.account.emojis, []);
});

test('maps swPublickey, translatorAvailable, media limits/MIME types, api_versions=2, and safe video/audio preview_url & meta.size', () => {
	const meta = {
		name: 'Pari',
		version: 'test',
		swPublickey: 'BTestVapidKey123',
		translatorAvailable: true,
		maxFileSize: 50 * 1024 * 1024,
	};
	const v2 = entities.instance(meta, {}, 2);
	assert.equal(v2.configuration.vapid.public_key, 'BTestVapidKey123');
	assert.deepEqual(v2.configuration.translation, { enabled: true });
	assert.deepEqual(v2.api_versions, { mastodon: 2 });
	assert.equal(v2.configuration.media_attachments.description_limit, 512);
	assert.equal(v2.configuration.media_attachments.image_matrix_limit, 33177600);
	assert.equal(v2.configuration.media_attachments.video_frame_rate_limit, 120);
	assert.equal(v2.configuration.media_attachments.video_matrix_limit, 8294400);
	for (const mime of ['image/avif', 'video/quicktime', 'audio/mp4', 'audio/aac', 'audio/wav', 'audio/flac']) {
		assert.ok(v2.configuration.media_attachments.supported_mime_types.includes(mime), mime);
	}
	const v2NoTrans = entities.instance({ ...meta, translatorAvailable: false }, {}, 2);
	assert.deepEqual(v2NoTrans.configuration.translation, { enabled: false });

	const videoNoThumb = entities.attachment({ id: 'v1', type: 'video/mp4', url: 'https://cdn.example/clip.mp4', properties: { duration: 12 } });
	assert.equal(videoNoThumb.type, 'video');
	assert.equal(videoNoThumb.preview_url, null);
	assert.equal('size' in videoNoThumb.meta.original, false);

	const audioNoThumb = entities.attachment({ id: 'a1', type: 'audio/mpeg', url: 'https://cdn.example/track.mp3', properties: {} });
	assert.equal(audioNoThumb.type, 'audio');
	assert.equal(audioNoThumb.preview_url, null);
	assert.equal('size' in audioNoThumb.meta.original, false);

	const videoWithThumbAndSize = entities.attachment({
		id: 'v2',
		type: 'video/mp4',
		url: 'https://cdn.example/clip.mp4',
		thumbnailUrl: 'https://cdn.example/thumb.jpg',
		properties: { width: 1920, height: 1080 },
	});
	assert.equal(videoWithThumbAndSize.preview_url, 'https://cdn.example/thumb.jpg');
	assert.equal(videoWithThumbAndSize.meta.original.size, '1920x1080');
});
