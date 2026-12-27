/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { describe, beforeAll, test, vi } from 'vitest';
import { WebSocket } from 'ws';
import { api, captureNoteUpdatedEvents, connectStream, createAppToken, initTestDb, port, post, signup, waitFire } from '../utils.js';
import type * as misskey from 'misskey-js';
import { MiFollowing } from '@/models/social-models.js';

describe('Streaming', () => {
	let Followings: any;

	const follow = async (follower: any, followee: any) => {
		await Followings.save({
			id: 'a',
			followerId: follower.id,
			followeeId: followee.id,
			followerHost: follower.host,
			followerInbox: null,
			followerSharedInbox: null,
			followeeHost: followee.host,
			followeeInbox: null,
			followeeSharedInbox: null,
		});
	};

	describe('Streaming', () => {
		let ayano: misskey.entities.SignupResponse;
		let kyoko: misskey.entities.SignupResponse;
		let chitose: misskey.entities.SignupResponse;
		let kanako: misskey.entities.SignupResponse;
		let erin: misskey.entities.SignupResponse;

		let akari: misskey.entities.SignupResponse;
		let chinatsu: misskey.entities.SignupResponse;
		let takumi: misskey.entities.SignupResponse;

		let kyokoNote: misskey.entities.Note;
		let kanakoNote: misskey.entities.Note;
		let takumiNote: misskey.entities.Note;
		let list: any;

		beforeAll(async () => {
			const connection = await initTestDb(true);
			Followings = connection.getRepository(MiFollowing);

			ayano = await signup({ username: 'ayano' });
			kyoko = await signup({ username: 'kyoko' });
			chitose = await signup({ username: 'chitose' });
			kanako = await signup({ username: 'kanako' });
			erin = await signup({ username: 'erin' });

			akari = await signup({ username: 'akari', host: 'example.com' });
			chinatsu = await signup({ username: 'chinatsu', host: 'example.com' });
			takumi = await signup({ username: 'takumi', host: 'example.com' });

			kyokoNote = await post(kyoko, { text: 'foo' });
			kanakoNote = await post(kanako, { text: 'hoge' });
			takumiNote = await post(takumi, { text: 'piyo' });

			await api('following/create', { userId: kyoko.id, withReplies: false }, ayano);

			await follow(ayano, akari);

			await api('following/create', { userId: chitose.id }, kyoko);

			await api('following/create', { userId: ayano.id, withReplies: true }, erin);
			await api('following/create', { userId: erin.id, withReplies: false }, ayano);

			await api('mute/create', { userId: kanako.id }, chitose);

			list = await api('users/lists/create', {
				name: 'my list',
			}, chitose).then(x => x.body);

			await api('users/lists/push', {
				listId: list.id,
				userId: ayano.id,
			}, chitose);

			await api('users/lists/push', {
				listId: list.id,
				userId: kyoko.id,
			}, chitose);

			await api('users/lists/push', {
				listId: list.id,
				userId: takumi.id,
			}, chitose);
		}, 1000 * 60 * 2);

		describe('Events', () => {
			test('note count and child events are published in both directions', async () => {
				const target = await post(kyoko, { text: 'stream target' });

				const replyAdded = await captureNoteUpdatedEvents(kyoko, target.id, () => post(ayano, {
					text: 'stream reply',
					replyId: target.id,
				}));
				assert.ok(replyAdded.events.some(event => event.type === 'repliesCountChanged' && event.body.delta === 1));
				assert.ok(replyAdded.events.some(event => event.type === 'childrenChanged' && event.body.action === 'added' && event.body.childId === replyAdded.result.id));

				const replyRemoved = await captureNoteUpdatedEvents(kyoko, target.id, () => api('notes/delete', {
					noteId: replyAdded.result.id,
				}, ayano));
				assert.ok(replyRemoved.events.some(event => event.type === 'repliesCountChanged' && event.body.delta === -1));
				assert.ok(replyRemoved.events.some(event => event.type === 'childrenChanged' && event.body.action === 'removed' && event.body.childId === replyAdded.result.id));

				const renoteAdded = await captureNoteUpdatedEvents(kyoko, target.id, () => post(ayano, { renoteId: target.id }));
				assert.ok(renoteAdded.events.some(event => event.type === 'renoteCountChanged' && event.body.delta === 1));
				assert.strictEqual(renoteAdded.events.some(event => event.type === 'childrenChanged'), false);

				const renoteRemoved = await captureNoteUpdatedEvents(kyoko, target.id, () => api('notes/delete', {
					noteId: renoteAdded.result.id,
				}, ayano));
				assert.ok(renoteRemoved.events.some(event => event.type === 'renoteCountChanged' && event.body.delta === -1));
				assert.strictEqual(renoteRemoved.events.some(event => event.type === 'childrenChanged'), false);

				const quoteAdded = await captureNoteUpdatedEvents(kyoko, target.id, () => post(ayano, {
					text: 'stream quote',
					renoteId: target.id,
				}));
				assert.ok(quoteAdded.events.some(event => event.type === 'renoteCountChanged' && event.body.delta === 1));
				assert.ok(quoteAdded.events.some(event => event.type === 'childrenChanged' && event.body.action === 'added' && event.body.childId === quoteAdded.result.id));

				const quoteRemoved = await captureNoteUpdatedEvents(kyoko, target.id, () => api('notes/delete', {
					noteId: quoteAdded.result.id,
				}, ayano));
				assert.ok(quoteRemoved.events.some(event => event.type === 'renoteCountChanged' && event.body.delta === -1));
				assert.ok(quoteRemoved.events.some(event => event.type === 'childrenChanged' && event.body.action === 'removed' && event.body.childId === quoteAdded.result.id));

				const combinedAdded = await captureNoteUpdatedEvents(kyoko, target.id, () => post(ayano, {
					text: 'stream reply quote',
					replyId: target.id,
					renoteId: target.id,
				}));
				assert.ok(combinedAdded.events.some(event => event.type === 'repliesCountChanged' && event.body.delta === 1));
				assert.ok(combinedAdded.events.some(event => event.type === 'renoteCountChanged' && event.body.delta === 1));
				assert.strictEqual(combinedAdded.events.filter(event => event.type === 'childrenChanged' && event.body.action === 'added').length, 1);

				const combinedRemoved = await captureNoteUpdatedEvents(kyoko, target.id, () => api('notes/delete', {
					noteId: combinedAdded.result.id,
				}, ayano));
				assert.ok(combinedRemoved.events.some(event => event.type === 'repliesCountChanged' && event.body.delta === -1));
				assert.ok(combinedRemoved.events.some(event => event.type === 'renoteCountChanged' && event.body.delta === -1));
				assert.strictEqual(combinedRemoved.events.filter(event => event.type === 'childrenChanged' && event.body.action === 'removed').length, 1);

				const selfRenoteAdded = await captureNoteUpdatedEvents(kyoko, target.id, () => post(kyoko, { renoteId: target.id }));
				assert.strictEqual(selfRenoteAdded.events.some(event => event.type === 'renoteCountChanged'), false);
				const selfRenoteRemoved = await captureNoteUpdatedEvents(kyoko, target.id, () => api('notes/delete', {
					noteId: selfRenoteAdded.result.id,
				}, kyoko));
				assert.strictEqual(selfRenoteRemoved.events.some(event => event.type === 'renoteCountChanged'), false);

				const bot = await signup({ username: 'streambot' });
				const botUpdate = await api('i/update', { isBot: true }, bot);
				assert.strictEqual(botUpdate.status, 200);
				assert.strictEqual(botUpdate.body.isBot, true);
				const botRenoteAdded = await captureNoteUpdatedEvents(kyoko, target.id, () => post(bot, { renoteId: target.id }));
				assert.strictEqual(botRenoteAdded.events.some(event => event.type === 'renoteCountChanged'), false);
				const botRenoteRemoved = await captureNoteUpdatedEvents(kyoko, target.id, () => api('notes/delete', {
					noteId: botRenoteAdded.result.id,
				}, bot));
				assert.strictEqual(botRenoteRemoved.events.some(event => event.type === 'renoteCountChanged'), false);
			});

			test('mention event', async () => {
				const fired = await waitFire(
					kyoko, 'main',
					() => post(ayano, { text: 'foo @kyoko bar' }),
					msg => msg.type === 'mention' && msg.body.userId === ayano.id,
				);

				assert.strictEqual(fired, true);
			});

			test('renote event', async () => {
				const fired = await waitFire(
					kyoko, 'main',
					() => post(ayano, { renoteId: kyokoNote.id }),
					msg => msg.type === 'renote' && msg.body.renoteId === kyokoNote.id,
				);

				assert.strictEqual(fired, true);
			});
		});

		describe('Home Timeline', () => {
			test('自分の投稿が流れる', async () => {
				const fired = await waitFire(
					ayano, 'homeTimeline',
					() => api('notes/create', { text: 'foo' }, ayano),
					msg => msg.type === 'note' && msg.body.text === 'foo',
				);

				assert.strictEqual(fired, true);
			});

			test('自分の visibility: followers な投稿が流れる', async () => {
				const fired = await waitFire(
					ayano, 'homeTimeline',
					() => api('notes/create', { text: 'foo', visibility: 'followers' }, ayano),
					msg => msg.type === 'note' && msg.body.text === 'foo',
				);

				assert.strictEqual(fired, true);
			});

			test('フォローしているユーザーの投稿が流れる', async () => {
				const fired = await waitFire(
					ayano, 'homeTimeline',
					() => api('notes/create', { text: 'foo' }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
				);

				assert.strictEqual(fired, true);
			});

			test('フォローしているユーザーの visibility: followers な投稿が流れる', async () => {
				const fired = await waitFire(
					ayano, 'homeTimeline',
					() => api('notes/create', { text: 'foo', visibility: 'followers' }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
				);

				assert.strictEqual(fired, true);
			});

			test('フォローしているユーザーの visibility: followers な投稿への返信が流れる', async () => {
				const note = await post(kyoko, { text: 'foo', visibility: 'followers' });

				const fired = await waitFire(
					ayano, 'homeTimeline',
					() => api('notes/create', { text: 'bar', visibility: 'followers', replyId: note.id }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id && msg.body.replyId === note.id,
				);

				assert.strictEqual(fired, true);
			});

			test('フォローしているユーザーのフォローしていないユーザーの visibility: followers な投稿への返信が流れない', async () => {
				const chitoseNote = await post(chitose, { text: 'followers-only post', visibility: 'followers' });

				const fired = await waitFire(
					ayano, 'homeTimeline',
					() => api('notes/create', { text: 'reply to chitose\'s followers-only post', replyId: chitoseNote.id }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
				);

				assert.strictEqual(fired, false);
			});

			test('フォローしているユーザーのフォローしていないユーザーの visibility: followers な投稿への返信のリノートが流れない', async () => {
				const chitoseNote = await post(chitose, { text: 'followers-only post', visibility: 'followers' });
				const kyokoReply = await post(kyoko, { text: 'reply to followers-only post', replyId: chitoseNote.id });

				const fired = await waitFire(
					ayano, 'homeTimeline',
					() => api('notes/create', { renoteId: kyokoReply.id }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
				);

				assert.strictEqual(fired, false);
			});

			test('フォローしていないユーザーの投稿は流れない', async () => {
				const fired = await waitFire(
					kyoko, 'homeTimeline',
					() => api('notes/create', { text: 'foo' }, ayano),
					msg => msg.type === 'note' && msg.body.userId === ayano.id,
				);

				assert.strictEqual(fired, false);
			});

			test('フォローしているユーザーのダイレクト投稿は流れない', async () => {
				const fired = await waitFire(
					ayano, 'homeTimeline',
					() => api('notes/create', { text: 'foo', visibility: 'specified', visibleUserIds: [ayano.id] }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
				);

				assert.strictEqual(fired, false);
			});

			test('フォローしているユーザーでも自分が指定されていないダイレクト投稿は流れない', async () => {
				const fired = await waitFire(
					ayano, 'homeTimeline',
					() => api('notes/create', { text: 'foo', visibility: 'specified', visibleUserIds: [chitose.id] }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
				);

				assert.strictEqual(fired, false);
			});

			test('visibility: specified な投稿に対するリプライで visibleUserIds が拡張されたとき、その拡張されたユーザーの HTL にはそのリプライが流れない', async () => {
				const chitoseToKyoko = await post(chitose, { text: 'direct note from chitose to kyoko', visibility: 'specified', visibleUserIds: [kyoko.id] });

				const fired = await waitFire(
					ayano, 'homeTimeline',
					() => api('notes/create', { text: 'direct reply from kyoko to chitose and ayano', replyId: chitoseToKyoko.id, visibility: 'specified', visibleUserIds: [chitose.id, ayano.id] }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
				);

				assert.strictEqual(fired, false);
			});

			test('visibility: specified な投稿に対するリプライで visibleUserIds が収縮されたとき、その収縮されたユーザーの HTL にはそのリプライが流れない', async () => {
				const chitoseToKyokoAndAyano = await post(chitose, { text: 'direct note from chitose to kyoko and ayano', visibility: 'specified', visibleUserIds: [kyoko.id, ayano.id] });

				const fired = await waitFire(
					ayano, 'homeTimeline',
					() => api('notes/create', { text: 'direct reply from kyoko to chitose', replyId: chitoseToKyokoAndAyano.id, visibility: 'specified', visibleUserIds: [chitose.id] }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
				);

				assert.strictEqual(fired, false);
			});

			test('withRenotes: false のときリノートが流れない', async () => {
				const fired = await waitFire(
					ayano, 'homeTimeline',
					() => api('notes/create', { renoteId: kyokoNote.id }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
					{ withRenotes: false },
				);

				assert.strictEqual(fired, false);
			});

			test('withRenotes: false のとき引用リノートが流れる', async () => {
				const fired = await waitFire(
					ayano, 'homeTimeline',
					() => api('notes/create', { text: 'quote', renoteId: kyokoNote.id }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
					{ withRenotes: false },
				);

				assert.strictEqual(fired, true);
			});

			test('withRenotes: false のとき投票のみのリノートが流れる', async () => {
				const fired = await waitFire(
					ayano, 'homeTimeline',
					() => api('notes/create', { poll: { choices: ['kinoko', 'takenoko'] }, renoteId: kyokoNote.id }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
					{ withRenotes: false },
				);

				assert.strictEqual(fired, true);
			});

			test('withReplies: true のとき自分のfollowers投稿に対するリプライが流れる', async () => {
				const erinNote = await post(erin, { text: 'hi', visibility: 'followers' });
				const fired = await waitFire(
					erin, 'homeTimeline',
					() => api('notes/create', { text: 'hello', replyId: erinNote.id }, ayano),
					msg => msg.type === 'note' && msg.body.userId === ayano.id,
				);

				assert.strictEqual(fired, true);
			});

			test('withReplies: false でも自分の投稿に対するリプライが流れる', async () => {
				const ayanoNote = await post(ayano, { text: 'hi', visibility: 'followers' });
				const fired = await waitFire(
					ayano, 'homeTimeline',
					() => api('notes/create', { text: 'hello', replyId: ayanoNote.id }, erin),
					msg => msg.type === 'note' && msg.body.userId === erin.id,
				);

				assert.strictEqual(fired, true);
			});
		});

		describe('Local Timeline', () => {
			test('自分の投稿が流れる', async () => {
				const fired = await waitFire(
					ayano, 'localTimeline',
					() => api('notes/create', { text: 'foo' }, ayano),
					msg => msg.type === 'note' && msg.body.text === 'foo',
				);

				assert.strictEqual(fired, true);
			});

			test('フォローしていないローカルユーザーの投稿が流れる', async () => {
				const fired = await waitFire(
					ayano, 'localTimeline',
					() => api('notes/create', { text: 'foo' }, chitose),
					msg => msg.type === 'note' && msg.body.userId === chitose.id,
				);

				assert.strictEqual(fired, true);
			});

			test('ホーム指定の投稿は流れない', async () => {
				const fired = await waitFire(
					ayano, 'localTimeline',
					() => api('notes/create', { text: 'foo', visibility: 'home' }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
				);

				assert.strictEqual(fired, false);
			});

			test('フォローしているローカルユーザーのダイレクト投稿は流れない', async () => {
				const fired = await waitFire(
					ayano, 'localTimeline',
					() => api('notes/create', { text: 'foo', visibility: 'specified', visibleUserIds: [ayano.id] }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
				);

				assert.strictEqual(fired, false);
			});

			test('フォローしていないローカルユーザーのフォロワー宛て投稿は流れない', async () => {
				const fired = await waitFire(
					ayano, 'localTimeline',
					() => api('notes/create', { text: 'foo', visibility: 'followers' }, chitose),
					msg => msg.type === 'note' && msg.body.userId === chitose.id,
				);

				assert.strictEqual(fired, false);
			});

			test('withReplies: false のとき他人への返信が流れない', async () => {
				const fired = await waitFire(
					ayano, 'localTimeline',
					() => api('notes/create', { text: 'foo', replyId: kanakoNote.id }, chitose).then(res => {
						assert.strictEqual(res.status, 200);
						return res;
					}),
					msg => msg.type === 'note' && msg.body.userId === chitose.id && msg.body.replyId === kanakoNote.id,
					{ withReplies: false },
				);

				assert.strictEqual(fired, false);
			});

			test('withReplies: false のときフォローしているユーザーの他人への返信が流れない', async () => {
				const fired = await waitFire(
					erin, 'localTimeline',
					() => api('notes/create', { text: 'foo', replyId: kanakoNote.id }, ayano).then(res => {
						assert.strictEqual(res.status, 200);
						return res;
					}),
					msg => msg.type === 'note' && msg.body.userId === ayano.id && msg.body.replyId === kanakoNote.id,
					{ withReplies: false },
				);

				assert.strictEqual(fired, false);
			});

			test('ログインしていないとき他人への返信が流れない', async () => {
				const received: string[] = [];
				const ws = await connectStream(null, 'localTimeline', msg => {
					if (msg.type === 'note') received.push(msg.body.id);
				}, { withReplies: false });

				try {
					const note = await post(chitose, { text: 'foo' });
					const reply = await post(chitose, { text: 'bar', replyId: kanakoNote.id });

					await new Promise(r => setTimeout(r, 1000));

					assert.strictEqual(received.includes(note.id), true);
					assert.strictEqual(received.includes(reply.id), false);
				} finally {
					ws.close();
				}
			});

			test('withReplies: true のとき他人への返信が流れる', async () => {
				const fired = await waitFire(
					ayano, 'localTimeline',
					() => api('notes/create', { text: 'foo', replyId: kanakoNote.id }, chitose),
					msg => msg.type === 'note' && msg.body.userId === chitose.id && msg.body.replyId === kanakoNote.id,
					{ withReplies: true },
				);

				assert.strictEqual(fired, true);
			});

			test('withReplies: false でも自分への返信が流れる', async () => {
				const ayanoNote = await post(ayano, { text: 'hi' });
				const fired = await waitFire(
					ayano, 'localTimeline',
					() => api('notes/create', { text: 'foo', replyId: ayanoNote.id }, chitose),
					msg => msg.type === 'note' && msg.body.userId === chitose.id && msg.body.replyId === ayanoNote.id,
					{ withReplies: false },
				);

				assert.strictEqual(fired, true);
			});
		});

		describe('Hybrid Timeline', () => {
			test('自分の投稿が流れる', async () => {
				const fired = await waitFire(
					ayano, 'hybridTimeline',
					() => api('notes/create', { text: 'foo' }, ayano),
					msg => msg.type === 'note' && msg.body.text === 'foo',
				);

				assert.strictEqual(fired, true);
			});

			test('自分の visibility: followers な投稿が流れる', async () => {
				const fired = await waitFire(
					ayano, 'hybridTimeline',
					() => api('notes/create', { text: 'foo', visibility: 'followers' }, ayano),
					msg => msg.type === 'note' && msg.body.text === 'foo',
				);

				assert.strictEqual(fired, true);
			});

			test('フォローしていないローカルユーザーの投稿が流れる', async () => {
				const fired = await waitFire(
					ayano, 'hybridTimeline',
					() => api('notes/create', { text: 'foo' }, chitose),
					msg => msg.type === 'note' && msg.body.userId === chitose.id,
				);

				assert.strictEqual(fired, true);
			});

			test('フォローしているユーザーのダイレクト投稿は流れない', async () => {
				const fired = await waitFire(
					ayano, 'hybridTimeline',
					() => api('notes/create', { text: 'foo', visibility: 'specified', visibleUserIds: [ayano.id] }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
				);

				assert.strictEqual(fired, false);
			});

			test('フォローしているユーザーのホーム投稿が流れる', async () => {
				const fired = await waitFire(
					ayano, 'hybridTimeline',
					() => api('notes/create', { text: 'foo', visibility: 'home' }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
				);

				assert.strictEqual(fired, true);
			});

			test('フォローしているユーザーの visibility: followers な投稿が流れる', async () => {
				const fired = await waitFire(
					ayano, 'hybridTimeline',
					() => api('notes/create', { text: 'foo', visibility: 'followers' }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
				);

				assert.strictEqual(fired, true);
			});

			test('フォローしていないローカルユーザーのホーム投稿は流れない', async () => {
				const fired = await waitFire(
					ayano, 'hybridTimeline',
					() => api('notes/create', { text: 'foo', visibility: 'home' }, chitose),
					msg => msg.type === 'note' && msg.body.userId === chitose.id,
				);

				assert.strictEqual(fired, false);
			});

			test('フォローしていないローカルユーザーのフォロワー宛て投稿は流れない', async () => {
				const fired = await waitFire(
					ayano, 'hybridTimeline',
					() => api('notes/create', { text: 'foo', visibility: 'followers' }, chitose),
					msg => msg.type === 'note' && msg.body.userId === chitose.id,
				);

				assert.strictEqual(fired, false);
			});

			test('withReplies: true のとき自分のfollowers投稿に対するリプライが流れる', async () => {
				const erinNote = await post(erin, { text: 'hi', visibility: 'followers' });
				const fired = await waitFire(
					erin, 'hybridTimeline',
					() => api('notes/create', { text: 'hello', replyId: erinNote.id }, ayano),
					msg => msg.type === 'note' && msg.body.userId === ayano.id,
				);

				assert.strictEqual(fired, true);
			});

			test('withReplies: false でも自分の投稿に対するリプライが流れる', async () => {
				const ayanoNote = await post(ayano, { text: 'hi', visibility: 'followers' });
				const fired = await waitFire(
					ayano, 'hybridTimeline',
					() => api('notes/create', { text: 'hello', replyId: ayanoNote.id }, erin),
					msg => msg.type === 'note' && msg.body.userId === erin.id,
				);

				assert.strictEqual(fired, true);
			});

			test('withReplies: true のフォローしていない人のfollowersノートに対するリプライが流れない', async () => {
				const kyokoFollowersNote = await post(kyoko, { text: 'hi', visibility: 'followers' });
				const fired = await waitFire(
					erin, 'hybridTimeline',
					() => api('notes/create', { text: 'hello', replyId: kyokoFollowersNote.id }, ayano),
					msg => msg.type === 'note' && msg.body.userId === ayano.id,
				);

				assert.strictEqual(fired, false);
			});
		});

		describe('Global Timeline', () => {
			test('フォローしていないローカルユーザーの投稿が流れる', async () => {
				const fired = await waitFire(
					ayano, 'globalTimeline',
					() => api('notes/create', { text: 'foo' }, chitose),
					msg => msg.type === 'note' && msg.body.userId === chitose.id,
				);

				assert.strictEqual(fired, true);
			});

			test('ホーム投稿は流れない', async () => {
				const fired = await waitFire(
					ayano, 'globalTimeline',
					() => api('notes/create', { text: 'foo', visibility: 'home' }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
				);

				assert.strictEqual(fired, false);
			});

			test('withReplies = falseでフォローしてる人によるリプライが流れてくる', async () => {
				const fired = await waitFire(
					ayano, 'globalTimeline',
					() => api('notes/create', { text: 'foo', replyId: kanakoNote.id }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
				);

				assert.strictEqual(fired, true);
			});
		});

		describe('UserList Timeline', () => {
			test('リストに入れているユーザーの投稿が流れる', async () => {
				const fired = await waitFire(
					chitose, 'userList',
					() => api('notes/create', { text: 'foo' }, ayano),
					msg => msg.type === 'note' && msg.body.userId === ayano.id,
					{ listId: list.id },
				);

				assert.strictEqual(fired, true);
			});

			test('リストに入れていないユーザーの投稿は流れない', async () => {
				const fired = await waitFire(
					chitose, 'userList',
					() => api('notes/create', { text: 'foo' }, chinatsu),
					msg => msg.type === 'note' && msg.body.userId === chinatsu.id,
					{ listId: list.id },
				);

				assert.strictEqual(fired, false);
			});

			test('リストに入れているユーザーのダイレクト投稿は流れない', async () => {
				const fired = await waitFire(
					chitose, 'userList',
					() => api('notes/create', { text: 'foo', visibility: 'specified', visibleUserIds: [chitose.id] }, ayano),
					msg => msg.type === 'note' && msg.body.userId === ayano.id,
					{ listId: list.id },
				);

				assert.strictEqual(fired, false);
			});

			test('リストに入れているがフォローはしてないユーザーのフォロワー宛て投稿は流れない', async () => {
				const fired = await waitFire(
					chitose, 'userList',
					() => api('notes/create', { text: 'foo', visibility: 'followers' }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
					{ listId: list.id },
				);

				assert.strictEqual(fired, false);
			});

			test('チャンネル投稿は流れない', async () => {
				const fired = await waitFire(
					chitose, 'userList',
					() => api('notes/create', { text: 'foo', channelId: 'dummy' }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
					{ listId: list.id },
				);

				assert.strictEqual(fired, false);
			});

			test('ミュートしているユーザへのリプライがリストTLに流れない', async () => {
				const fired = await waitFire(
					chitose, 'userList',
					() => api('notes/create', { text: 'foo', replyId: kanakoNote.id }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
					{ listId: list.id },
				);

				assert.strictEqual(fired, false);
			});

			test('ミュートしているユーザの投稿をリノートしたときリストTLに流れない', async () => {
				const fired = await waitFire(
					chitose, 'userList',
					() => api('notes/create', { renoteId: kanakoNote.id }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
					{ listId: list.id },
				);

				assert.strictEqual(fired, false);
			});

			test('ミュートしているサーバのノートがリストTLに流れない', async () => {
				await api('i/update', {
					mutedInstances: ['example.com'],
				}, chitose);

				const fired = await waitFire(
					chitose, 'userList',
					() => api('notes/create', { text: 'foo' }, takumi),
					msg => msg.type === 'note' && msg.body.userId === takumi.id,
					{ listId: list.id },
				);

				assert.strictEqual(fired, false);
			});

			test('ミュートしているサーバのノートに対するリプライがリストTLに流れない', async () => {
				await api('i/update', {
					mutedInstances: ['example.com'],
				}, chitose);

				const fired = await waitFire(
					chitose, 'userList',
					() => api('notes/create', { text: 'foo', replyId: takumiNote.id }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
					{ listId: list.id },
				);

				assert.strictEqual(fired, false);
			});

			test('ミュートしているサーバのノートに対するリノートがリストTLに流れない', async () => {
				await api('i/update', {
					mutedInstances: ['example.com'],
				}, chitose);

				const fired = await waitFire(
					chitose, 'userList',
					() => api('notes/create', { renoteId: takumiNote.id }, kyoko),
					msg => msg.type === 'note' && msg.body.userId === kyoko.id,
					{ listId: list.id },
				);

				assert.strictEqual(fired, false);
			});
		});

		describe('Antenna', () => {
			test('引用されたアンケートの投票済み状態を閲覧者ごとに返す', async () => {
				const poll = await post(kyoko, { poll: { choices: ['A', 'B'] } });
				const vote = await api('notes/polls/vote', { noteId: poll.id, choice: 1 }, ayano);
				assert.strictEqual(vote.status, 204);

				const sockets: WebSocket[] = [];
				const deliveries: Promise<misskey.entities.Note>[] = [];
				const timeouts: ReturnType<typeof setTimeout>[] = [];
				try {
					for (const viewer of [ayano, erin]) {
						const antenna = await api('antennas/create', {
							name: 'poll viewer state',
							src: 'all',
							keywords: [['pollcheck']],
							excludeKeywords: [],
							users: [],
							caseSensitive: false,
							withReplies: false,
							withFile: false,
						}, viewer);
						assert.strictEqual(antenna.status, 200);
						const delivered = Promise.withResolvers<misskey.entities.Note>();
						const socket = await connectStream(viewer, 'antenna', message => {
							if (message.type === 'note' && message.body.renoteId === poll.id) {
								delivered.resolve(message.body);
							}
						}, { antennaId: antenna.body.id });
						sockets.push(socket);
						deliveries.push(delivered.promise);
					}

					const quote = await post(chitose, { text: 'pollcheck', renoteId: poll.id });
					const httpVoter = await api('notes/show', { noteId: quote.id }, ayano);
					const httpOther = await api('notes/show', { noteId: quote.id }, erin);
					assert.strictEqual(httpVoter.status, 200);
					assert.strictEqual(httpOther.status, 200);
					assert.deepStrictEqual(httpVoter.body.renote?.poll?.choices.map(choice => choice.isVoted), [false, true]);
					assert.deepStrictEqual(httpOther.body.renote?.poll?.choices.map(choice => choice.isVoted), [false, false]);

					const [streamVoter, streamOther] = await Promise.all(deliveries.map(delivery => Promise.race([
						delivery,
						new Promise<never>((resolve, reject) => {
							timeouts.push(setTimeout(() => reject(new Error('Antenna quote was not delivered')), 5000));
						}),
					])));
					assert.strictEqual(streamVoter.id, quote.id);
					assert.strictEqual(streamOther.id, quote.id);
					assert.deepStrictEqual(streamOther.renote?.poll?.choices.map(choice => choice.isVoted), [false, false]);
					assert.deepStrictEqual(streamVoter.renote?.poll?.choices.map(choice => choice.isVoted), [false, true]);
				} finally {
					for (const timeout of timeouts) clearTimeout(timeout);
					for (const socket of sockets) socket.close();
				}
			});
		});

		test('Authentication', async () => {
			const application = await createAppToken(ayano, []);
			const application2 = await createAppToken(ayano, ['read:account']);
			const socket = new WebSocket(`ws://127.0.0.1:${port}/streaming?i=${application}`);
			const established = await new Promise<boolean>((resolve, reject) => {
				socket.on('error', () => resolve(false));
				socket.on('unexpected-response', () => resolve(false));
				setTimeout(() => resolve(true), 3000);
			});

			socket.close();
			assert.strictEqual(established, false);

			const fired = await waitFire(
				{ token: application2 }, 'hybridTimeline',
				() => api('notes/create', { text: 'Hello, world!' }, ayano),
				msg => msg.type === 'note' && msg.body.userId === ayano.id,
			);

			assert.strictEqual(fired, true);
		});

		test('leaving a room stops its existing subscription while other members receive new messages', async () => {
			const owner = await signup({ username: 'streamroomowner' });
			const member = await signup({ username: 'streamroommember' });
			const room = await api('chat/rooms/create', { name: 'private stream room' }, owner);
			assert.strictEqual(room.status, 200);
			const roomId = room.body.id;
			assert.strictEqual((await api('chat/rooms/invitations/create', { roomId, userId: member.id }, owner)).status, 200);
			assert.strictEqual((await api('chat/rooms/join', { roomId }, member)).status, 204);
			const received: Record<string, any>[] = [];
			const ownerReceived: Record<string, any>[] = [];
			const socket = await connectStream(member, 'chatRoom', message => received.push(message), { roomId });
			const ownerSocket = await connectStream(owner, 'chatRoom', message => ownerReceived.push(message), { roomId });
			try {
				const first = await api('chat/messages/create-to-room', { toRoomId: roomId, text: 'before leaving' }, owner);
				assert.strictEqual(first.status, 200);
				await vi.waitFor(() => assert.ok(received.some(message => message.body.id === first.body.id)), { timeout: 3000 });
				assert.strictEqual((await api('chat/rooms/leave', { roomId }, member)).status, 204);
				received.length = 0;
				const next = await api('chat/messages/create-to-room', { toRoomId: roomId, text: 'after leaving' }, owner);
				assert.strictEqual(next.status, 200);
				await vi.waitFor(() => assert.ok(ownerReceived.some(message => message.body.id === next.body.id)), { timeout: 3000 });
				await new Promise<void>(resolve => { socket.once('pong', () => resolve()); socket.ping(); });
				assert.deepStrictEqual(received, []);
				assert.strictEqual((await api('chat/messages/room-timeline', { roomId }, member)).status, 400);
			} finally {
				socket.close();
				ownerSocket.close();
			}
		});

		describe('凍結・削除・トークン失効による切断', () => {
			const waitForClose = (ws: WebSocket, timeout = 3000) => new Promise<number | null>(resolve => {
				const timer = setTimeout(() => resolve(null), timeout);
				ws.once('close', (code: number) => {
					clearTimeout(timer);
					resolve(code);
				});
			});

			test('凍結されると既存の接続が切断される', async () => {
				const user = await signup();
				const ws = await connectStream(user, 'homeTimeline', () => {});

				const closed = waitForClose(ws);
				await api('admin/suspend-user', { userId: user.id }, ayano);

				assert.strictEqual(await closed, 1008);
			});

			test('アカウントを削除すると既存の接続が切断される', async () => {
				const user = await signup();
				const ws = await connectStream(user, 'homeTimeline', () => {});

				const closed = waitForClose(ws);
				await api('i/delete-account', { password: 'test' }, user);

				assert.strictEqual(await closed, 1008);
			});

			test('トークンを再発行すると旧トークンによる接続のみ切断される', async () => {
				const user = await signup();
				const application = await createAppToken(user, ['read:account']);
				const nativeWs = await connectStream(user, 'homeTimeline', () => {});
				const appWs = await connectStream({ token: application }, 'homeTimeline', () => {});

				const nativeClosed = waitForClose(nativeWs);
				const appClosed = waitForClose(appWs, 1000);
				await api('i/regenerate-token', { password: 'test' }, user);

				assert.strictEqual(await nativeClosed, 1008);
				assert.strictEqual(await appClosed, null);
				appWs.close();
			});

			test('アクセストークンを失効させるとそのトークンによる接続のみ切断される', async () => {
				const user = await signup();
				const application = await createAppToken(user, ['read:account']);
				const application2 = await createAppToken(user, ['read:account']);
				const nativeWs = await connectStream(user, 'homeTimeline', () => {});
				const appWs = await connectStream({ token: application }, 'homeTimeline', () => {});
				const appWs2 = await connectStream({ token: application2 }, 'homeTimeline', () => {});

				const appClosed = waitForClose(appWs);
				const nativeClosed = waitForClose(nativeWs, 1000);
				const appClosed2 = waitForClose(appWs2, 1000);
				await api('i/revoke-token', { token: application }, user);

				assert.strictEqual(await appClosed, 1008);
				assert.strictEqual(await nativeClosed, null);
				assert.strictEqual(await appClosed2, null);
				nativeWs.close();
				appWs2.close();
			});
		});

		describe('Hashtag Timeline', () => {
			test('指定したハッシュタグの投稿が流れる', async () => {
				const fired = await waitFire(
					chitose, 'hashtag',
					() => api('notes/create', { text: '#foo' }, chitose),
					msg => msg.type === 'note' && msg.body.text === '#foo',
					{ q: [['foo']] },
				);

				assert.strictEqual(fired, true);
			});

			test('指定したハッシュタグの投稿が流れる (AND)', async () => {
				const received: string[] = [];
				const ws = await connectStream(chitose, 'hashtag', (msg) => {
					if (msg.type === 'note') received.push(msg.body.text);
				}, { q: [['foo', 'bar']] });

				await Promise.all([
					await api('notes/create', { text: '#foo' }, chitose),
					await api('notes/create', { text: '#bar' }, chitose),
					await api('notes/create', { text: '#foo #bar' }, chitose),
				]);

				await new Promise(r => setTimeout(r, 1000));
				ws.close();

				assert.strictEqual(received.includes('#foo'), false);
				assert.strictEqual(received.includes('#bar'), false);
				assert.strictEqual(received.includes('#foo #bar'), true);
			});

			test('指定したハッシュタグの投稿が流れる (OR)', async () => {
				const received: string[] = [];
				const ws = await connectStream(chitose, 'hashtag', (msg) => {
					if (msg.type === 'note') received.push(msg.body.text);
				}, { q: [['foo'], ['bar']] });

				await Promise.all([
					await api('notes/create', { text: '#foo' }, chitose),
					await api('notes/create', { text: '#bar' }, chitose),
					await api('notes/create', { text: '#foo #bar' }, chitose),
					await api('notes/create', { text: '#piyo' }, chitose),
				]);

				await new Promise(r => setTimeout(r, 1000));
				ws.close();

				assert.strictEqual(received.includes('#foo'), true);
				assert.strictEqual(received.includes('#bar'), true);
				assert.strictEqual(received.includes('#foo #bar'), true);
				assert.strictEqual(received.includes('#piyo'), false);
			});

			test('指定したハッシュタグの投稿が流れる (AND + OR)', async () => {
				const received: string[] = [];
				const ws = await connectStream(chitose, 'hashtag', (msg) => {
					if (msg.type === 'note') received.push(msg.body.text);
				}, { q: [['foo', 'bar'], ['piyo']] });

				await Promise.all([
					api('notes/create', { text: '#foo' }, chitose),
					api('notes/create', { text: '#bar' }, chitose),
					api('notes/create', { text: '#foo #bar' }, chitose),
					api('notes/create', { text: '#piyo' }, chitose),
					api('notes/create', { text: '#waaa' }, chitose),
				]);

				await new Promise(r => setTimeout(r, 1000));
				ws.close();

				assert.strictEqual(received.includes('#foo'), false);
				assert.strictEqual(received.includes('#bar'), false);
				assert.strictEqual(received.includes('#foo #bar'), true);
				assert.strictEqual(received.includes('#piyo'), true);
				assert.strictEqual(received.includes('#waaa'), false);
			});
		});
	});
});
