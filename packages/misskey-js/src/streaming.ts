import { EventEmitter } from 'eventemitter3';
import _ReconnectingWebSocket, { Options } from 'reconnecting-websocket';
import type { BroadcastEvents, Channels } from './streaming.types.js';

const ReconnectingWebSocketConstructor = _ReconnectingWebSocket as unknown as typeof _ReconnectingWebSocket.default;
type ReconnectingWebSocket = _ReconnectingWebSocket.default;

export function urlQuery(obj: Record<string, string | number | boolean | undefined>): string {
	const params = Object.entries(obj)
		.filter(([, v]) => Array.isArray(v) ? v.length : v !== undefined)
		// eslint-disable-next-line @typescript-eslint/no-non-null-assertion
		.reduce((a, [k, v]) => (a[k] = v!, a), {} as Record<string, string | number | boolean>);

	return Object.entries(params)
		.map((e) => `${e[0]}=${encodeURIComponent(e[1])}`)
		.join('&');
}

type AnyOf<T extends Record<PropertyKey, unknown>> = T[keyof T];

export type StreamEvents = {
	_connected_: void;
	_initialConnectionFailed_: void;
	_disconnected_: void;
	_pong_: void;
} & BroadcastEvents;

export interface IStream extends EventEmitter<StreamEvents> {
	state: 'initializing' | 'reconnecting' | 'connected';
	readonly lastActivityAt: number;

	useChannel<C extends keyof Channels>(channel: C, params?: Channels[C]['params'], name?: string): IChannelConnection<Channels[C]>;
	removeSharedConnection(connection: SharedConnection): void;
	removeSharedConnectionPool(pool: Pool): void;
	disconnectToChannel(connection: NonSharedConnection): void;
	send(typeOrPayload: string): void;
	send(typeOrPayload: string, payload: unknown): void;
	send(typeOrPayload: Record<string, unknown> | unknown[]): void;
	send(typeOrPayload: string | Record<string, unknown> | unknown[], payload?: unknown): void;
	ping(): void;
	heartbeat(): void;
	reconnect(): void;
	close(): void;
}

// eslint-disable-next-line import/no-default-export
export default class Stream extends EventEmitter<StreamEvents> implements IStream {
	private stream: ReconnectingWebSocket;
	public state: 'initializing' | 'reconnecting' | 'connected' = 'initializing';
	public lastActivityAt = 0;
	private sharedConnectionPoolsByChannel = new Map<string, Pool>();
	private sharedConnectionsById = new Map<string, SharedConnection[]>();
	private nonSharedConnectionsById = new Map<string, NonSharedConnection>();
	private idCounter = 0;
	private readonly createSocket: () => ReconnectingWebSocket;
	private closedByUser = false;
	private initialConnectionFailed = false;
	private needsResubscribeOnOpen = false;

	constructor(origin: string, user: { token: string; } | null, options?: {
		WebSocket?: Options['WebSocket'];
		binaryType?: ReconnectingWebSocket['binaryType'];
		minReconnectionDelay?: number;
		maxReconnectionDelay?: number;
		connectionTimeout?: number;
	}) {
		super();

		this.genId = this.genId.bind(this);
		this.useChannel = this.useChannel.bind(this);
		this.useSharedConnection = this.useSharedConnection.bind(this);
		this.removeSharedConnection = this.removeSharedConnection.bind(this);
		this.removeSharedConnectionPool = this.removeSharedConnectionPool.bind(this);
		this.connectToChannel = this.connectToChannel.bind(this);
		this.disconnectToChannel = this.disconnectToChannel.bind(this);
		this.onOpen = this.onOpen.bind(this);
		this.onClose = this.onClose.bind(this);
		this.onMessage = this.onMessage.bind(this);
		this.send = this.send.bind(this);
		this.ping = this.ping.bind(this);
		this.heartbeat = this.heartbeat.bind(this);
		this.reconnect = this.reconnect.bind(this);
		this.close = this.close.bind(this);

		// eslint-disable-next-line no-param-reassign
		options = options ?? { };

		const wsOrigin = origin.replace('http://', 'ws://').replace('https://', 'wss://');
		const minReconnectionDelay = options.minReconnectionDelay ?? (600 + Math.floor(Math.random() * 600));
		const maxReconnectionDelay = options.maxReconnectionDelay ?? 15_000;
		const connectionTimeout = options.connectionTimeout ?? 12_000;

		const buildUrl = () => {
			const query = urlQuery({
				i: user?.token,
				_t: Date.now(),
			});
			return `${wsOrigin}/streaming?${query}`;
		};

		this.createSocket = () => {
			const socket = new ReconnectingWebSocketConstructor(buildUrl, '', {
				minReconnectionDelay,
				maxReconnectionDelay,
				reconnectionDelayGrowFactor: 1.5,
				minUptime: 5_000,
				connectionTimeout,
				maxEnqueuedMessages: 100,
				WebSocket: options.WebSocket,
			});
			if (options.binaryType) {
				socket.binaryType = options.binaryType;
			}
			return socket;
		};

		this.stream = this.createSocket();
		this.attachSocketListeners(this.stream);
	}

