/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import { apiUrl, wsOrigin } from '@@/js/config.js';
import {
	applyNoteUpdatedEvent,
	ingestNote,
	ingestNotes,
	ingestUser,
	type PakkiNoteUpdatedEvent,
} from '@/core/entity-store.js';
import { getAccount, patchAccount } from '@/core/session.js';

export class PakkiApiError extends Error {
	public readonly status: number;
	public readonly code: string;
	public readonly id: string;

	constructor(status: number, body: { code?: string; message?: string; id?: string }) {
		super(body.message || body.code || `API error ${status}`);
		this.status = status;
		this.code = body.code ?? 'UNKNOWN';
		this.id = body.id ?? '';
	}
}

function autoIngestValue(value: unknown): void {
	if (!value || typeof value !== 'object') return;
	if (Array.isArray(value)) {
		for (const item of value) autoIngestValue(item);
		return;
	}
	const obj = value as Record<string, unknown>;
	if (typeof obj.id === 'string') {
		if (typeof obj.userId === 'string' && ('reactions' in obj || 'visibility' in obj || 'text' in obj)) {
			ingestNote(obj as unknown as Misskey.entities.Note);
		} else if (typeof obj.username === 'string' && 'avatarUrl' in obj) {
			ingestUser(obj as unknown as Misskey.entities.UserLite);
		}
	}
	if (obj.createdNote && typeof obj.createdNote === 'object') {
		ingestNote(obj.createdNote as Misskey.entities.Note);
	}
	if (obj.note && typeof obj.note === 'object') {
		ingestNote(obj.note as Misskey.entities.Note);
	}
	if (obj.relatedNote && typeof obj.relatedNote === 'object') {
		ingestNote(obj.relatedNote as Misskey.entities.Note);
	}
}

