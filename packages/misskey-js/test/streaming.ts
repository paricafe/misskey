import { describe, test, expect } from 'vitest';
import WS from 'vitest-websocket-mock';
import Stream, { Connection as ChannelConnection } from '../src/streaming.js';

describe('Streaming', () => {
	test('reports a failed handshake without disconnecting a session that never opened', async () => {
		const server = new WS('wss://offline.test/streaming', { verifyClient: () => false });
		const stream = new Stream('https://offline.test', null, { minReconnectionDelay: 10 });
		let failures = 0;
		let disconnects = 0;
		stream.on('_initialConnectionFailed_', () => { failures++; });
		stream.on('_disconnected_', () => { disconnects++; });
		try {
			await new Promise<void>(resolve => stream.once('_initialConnectionFailed_', () => resolve()));
			expect(stream.state).toBe('initializing');
			expect(failures).toBe(1);
			expect(disconnects).toBe(0);
		} finally {
			stream.close();
			server.close();
		}
	});

	test('useChannel', async () => {
		const server = new WS('wss://misskey.test/streaming');
		const stream = new Stream('https://misskey.test', { token: 'TOKEN' });
		const mainChannelReceived: any[] = [];
		const main = stream.useChannel('main');
		main.on('meUpdated', payload => {
			mainChannelReceived.push(payload);
		});

		const ws = await server.connected;
		expect(new URLSearchParams(new URL(ws.url).search).get('i')).toEqual('TOKEN');

		const msg = JSON.parse(await server.nextMessage as string);
		const mainChannelId = msg.body.id;
		expect(msg.type).toEqual('connect');
		expect(msg.body.channel).toEqual('main');
		expect(mainChannelId != null).toEqual(true);

		server.send(JSON.stringify({
			type: 'channel',
			body: {
				id: mainChannelId,
				type: 'meUpdated',
				body: {
					id: 'foo'
				}
			}
		}));

		expect(mainChannelReceived[0]).toEqual({
			id: 'foo'
		});

		stream.close();
		server.close();
	});

	test('useChannel with parameters', async () => {
		const server = new WS('wss://misskey.test/streaming');
		const stream = new Stream('https://misskey.test', { token: 'TOKEN' });
		const chatChannelReceived: any[] = [];
		const chat = stream.useChannel('chat', { other: 'aaa' });
		chat.on('message', payload => {
			chatChannelReceived.push(payload);
		});

		const ws = await server.connected;
		expect(new URLSearchParams(new URL(ws.url).search).get('i')).toEqual('TOKEN');

		const msg = JSON.parse(await server.nextMessage as string);
		const chatChannelId = msg.body.id;
		expect(msg.type).toEqual('connect');
		expect(msg.body.channel).toEqual('chat');
		expect(msg.body.params).toEqual({ other: 'aaa' });
		expect(chatChannelId != null).toEqual(true);

		server.send(JSON.stringify({
			type: 'channel',
			body: {
				id: chatChannelId,
				type: 'message',
				body: {
					id: 'foo'
				}
			}
		}));

		expect(chatChannelReceived[0]).toEqual({
			id: 'foo'
		});

		stream.close();
		server.close();
	});

	test('ちゃんとチャンネルごとにidが異なる', async () => {
		const server = new WS('wss://misskey.test/streaming');
		const stream = new Stream('https://misskey.test', { token: 'TOKEN' });

		stream.useChannel('chat', { other: 'aaa' });
		stream.useChannel('chat', { other: 'bbb' });

		const ws = await server.connected;
		expect(new URLSearchParams(new URL(ws.url).search).get('i')).toEqual('TOKEN');

		const msg = JSON.parse(await server.nextMessage as string);
		const chatChannelId = msg.body.id;
		const msg2 = JSON.parse(await server.nextMessage as string);
		const chatChannelId2 = msg2.body.id;

		expect(chatChannelId != null).toEqual(true);
		expect(chatChannelId2 != null).toEqual(true);
		expect(chatChannelId).not.toEqual(chatChannelId2);

		stream.close();
		server.close();
	});

	test('Connection#send', async () => {
		const server = new WS('wss://misskey.test/streaming');
		const stream = new Stream('https://misskey.test', { token: 'TOKEN' });

		const chat = stream.useChannel('chat', { other: 'aaa' });
		chat.send('read', { id: 'aaa' });

		const ws = await server.connected;
		expect(new URLSearchParams(new URL(ws.url).search).get('i')).toEqual('TOKEN');

		const connectMsg = JSON.parse(await server.nextMessage as string);
		const channelId = connectMsg.body.id;
		const msg = JSON.parse(await server.nextMessage as string);

		expect(msg.type).toEqual('ch');
		expect(msg.body.id).toEqual(channelId);
		expect(msg.body.type).toEqual('read');
		expect(msg.body.body).toEqual({ id: 'aaa' });

		stream.close();
		server.close();
	});

	test('Connection#dispose', async () => {
		const server = new WS('wss://misskey.test/streaming');
		const stream = new Stream('https://misskey.test', { token: 'TOKEN' });
		const mainChannelReceived: any[] = [];
		const main = stream.useChannel('main');
		main.on('meUpdated', payload => {
			mainChannelReceived.push(payload);
		});

		const ws = await server.connected;
		expect(new URLSearchParams(new URL(ws.url).search).get('i')).toEqual('TOKEN');

		const msg = JSON.parse(await server.nextMessage as string);
		const mainChannelId = msg.body.id;
		expect(msg.type).toEqual('connect');
		expect(msg.body.channel).toEqual('main');
		expect(mainChannelId != null).toEqual(true);
		main.dispose();

		server.send(JSON.stringify({
			type: 'channel',
			body: {
				id: mainChannelId,
				type: 'meUpdated',
				body: {
					id: 'foo'
				}
			}
		}));

		expect(mainChannelReceived.length).toEqual(0);

		stream.close();
		server.close();
	});

	test('emits _pong_ and updates lastActivityAt on pong message without JSON parse error', async () => {
		const server = new WS('wss://misskey.test/streaming');
		const stream = new Stream('https://misskey.test', { token: 'TOKEN' });
		let pongCount = 0;
		stream.on('_pong_', () => {
			pongCount++;
		});

		await server.connected;
		const before = stream.lastActivityAt;
		expect(before).toBeGreaterThan(0);

		server.send('pong');
		expect(pongCount).toBe(1);
		expect(stream.lastActivityAt).toBeGreaterThanOrEqual(before);

		// Ignores malformed non-JSON messages safely
		server.send('not-json{{{');
		expect(pongCount).toBe(1);

		stream.close();
		server.close();
	});

	test('ping() and heartbeat() only send when socket is OPEN', async () => {
		const server = new WS('wss://misskey.test/streaming');
		const stream = new Stream('https://misskey.test', { token: 'TOKEN' });

		// Sent before handshake completes -> must not enqueue
		stream.ping();
		stream.heartbeat();

		await server.connected;
		const main = stream.useChannel('main');
		const connectMsg = JSON.parse(await server.nextMessage as string);
		expect(connectMsg.type).toBe('connect');

		stream.ping();
		expect(await server.nextMessage).toBe('ping');
		stream.heartbeat();
		expect(await server.nextMessage).toBe('h');

		main.dispose();
		stream.close();
		server.close();
	});

	test('reconnect() immediately replaces socket, emits _disconnected_, and resubscribes shared & non-shared channels once', async () => {
		const server = new WS('wss://misskey.test/streaming');
		const stream = new Stream('https://misskey.test', {
			token: 'TOKEN',
			minReconnectionDelay: 5_000,
		});

		const shared = stream.useChannel('homeTimeline');
		const nonShared = stream.useChannel('userList', { listId: 'list-1' });
		let disconnectedCount = 0;
		let connectedCount = 0;
		let resolveSecondConnect!: () => void;
		const secondConnected = new Promise<void>(resolve => {
			resolveSecondConnect = resolve;
		});
		stream.on('_disconnected_', () => { disconnectedCount++; });
		stream.on('_connected_', () => {
			connectedCount++;
			if (connectedCount === 2) resolveSecondConnect();
		});

		await server.connected;
		const firstMsg1 = JSON.parse(await server.nextMessage as string);
		const firstMsg2 = JSON.parse(await server.nextMessage as string);
		expect([firstMsg1.body.channel, firstMsg2.body.channel].sort()).toEqual(['homeTimeline', 'userList']);
		expect(connectedCount).toBe(1);

		stream.reconnect();
		expect(disconnectedCount).toBe(1);
		expect(stream.state).toBe('reconnecting');

		await secondConnected;
		expect(connectedCount).toBe(2);
		expect(stream.state).toBe('connected');

		const resyncMsg1 = JSON.parse(await server.nextMessage as string);
		const resyncMsg2 = JSON.parse(await server.nextMessage as string);
		expect([resyncMsg1.body.channel, resyncMsg2.body.channel].sort()).toEqual(['homeTimeline', 'userList']);

		shared.dispose();
		nonShared.dispose();
		stream.close();
		server.close();
	});

	test('queues channel messages sent while reconnecting and flushes them after connect on reopen', async () => {
		const server = new WS('wss://misskey.test/streaming');
		const stream = new Stream('https://misskey.test', null, {
			minReconnectionDelay: 20,
			maxReconnectionDelay: 50,
		});

		try {
			const socket = await server.connected;
			const closed = new Promise<void>(resolve => {
				stream.once('_disconnected_', () => resolve());
			});
			socket.close();
			await closed;
			expect(stream.state).toBe('reconnecting');

			const queueStats = stream.useChannel('queueStats');
			queueStats.send('requestLog', { id: 'req-1', length: 100 });

			const first = JSON.parse(await server.nextMessage as string);
			const second = JSON.parse(await server.nextMessage as string);
			expect([first.type, second.type]).toEqual(['connect', 'ch']);
			expect(first.body.channel).toBe('queueStats');
			expect(second.body.id).toBe(first.body.id);
			expect(second.body.type).toBe('requestLog');

			queueStats.dispose();
		} finally {
			stream.close();
			server.close();
		}
	});

	test('queues messages sent on an existing shared channel inside an early synchronous _disconnected_ listener', async () => {
		const server = new WS('wss://misskey.test/streaming');
		const stream = new Stream('https://misskey.test', null, {
			minReconnectionDelay: 20,
			maxReconnectionDelay: 50,
		});

		try {
			let queueStats: ReturnType<Stream['useChannel']> | null = null;
			// Register _disconnected_ BEFORE creating the shared channel so this listener runs first.
			stream.once('_disconnected_', () => {
				queueStats?.send('requestLog', { id: 'sync-disc', length: 50 });
			});

			const socket = await server.connected;
			queueStats = stream.useChannel('queueStats');
			const initialConnect = JSON.parse(await server.nextMessage as string);
			expect(initialConnect.type).toBe('connect');

			socket.close();

			const first = JSON.parse(await server.nextMessage as string);
			const second = JSON.parse(await server.nextMessage as string);
			expect([first.type, second.type]).toEqual(['connect', 'ch']);
			expect(first.body.channel).toBe('queueStats');
			expect(second.body.id).toBe(first.body.id);
			expect(second.body.type).toBe('requestLog');

			queueStats.dispose();
		} finally {
			stream.close();
			server.close();
		}
	});

	test('external subclasses of ChannelConnection remain assignable without implementing extra abstract members', () => {
		class CustomConnection extends ChannelConnection {
			public id = 'custom-1';
			public dispose(): void {}
		}
		expect(CustomConnection).toBeDefined();
	});

});