	private genId(): string {
		return (++this.idCounter).toString();
	}

	public useChannel<C extends keyof Channels>(channel: C, params?: Channels[C]['params'], name?: string): Connection<Channels[C]> {
		if (params) {
			return this.connectToChannel(channel, params);
		} else {
			return this.useSharedConnection(channel, name);
		}
	}

	private useSharedConnection<C extends keyof Channels>(channel: C, name?: string): SharedConnection<Channels[C]> {
		let pool = this.sharedConnectionPoolsByChannel.get(channel);

		if (pool == null) {
			const poolId = this.genId();
			pool = new Pool(this, channel, poolId, () => this.flushSharedPoolMessages(poolId));
			this.sharedConnectionPoolsByChannel.set(channel, pool);
		}

		const connection = new SharedConnection<Channels[C]>(this, channel, pool, name);
		const sharedConn = connection as unknown as SharedConnection;
		const existing = this.sharedConnectionsById.get(pool.id);
		if (existing) {
			existing.push(sharedConn);
		} else {
			this.sharedConnectionsById.set(pool.id, [sharedConn]);
		}
		return connection;
	}

	public removeSharedConnection(connection: SharedConnection): void {
		const list = this.sharedConnectionsById.get(connection.id);
		if (!list) return;
		const next = list.filter(c => c !== connection);
		if (next.length > 0) {
			this.sharedConnectionsById.set(connection.id, next);
		} else {
			this.sharedConnectionsById.delete(connection.id);
		}
	}

	public removeSharedConnectionPool(pool: Pool): void {
		this.sharedConnectionPoolsByChannel.delete(pool.channel);
	}

	private flushSharedPoolMessages(poolId: string): void {
		const list = this.sharedConnectionsById.get(poolId);
		if (!list) return;
		for (const conn of [...list]) {
			flushChannelMessages(conn, this);
		}
	}

	private connectToChannel<C extends keyof Channels>(channel: C, params: Channels[C]['params']): NonSharedConnection<Channels[C]> {
		const id = this.genId();
		const connection = new NonSharedConnection(this, channel, id, params);
		this.nonSharedConnectionsById.set(id, connection as unknown as NonSharedConnection);
		return connection;
	}

	public disconnectToChannel(connection: NonSharedConnection): void {
		this.nonSharedConnectionsById.delete(connection.id);
	}

	private attachSocketListeners(socket: ReconnectingWebSocket): void {
		socket.addEventListener('open', this.onOpen);
		socket.addEventListener('close', this.onClose);
		socket.addEventListener('message', this.onMessage);
	}

	private detachSocketListeners(socket: ReconnectingWebSocket): void {
		socket.removeEventListener('open', this.onOpen);
		socket.removeEventListener('close', this.onClose);
		socket.removeEventListener('message', this.onMessage);
	}

	private onOpen(): void {
		const shouldResubscribe = this.state === 'reconnecting' || this.needsResubscribeOnOpen;
		this.needsResubscribeOnOpen = false;
		this.lastActivityAt = Date.now();
		this.state = 'connected';
		this.emit('_connected_');

		if (shouldResubscribe) {
			for (const p of this.sharedConnectionPoolsByChannel.values()) p.connect();
			for (const c of this.nonSharedConnectionsById.values()) c.connect();
		}
	}

	private onClose(): void {
		if (this.state === 'initializing' && !this.initialConnectionFailed) {
			this.initialConnectionFailed = true;
			this.emit('_initialConnectionFailed_');
		}
		if (this.state === 'connected') {
			this.state = 'reconnecting';
			for (const p of this.sharedConnectionPoolsByChannel.values()) p.markDisconnected();
			for (const c of this.nonSharedConnectionsById.values()) c.markDisconnected();
			this.emit('_disconnected_');
		}
	}