export async function pakkiApi<T = any>(
	endpoint: string,
	params: Record<string, unknown> = {},
	tokenOverride?: string | null,
): Promise<T> {
	const account = getAccount();
	const token = tokenOverride !== undefined ? tokenOverride : account?.token;
	const body: Record<string, unknown> = { ...params };
	if (token != null) {
		body.i = token;
	}

	const res = await window.fetch(`${apiUrl}/${endpoint}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
	});

	if (res.status === 204) {
		return undefined as T;
	}

	let data: unknown = null;
	try {
		data = await res.json();
	} catch {
		data = null;
	}

	if (!res.ok) {
		const errObj = (data && typeof data === 'object' && 'error' in data)
			? (data as { error: { code?: string; message?: string; id?: string } }).error
			: {};
		throw new PakkiApiError(res.status, errObj ?? {});
	}

	if (Array.isArray(data) && data.length > 0 && typeof (data[0] as { userId?: unknown })?.userId === 'string') {
		ingestNotes(data as Misskey.entities.Note[]);
	} else {
		autoIngestValue(data);
	}

	return data as T;
}

export async function pakkiApiGet<T = any>(
	endpoint: string,
	params: Record<string, string | number | boolean | null | undefined> = {},
): Promise<T> {
	const query = new URLSearchParams();
	for (const [k, v] of Object.entries(params)) {
		if (v != null) query.set(k, String(v));
	}
	const qs = query.toString();
	const res = await window.fetch(`${apiUrl}/${endpoint}${qs ? `?${qs}` : ''}`, {
		method: 'GET',
		cache: 'default',
	});
	if (!res.ok) {
		throw new PakkiApiError(res.status, {});
	}
	const data = (await res.json()) as T;
	autoIngestValue(data);
	return data;
}

export async function pakkiUploadFile(
	file: File,
	opts: { folderId?: string | null; isSensitive?: boolean; comment?: string | null; name?: string } = {},
): Promise<Misskey.entities.DriveFile> {
	const account = getAccount();
	const formData = new FormData();
	if (account?.token) formData.append('i', account.token);
	formData.append('file', file);
	formData.append('name', opts.name ?? file.name);
	if (opts.folderId) formData.append('folderId', opts.folderId);
	if (opts.isSensitive != null) formData.append('isSensitive', String(opts.isSensitive));
	if (opts.comment) formData.append('comment', opts.comment);

	const res = await window.fetch(`${apiUrl}/drive/files/create`, {
		method: 'POST',
		body: formData,
	});
	if (!res.ok) {
		let errBody = {};
		try {
			const parsed = (await res.json()) as { error?: Record<string, string> };
			errBody = parsed?.error ?? {};
		} catch {
		}
		throw new PakkiApiError(res.status, errBody);
	}
	return (await res.json()) as Misskey.entities.DriveFile;
}

type ChannelListener = (type: string, body: any) => void;

type ActiveChannel = {
	key: string;
	id: string;
	channel: string;
	params?: Record<string, unknown>;
	listeners: Set<ChannelListener>;
};

let ws: WebSocket | null = null;
let reconnectTimer: number | null = null;
let heartbeatTimer: number | null = null;
let seq = 0;
let pendingQueue: string[] = [];
const channelsById = new Map<string, ActiveChannel>();
const channelsByKey = new Map<string, ActiveChannel>();
const subscribedNotes = new Map<string, number>();

function getStreamChannelKey(channel: string, params: Record<string, unknown> | undefined): string {
	if (!params) return channel;
	const entries = Object.entries(params)
		.filter(([, value]) => value !== undefined)
		.sort(([a], [b]) => a.localeCompare(b));
	return entries.length === 0 ? channel : `${channel}:${JSON.stringify(entries)}`;
}

function sendRaw(payload: Record<string, unknown>): void {
	const raw = JSON.stringify(payload);
	if (ws && ws.readyState === WebSocket.OPEN) {
		ws.send(raw);
	} else {
		if (pendingQueue.length < 256) pendingQueue.push(raw);
		ensureStreamConnected();
	}
}

function handleMainChannelEvent(type: string): void {
	if (type === 'readAllNotifications') {
		patchAccount({ hasUnreadNotification: false, unreadNotificationsCount: 0 });
	} else if (type === 'readAllAnnouncements') {
		patchAccount({ hasUnreadAnnouncement: false });
	} else if (type === 'unreadNotification') {
		const prev = getAccount()?.unreadNotificationsCount ?? 0;
		patchAccount({ hasUnreadNotification: true, unreadNotificationsCount: prev + 1 });
	} else if (type === 'unreadChatMessages') {
		patchAccount({ hasUnreadChatMessages: true });
	} else if (type === 'readAllChatMessages') {
		patchAccount({ hasUnreadChatMessages: false });
	}
}

function handleSocketMessage(raw: string): void {
	let parsed: { type?: string; body?: any } | null = null;
	try {
		parsed = JSON.parse(raw) as { type?: string; body?: any };
	} catch {
		return;
	}
	if (!parsed || typeof parsed.type !== 'string') return;

	if (parsed.type === 'channel' && parsed.body?.id) {
		const ch = channelsById.get(String(parsed.body.id));
		if (ch?.channel === 'main') {
			handleMainChannelEvent(parsed.body.type);
		}
		if (ch) {
			for (const fn of [...ch.listeners]) {
				fn(parsed.body.type, parsed.body.body);
			}
		}
		return;
	}

	if (parsed.type === 'noteUpdated' && parsed.body?.id) {
		applyNoteUpdatedEvent(parsed.body as PakkiNoteUpdatedEvent, getAccount()?.id);
	}
}

export function ensureStreamConnected(): void {
	if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
	if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

	const account = getAccount();
	const wsBase = wsOrigin.replace(/^http/i, 'ws');
	const url = account?.token
		? `${wsBase}/streaming?i=${encodeURIComponent(account.token)}`
		: `${wsBase}/streaming`;

	try {
		ws = new WebSocket(url);
	} catch {
		return;
	}

	ws.onopen = () => {
		for (const ch of channelsById.values()) {
			ws?.send(JSON.stringify({
				type: 'connect',
				body: { channel: ch.channel, id: ch.id, params: ch.params },
			}));
		}
		for (const noteId of subscribedNotes.keys()) {
			ws?.send(JSON.stringify({ type: 'subNote', body: { id: noteId } }));
		}
		const flushed = pendingQueue;
		pendingQueue = [];
		for (const msg of flushed) {
			ws?.send(msg);
		}
		if (heartbeatTimer) window.clearInterval(heartbeatTimer);
		heartbeatTimer = window.setInterval(() => {
			if (ws && ws.readyState === WebSocket.OPEN) {
				ws.send(JSON.stringify({ type: 'h', id: String(Date.now()) }));
			}
		}, 60_000);
	};

	ws.onmessage = (ev) => {
		if (typeof ev.data === 'string') {
			handleSocketMessage(ev.data);
		}
	};

	ws.onclose = () => {
		ws = null;
		if (heartbeatTimer) {
			window.clearInterval(heartbeatTimer);
			heartbeatTimer = null;
		}
		if ((channelsById.size > 0 || subscribedNotes.size > 0) && reconnectTimer == null) {
			reconnectTimer = window.setTimeout(() => {
				reconnectTimer = null;
				ensureStreamConnected();
			}, 3000);
		}
	};

	ws.onerror = () => {
		ws?.close();
	};
}

export function connectStreamChannel(
	channel: string,
	params: Record<string, unknown> | undefined,
	onEvent: ChannelListener,
): () => void {
	const key = getStreamChannelKey(channel, params);
	let entry = channelsByKey.get(key);
	let created = false;
	if (!entry) {
		entry = {
			key,
			id: `pakki-ch-${++seq}`,
			channel,
			params,
			listeners: new Set([onEvent]),
		};
		channelsById.set(entry.id, entry);
		channelsByKey.set(key, entry);
		created = true;
	} else {
		entry.listeners.add(onEvent);
	}

	if (created) {
		if (ws && ws.readyState === WebSocket.OPEN) {
			ws.send(JSON.stringify({ type: 'connect', body: { channel, id: entry.id, params } }));
		} else {
			ensureStreamConnected();
		}
	}

	let disposed = false;
	const targetEntry = entry;
	return () => {
		if (disposed) return;
		disposed = true;
		targetEntry.listeners.delete(onEvent);
		if (targetEntry.listeners.size === 0 && channelsById.get(targetEntry.id) === targetEntry) {
			channelsById.delete(targetEntry.id);
			channelsByKey.delete(targetEntry.key);
			if (ws && ws.readyState === WebSocket.OPEN) {
				ws.send(JSON.stringify({ type: 'disconnect', body: { id: targetEntry.id } }));
			}
		}
	};
}

export function sendStreamChannelMessage(
	channel: string,
	params: Record<string, unknown> | undefined,
	type: string,
	body: unknown,
): boolean {
	const entry = channelsByKey.get(getStreamChannelKey(channel, params));
	if (!entry) return false;
	const raw = JSON.stringify({ type: 'ch', body: { id: entry.id, type, body } });
	if (ws && ws.readyState === WebSocket.OPEN) {
		ws.send(raw);
	} else {
		pendingQueue.push(raw);
		ensureStreamConnected();
	}
	return true;
}

export function subscribeNoteUpdates(noteId: string): () => void {
	const prev = subscribedNotes.get(noteId) ?? 0;
	subscribedNotes.set(noteId, prev + 1);
	if (prev === 0) {
		if (ws && ws.readyState === WebSocket.OPEN) {
			ws.send(JSON.stringify({ type: 'subNote', body: { id: noteId } }));
		} else {
			ensureStreamConnected();
		}
	}
	return () => {
		const cur = subscribedNotes.get(noteId) ?? 0;
		if (cur <= 1) {
			subscribedNotes.delete(noteId);
			if (ws && ws.readyState === WebSocket.OPEN) {
				ws.send(JSON.stringify({ type: 'unsubNote', body: { id: noteId } }));
			}
		} else {
			subscribedNotes.set(noteId, cur - 1);
		}
	};
}

export function disposeStream(): void {
	if (reconnectTimer) {
		window.clearTimeout(reconnectTimer);
		reconnectTimer = null;
	}
	if (heartbeatTimer) {
		window.clearInterval(heartbeatTimer);
		heartbeatTimer = null;
	}
	channelsById.clear();
	channelsByKey.clear();
	subscribedNotes.clear();
	pendingQueue = [];
	ws?.close();
	ws = null;
}