	private onMessage(message: { data: string; }): void {
		this.lastActivityAt = Date.now();
		if (message.data === 'pong') {
			this.emit('_pong_');
			return;
		}
		let parsed: { type: string; body: any; };
		try {
			parsed = JSON.parse(message.data);
		} catch {
			return;
		}
		const { type, body } = parsed;

		if (type === 'channel') {
			const id = body.id;
			const shared = this.sharedConnectionsById.get(id);
			if (shared !== undefined && shared.length > 0) {
				for (let i = 0; i < shared.length; i++) {
					const c = shared[i];
					c.emit(body.type, body.body);
					c.inCount++;
				}
			} else {
				const found = this.nonSharedConnectionsById.get(id);
				if (found) {
					found.emit(body.type, body.body);
					found.inCount++;
				}
			}
		} else {
			this.emit(type as keyof StreamEvents, body);
		}
	}

	public send(typeOrPayload: string): void;
	public send(typeOrPayload: string, payload: unknown): void;
	public send(typeOrPayload: Record<string, unknown> | unknown[]): void;
	public send(typeOrPayload: string | Record<string, unknown> | unknown[], payload?: unknown): void {
		if (typeof typeOrPayload === 'string') {
			this.stream.send(JSON.stringify({
				type: typeOrPayload,
				...(payload === undefined ? {} : { body: payload }),
			}));
			return;
		}

		this.stream.send(JSON.stringify(typeOrPayload));
	}

	public ping(): void {
		if (this.stream.readyState === ReconnectingWebSocketConstructor.OPEN) {
			this.stream.send('ping');
		}
	}

	public heartbeat(): void {
		if (this.stream.readyState === ReconnectingWebSocketConstructor.OPEN) {
			this.stream.send('h');
		}
	}

	public reconnect(): void {
		if (this.closedByUser) return;
		const prev = this.stream;
		this.detachSocketListeners(prev);
		prev.close();

		this.needsResubscribeOnOpen = true;
		for (const p of this.sharedConnectionPoolsByChannel.values()) p.markDisconnected();
		for (const c of this.nonSharedConnectionsById.values()) c.markDisconnected();
		if (this.state === 'connected') {
			this.state = 'reconnecting';
			this.emit('_disconnected_');
		}

		this.stream = this.createSocket();
		this.attachSocketListeners(this.stream);
	}

	public close(): void {
		this.closedByUser = true;
		this.detachSocketListeners(this.stream);
		this.stream.close();
	}
}

const MAX_PENDING_CHANNEL_MESSAGES = 100;
const channelPendingMessages = new WeakMap<Connection<any>, Array<{ type: string; body: unknown }>>();
const channelConnectedPredicates = new WeakMap<Connection<any>, () => boolean>();

function enqueueChannelMessage(conn: Connection<any>, type: string, body: unknown): void {
	let queue = channelPendingMessages.get(conn);
	if (!queue) {
		queue = [];
		channelPendingMessages.set(conn, queue);
	}
	if (queue.length >= MAX_PENDING_CHANNEL_MESSAGES) {
		queue.shift();
	}
	queue.push({ type, body });
}

function flushChannelMessages(conn: Connection<any>, stream: Stream): void {
	const isConnected = channelConnectedPredicates.get(conn);
	if (isConnected && !isConnected()) return;
	const queue = channelPendingMessages.get(conn);
	if (!queue || queue.length === 0) return;
	const pending = queue.splice(0, queue.length);
	for (const msg of pending) {
		stream.send('ch', {
			id: conn.id,
			type: msg.type,
			body: msg.body,
		});
	}
}

function clearChannelMessages(conn: Connection<any>): void {
	channelPendingMessages.delete(conn);
}

class Pool {
	public channel: string;
	public id: string;
	protected stream: Stream;
	public users = 0;
	private disposeTimerId: ReturnType<typeof setTimeout> | null = null;
	private _isConnected = false;
	private readonly onConnected: () => void;

	public get isConnected(): boolean {
		return this._isConnected;
	}

	constructor(stream: Stream, channel: string, id: string, onConnected: () => void) {
		this.inc = this.inc.bind(this);
		this.dec = this.dec.bind(this);
		this.markDisconnected = this.markDisconnected.bind(this);
		this.connect = this.connect.bind(this);
		this.disconnect = this.disconnect.bind(this);

		this.channel = channel;
		this.stream = stream;
		this.id = id;
		this.onConnected = onConnected;
	}

	public markDisconnected(): void {
		this._isConnected = false;
	}

	public inc(): void {
		if (this.users === 0 && !this._isConnected) {
			this.connect();
		}

		this.users++;

		if (this.disposeTimerId) {
			clearTimeout(this.disposeTimerId);
			this.disposeTimerId = null;
		}
	}

	public dec(): void {
		this.users--;

		if (this.users === 0) {
			this.disposeTimerId = setTimeout(() => {
				this.disconnect();
			}, 3000);
		}
	}

	public connect(): void {
		if (this._isConnected || this.stream.state === 'reconnecting') return;
		this._isConnected = true;
		this.stream.send('connect', {
			channel: this.channel,
			id: this.id,
		});
		this.onConnected();
	}

	private disconnect(): void {
		if (this._isConnected && this.stream.state !== 'reconnecting') {
			this.stream.send('disconnect', { id: this.id });
		}
		this._isConnected = false;
		this.stream.removeSharedConnectionPool(this);
	}
}

export interface IChannelConnection<Channel extends AnyOf<Channels> = AnyOf<Channels>> extends EventEmitter<Channel['events']> {
	id: string;
	name?: string;
	inCount: number;
	outCount: number;
	channel: string;

	send<T extends keyof Channel['receives']>(type: T, body: Channel['receives'][T]): void;
	dispose(): void;
}

export abstract class Connection<Channel extends AnyOf<Channels> = AnyOf<Channels>> extends EventEmitter<Channel['events']> implements IChannelConnection<Channel> {
	public channel: string;
	protected stream: Stream;
	public abstract id: string;

	public name?: string;
	public inCount = 0;
	public outCount = 0;

	constructor(stream: Stream, channel: string, name?: string) {
		super();

		this.send = this.send.bind(this);

		this.stream = stream;
		this.channel = channel;
		if (name !== undefined) {
			this.name = name;
		}
	}

	public send<T extends keyof Channel['receives']>(type: T, body: Channel['receives'][T]): void {
		const isConnected = channelConnectedPredicates.get(this);
		if (isConnected && !isConnected()) {
			enqueueChannelMessage(this, String(type), body);
			this.outCount++;
			return;
		}

		this.stream.send('ch', {
			id: this.id,
			type: type,
			body: body,
		});

		this.outCount++;
	}

	public abstract dispose(): void;
}

class SharedConnection<Channel extends AnyOf<Channels> = AnyOf<Channels>> extends Connection<Channel> {
	private pool: Pool;

	public get id(): string {
		return this.pool.id;
	}

	constructor(stream: Stream, channel: string, pool: Pool, name?: string) {
		super(stream, channel, name);

		this.dispose = this.dispose.bind(this);

		this.pool = pool;
		channelConnectedPredicates.set(this, () => this.pool.isConnected);
		this.pool.inc();
	}

	public dispose(): void {
		clearChannelMessages(this);
		this.pool.dec();
		this.removeAllListeners();
		this.stream.removeSharedConnection(this as unknown as SharedConnection);
	}
}

class NonSharedConnection<Channel extends AnyOf<Channels> = AnyOf<Channels>> extends Connection<Channel> {
	public id: string;
	protected params: Channel['params'];
	private _isConnected = false;

	constructor(stream: Stream, channel: string, id: string, params: Channel['params']) {
		super(stream, channel);

		this.markDisconnected = this.markDisconnected.bind(this);
		this.connect = this.connect.bind(this);
		this.dispose = this.dispose.bind(this);

		this.params = params;
		this.id = id;
		channelConnectedPredicates.set(this, () => this._isConnected);

		this.connect();
	}

	public markDisconnected(): void {
		this._isConnected = false;
	}

	public connect(): void {
		if (this._isConnected || this.stream.state === 'reconnecting') return;
		this._isConnected = true;
		this.stream.send('connect', {
			channel: this.channel,
			id: this.id,
			params: this.params,
		});
		flushChannelMessages(this, this.stream);
	}

	public dispose(): void {
		clearChannelMessages(this);
		this.removeAllListeners();
		if (this._isConnected && this.stream.state !== 'reconnecting') {
			this.stream.send('disconnect', { id: this.id });
		}
		this._isConnected = false;
		this.stream.disconnectToChannel(this as unknown as NonSharedConnection);
	}
}
