/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { host as configHost } from '@@/js/config.js';
import { acct } from '@@/js/user.js';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { selectUser as openPakkiUserSelectDialog } from '../../drive/drive-launchers.js';
import { pakkiAlert, pakkiConfirm, pakkiWaiting } from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiRadios } from '../../ui/PakkiRadios.js';
import { PakkiNotesTimeline } from '../shared/PakkiNotesTimeline.js';
import { PakkiUserCardMini, PakkiUserList } from '../shared/PakkiUserCard.js';
import {
	parsePakkiRouteContext,
	stripQueryAndHash,
	tryParseUrl,
	usePakkiPageMetadata,
} from '../shared/route-url.js';
import { usePakkiPaginator } from '../shared/use-pakki-paginator.js';
import styles from './pakki-discovery.module.scss';
import type { PakkiRadiosOption } from '../../ui/PakkiRadios.js';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import type { PakkiBridge, PakkiUserLite, PakkiUserSummary } from '../../core/types.js';
import type * as Misskey from 'misskey-js';

export type PakkiSearchTab = 'note' | 'user';
export type PakkiSearchOrigin = 'combined' | 'local' | 'remote';

export type PakkiSearchPageProps = {
	query?: string;
	userId?: string;
	username?: string;
	host?: string | null;
	type?: PakkiSearchTab;
	tab?: PakkiSearchTab;
	origin?: PakkiSearchOrigin;
	ignoreNotesSearchAvailable?: boolean;
	onTabChange?: (tab: PakkiSearchTab) => void;
};

type SearchNoteParams = {
	readonly query: string;
	readonly host?: string;
	readonly userId?: string;
	readonly rangeStartAt?: number | null;
	readonly rangeEndAt?: number | null;
};

type ApShowResult =
	| { type: 'User'; object: Misskey.entities.UserDetailedNotMe }
	| { type: 'Note'; object: Misskey.entities.Note };

type SearchUrlSyncPayload = {
	tab: PakkiSearchTab;
	query: string;
	origin?: PakkiSearchOrigin;
	host?: string;
	userId?: string;
};

const REMOTE_LOOKUP_ERROR_KEYS = {
	'974b799e-1a29-4889-b706-18d4dd93e266': '_federationNotAllowed',
	'1a5eab56-e47b-48c2-8d5e-217b897d70db': '_uriInvalid',
	'81b539cf-4f57-4b29-bc98-032c33c0792e': '_requestFailed',
	'70193c39-54f3-4813-82f0-70a680f7495b': '_responseInvalid',
	'dc94d745-1262-4e63-a17d-fecaa57efc82': '_noSuchObject',
} as const;

function normalizeSearchTab(raw?: string | null): PakkiSearchTab {
	return raw === 'user' ? 'user' : 'note';
}

function normalizeSearchOrigin(raw?: string | null): PakkiSearchOrigin {
	return (raw === 'local' || raw === 'remote' || raw === 'combined') ? raw : 'combined';
}

function fixHostIfLocal(target: string | null | undefined, localHost: string): string {
	return (!target || target === localHost) ? '.' : target;
}

function parseSearchHost(rawHost: string | null | undefined): string {
	const trimmed = rawHost?.trim() ?? '';
	if (!trimmed) return '';
	if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
		return tryParseUrl(trimmed)?.host || trimmed;
	}
	return trimmed;
}

function resolveRemoteLookupError(err: unknown): { title: string; text: string } {
	const rec = (err && typeof err === 'object') ? err as { id?: string; message?: string } : {};
	const key = rec.id ? REMOTE_LOOKUP_ERROR_KEYS[rec.id as keyof typeof REMOTE_LOOKUP_ERROR_KEYS] : undefined;
	if (key) {
		const entry = pakkiI18n.ts._remoteLookupErrors[key];
		return { title: entry.title, text: entry.description };
	}
	const message = typeof rec.message === 'string' ? rec.message : pakkiI18n.ts.somethingHappened;
	return { title: pakkiI18n.ts.somethingHappened, text: rec.id ? `${message}\n${rec.id}` : message };
}

async function runApLookup(uri: string, bridge: PakkiBridge | null): Promise<boolean> {
	const closeWaiting = pakkiWaiting({ text: pakkiI18n.ts.fetchingAsApObject });
	try {
		const res = await pakkiApi<ApShowResult>('ap/show', { uri });
		closeWaiting({ success: true });
		if (res?.type === 'User') bridge?.actions.navigate(`/@${acct(res.object)}`);
		else if (res?.type === 'Note') bridge?.actions.navigate(`/notes/${res.object.id}`);
		return true;
	} catch (err) {
		closeWaiting({ success: false });
		void pakkiAlert({ type: 'error', ...resolveRemoteLookupError(err) });
		return false;
	}
}

function resolveMentionPath(trimmedQuery: string): string {
	return trimmedQuery.endsWith('.bsky.social') ? `/${trimmedQuery}@bsky.brid.gy` : `/${trimmedQuery}`;
}

function resolveTagPath(trimmedQuery: string, tab: PakkiSearchTab): string {
	const tag = encodeURIComponent(trimmedQuery.slice(1));
	return tab === 'user' ? `/user-tags/${tag}` : `/tags/${tag}`;
}

async function handleQueryShortcutSubmit(
	trimmedQuery: string,
	tab: PakkiSearchTab,
	bridge: PakkiBridge | null,
): Promise<boolean> {
	if (trimmedQuery.includes(' ')) return false;
	if (trimmedQuery.startsWith('https://')) {
		const confirm = await pakkiConfirm({ type: 'info', text: pakkiI18n.ts.lookupConfirm });
		if (!confirm.canceled) {
			await runApLookup(trimmedQuery, bridge);
			return true;
		}
	}
	if (trimmedQuery.length <= 1) return false;
	if (trimmedQuery.startsWith('@')) {
		const confirm = await pakkiConfirm({ type: 'info', text: pakkiI18n.ts.lookupConfirm });
		if (!confirm.canceled) {
			bridge?.actions.navigate(resolveMentionPath(trimmedQuery));
			return true;
		}
	}
	if (trimmedQuery.startsWith('#')) {
		const confirm = await pakkiConfirm({ type: 'info', text: pakkiI18n.ts.openTagPageConfirm });
		if (!confirm.canceled) {
			bridge?.actions.navigate(resolveTagPath(trimmedQuery, tab));
			return true;
		}
	}
	return false;
}

function toUserLite(input: PakkiUserSummary | PakkiUserLite | Misskey.entities.UserLite): Misskey.entities.UserLite {
	if ('onlineStatus' in input && 'avatarDecorations' in input) return input;
	return {
		id: input.id ?? '',
		username: input.username,
		name: input.name,
		host: 'host' in input ? input.host : null,
		avatarUrl: input.avatarUrl,
		avatarBlurhash: null,
		avatarDecorations: [],
		emojis: {},
		onlineStatus: 'unknown',
	};
}

function SearchQueryBox({
	value,
	tab,
	bridge,
	onChange,
	onSubmit,
}: {
	value: string;
	tab: PakkiSearchTab;
	bridge: PakkiBridge | null;
	onChange: (next: string) => void;
	onSubmit: () => void;
}) {
	const trimmed = value.trim();
	const hasShortcut = trimmed.length > 1 && !trimmed.includes(' ');
	const isMention = hasShortcut && trimmed.startsWith('@');
	const isHashtag = hasShortcut && trimmed.startsWith('#');

	return [
		h(PakkiInput, {
			key: 'input',
			value,
			large: true,
			autofocus: true,
			type: 'search',
			ariaLabel: pakkiI18n.ts.search,
			prefix: h('i', { className: 'ti ti-search' }),
			onChange: (next) => onChange(String(next)),
			onEnter: (ev) => {
				ev.preventDefault();
				onSubmit();
			},
		}),
		isMention && h('div', {
			key: 'shortcut-mention',
			className: styles.searchShortcutBar,
			'data-pakki-search-shortcut': 'mention',
		},
		h(PakkiButton, {
			small: true,
			rounded: true,
			inline: true,
			onClick: () => bridge?.actions.navigate(resolveMentionPath(trimmed)),
		}, h('i', { className: 'ti ti-at' }), ' ', `${pakkiI18n.ts.lookup}: ${trimmed}`),
		),
		isHashtag && h('div', {
			key: 'shortcut-hashtag',
			className: styles.searchShortcutBar,
			'data-pakki-search-shortcut': 'hashtag',
		},
		h(PakkiButton, {
			small: true,
			rounded: true,
			inline: true,
			onClick: () => bridge?.actions.navigate(resolveTagPath(trimmed, tab)),
		}, h('i', { className: 'ti ti-hash' }), ' ', trimmed),
		),
	];
}

function SearchNotePanel({
	initialQuery,
	externalQuery,
	externalQuerySeq,
	userId,
	username,
	host,
	onQueryChange,
	onSyncUrl,
}: {
	initialQuery: string;
	externalQuery: string;
	externalQuerySeq: number;
	userId?: string;
	username?: string;
	host?: string | null;
	onQueryChange: (query: string) => void;
	onSyncUrl: (payload: SearchUrlSyncPayload) => void;
}) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();

	const federation = snapshot?.federation ?? 'all';
	const noteSearchableScope = snapshot?.noteSearchableScope ?? 'local';
	const localHost = snapshot?.localHost ?? configHost;

	const [searchQuery, setSearchQuery] = useState(initialQuery);
	const [hostInput, setHostInput] = useState(host ?? '');
	const [rangeStartAt, setRangeStartAt] = useState('');
	const [rangeEndAt, setRangeEndAt] = useState('');
	const [user, setUser] = useState<Misskey.entities.UserLite | null>(null);
	const [userLookupReady, setUserLookupReady] = useState(() => !userId && !username);
	const [searchScope, setSearchScope] = useState<'all' | 'local' | 'server' | 'user'>(() => {
		if (noteSearchableScope === 'local') return 'local';
		return host ? 'server' : 'all';
	});
	const [committed, setCommitted] = useState<{ params: SearchNoteParams; runId: number } | null>(null);
	const runIdRef = useRef(0);
	const lastAutoExternalSeqRef = useRef(-1);

	useEffect(() => {
		if (!userId && !username) {
			setUserLookupReady(true);
			return;
		}
		let cancelled = false;
		setUserLookupReady(false);

		const loadTargetUser = async () => {
			let fetched: Misskey.entities.UserDetailed | null = null;
			if (userId) {
				fetched = await pakkiApi<Misskey.entities.UserDetailed>('users/show', { userId }).catch(() => null);
			}
			if (username && fetched == null) {
				fetched = await pakkiApi<Misskey.entities.UserDetailed>('users/show', {
					username,
					...(host ? { host } : {}),
				}).catch(() => null);
			}
			if (cancelled) return;
			if (fetched != null && !(noteSearchableScope === 'local' && fetched.host != null)) {
				setUser(fetched);
				setSearchScope('user');
			}
			setUserLookupReady(true);
		};

		void loadTargetUser();
		return () => {
			cancelled = true;
		};
	}, [host, noteSearchableScope, userId, username]);

	useEffect(() => {
		setSearchQuery(externalQuery);
	}, [externalQuery, externalQuerySeq]);

	useEffect(() => {
		if (host !== undefined) {
			setHostInput(host ?? '');
			if (host && noteSearchableScope !== 'local' && user == null) {
				setSearchScope('server');
			}
		}
	}, [host, noteSearchableScope, user]);

	const searchScopeDef = useMemo<readonly PakkiRadiosOption<'all' | 'local' | 'server' | 'user'>[]>(() => {
		const options: PakkiRadiosOption<'all' | 'local' | 'server' | 'user'>[] = [];
		if (federation !== 'none' && noteSearchableScope === 'global') {
			options.push({ value: 'all', label: pakkiI18n.ts._search.searchScopeAll });
		}
		options.push({
			value: 'local',
			label: federation === 'none' ? pakkiI18n.ts._search.searchScopeAll : pakkiI18n.ts._search.searchScopeLocal,
		});
		if (federation !== 'none' && noteSearchableScope === 'global') {
			options.push({ value: 'server', label: pakkiI18n.ts._search.searchScopeServer });
		}
		options.push({ value: 'user', label: pakkiI18n.ts._search.searchScopeUser });
		return options;
	}, [federation, noteSearchableScope]);

	const buildSearchParams = useCallback((rawQuery: string): SearchNoteParams | null => {
		const trimmedQuery = rawQuery.trim();
		if (!trimmedQuery) return null;

		const parsedStart = rangeStartAt ? new Date(rangeStartAt).getTime() : null;
		const parsedEnd = rangeEndAt ? new Date(rangeEndAt).getTime() : null;
		const range = {
			rangeStartAt: parsedStart != null && Number.isFinite(parsedStart) ? parsedStart : null,
			rangeEndAt: parsedEnd != null && Number.isFinite(parsedEnd) ? parsedEnd : null,
		};

		if (searchScope === 'user') {
			if (user == null) return null;
			return { query: trimmedQuery, host: fixHostIfLocal(user.host, localHost), userId: user.id, ...range };
		}
		if (federation !== 'none' && searchScope === 'server') {
			const parsedHost = parseSearchHost(hostInput);
			if (!parsedHost) return null;
			return { query: trimmedQuery, host: fixHostIfLocal(parsedHost, localHost), ...range };
		}
		if (federation === 'none' || searchScope === 'local') {
			return { query: trimmedQuery, host: '.', ...range };
		}
		return { query: trimmedQuery, ...range };
	}, [federation, hostInput, localHost, rangeEndAt, rangeStartAt, searchScope, user]);

	const searchParams = useMemo(() => buildSearchParams(searchQuery), [buildSearchParams, searchQuery]);

	const executeSearch = useCallback((params: SearchNoteParams, syncUrl: boolean) => {
		const nextRunId = ++runIdRef.current;
		setCommitted({ params, runId: nextRunId });
		if (syncUrl) {
			onSyncUrl({
				tab: 'note',
				query: params.query,
				host: searchScope === 'server' ? parseSearchHost(hostInput) : undefined,
				userId: searchScope === 'user' ? user?.id : undefined,
			});
		}
	}, [hostInput, onSyncUrl, searchScope, user?.id]);

	useEffect(() => {
		if (!userLookupReady || lastAutoExternalSeqRef.current === externalQuerySeq) return;
		lastAutoExternalSeqRef.current = externalQuerySeq;
		const trimmed = externalQuery.trim();
		if (!trimmed) return;
		const params = buildSearchParams(trimmed);
		if (params != null) executeSearch(params, false);
	}, [buildSearchParams, executeSearch, externalQuery, externalQuerySeq, userLookupReady]);

	const paginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: 'notes/search',
		initialLimit: 10,
		enabled: committed != null,
		reloadKey: committed ? `note-search-${committed.runId}` : 'idle',
		params: committed ? { ...committed.params, excludeDirectMessages: true } : {},
	});

	const handleSelectUser = useCallback(async () => {
		const opts = { includeSelf: true, localOnly: noteSearchableScope === 'local' };
		const picked = bridge?.actions.pickUserWithOptions
			? await bridge.actions.pickUserWithOptions(opts)
			: await openPakkiUserSelectDialog(opts);
		if (picked) setUser(toUserLite(picked));
	}, [bridge, noteSearchableScope]);

	const handleSelectSelf = useCallback(async () => {
		const summary = snapshot?.user;
		if (!summary) return;
		if (summary.id) {
			setUser(toUserLite(summary));
			return;
		}
		const fetched = await pakkiApi<Misskey.entities.UserDetailed>('users/show', {
			username: summary.username,
		}).catch(() => null);
		if (fetched) setUser(fetched);
	}, [snapshot?.user]);

	const handleSearchSubmit = useCallback(async () => {
		if (searchParams == null) return;
		if (await handleQueryShortcutSubmit(searchParams.query, 'note', bridge)) return;
		executeSearch(searchParams, true);
	}, [bridge, executeSearch, searchParams]);

	return h('div', { className: '_gaps', 'data-pakki-search-panel': 'note' },
		h('div', { className: '_gaps' },
			...SearchQueryBox({
				value: searchQuery,
				tab: 'note',
				bridge,
				onChange: (next) => {
					setSearchQuery(next);
					onQueryChange(next);
				},
				onSubmit: () => void handleSearchSubmit(),
			}),
			h(PakkiFolder, { defaultOpen: initialQuery.trim().length === 0, label: pakkiI18n.ts.options },
				h('div', { className: '_gaps_m' },
					h('div', { className: styles.searchDateRow },
						h(PakkiInput, {
							type: 'datetime-local',
							value: rangeStartAt,
							label: pakkiI18n.ts._search.postFrom,
							onChange: (next) => setRangeStartAt(String(next)),
						}),
						h(PakkiInput, {
							type: 'datetime-local',
							value: rangeEndAt,
							label: pakkiI18n.ts._search.postTo,
							onChange: (next) => setRangeEndAt(String(next)),
						}),
					),
					h(PakkiRadios<'all' | 'local' | 'server' | 'user'>, {
						value: searchScope,
						options: searchScopeDef,
						onChange: setSearchScope,
					}),
					federation !== 'none' && searchScope === 'server' && h('div', { className: styles.searchSubOptionRoot },
						h(PakkiInput, {
							value: hostInput,
							label: pakkiI18n.ts._search.pleaseEnterServerHost,
							placeholder: pakkiI18n.ts._search.serverHostPlaceholder,
							prefix: h('i', { className: 'ti ti-server' }),
							onChange: (next) => setHostInput(String(next)),
							onEnter: (ev) => {
								ev.preventDefault();
								void handleSearchSubmit();
							},
						}),
					),
					searchScope === 'user' && h('div', { className: styles.searchSubOptionRoot },
						h('div', { className: styles.searchUserSelectLabel }, pakkiI18n.ts._search.pleaseSelectUser),
						user == null
							? h('div', { className: styles.searchUserSelectButtons },
								snapshot?.user != null && h('div', null,
									h(PakkiButton, {
										transparent: true,
										className: styles.searchUserSelectButton,
										onClick: () => void handleSelectSelf(),
									},
									h('div', { className: styles.searchUserSelectButtonInner },
										h('span', null, h('i', { className: 'ti ti-plus' }), h('i', { className: 'ti ti-user' })),
										h('span', null, pakkiI18n.ts.selectSelf),
									),
									),
								),
								h('div', { className: snapshot?.user == null ? styles.searchUserSelectButtonSpan2 : undefined },
									h(PakkiButton, {
										transparent: true,
										className: styles.searchUserSelectButton,
										onClick: () => void handleSelectUser(),
									},
									h('div', { className: styles.searchUserSelectButtonInner },
										h('span', null, h('i', { className: 'ti ti-plus' })),
										h('span', null, pakkiI18n.ts.selectUser),
									),
									),
								),
							)
							: h('div', { className: styles.searchUserSelectedRow },
								h('div', { className: styles.searchUserSelectedWrap }, h(PakkiUserCardMini, { user })),
								h('button', {
									type: 'button',
									className: cx('_button', styles.searchUserSelectedRemoveButton),
									'aria-label': pakkiI18n.ts.remove,
									onClick: () => setUser(null),
								}, h('i', { className: 'ti ti-x' })),
							),
					),
				),
			),
			h('div', null,
				h(PakkiButton, {
					large: true,
					primary: true,
					gradate: true,
					rounded: true,
					disabled: searchParams == null,
					className: styles.searchSubmitButton,
					onClick: () => void handleSearchSubmit(),
				}, pakkiI18n.ts.search),
			),
		),
		committed != null && h(PakkiFolder, { defaultOpen: true, label: pakkiI18n.ts.searchResult },
			h(PakkiNotesTimeline, { key: `searchNotes:${committed.runId}`, paginator }),
		),
	);
}

function SearchUserPanel({
	initialQuery,
	externalQuery,
	externalQuerySeq,
	initialOrigin,
	onQueryChange,
	onSyncUrl,
}: {
	initialQuery: string;
	externalQuery: string;
	externalQuerySeq: number;
	initialOrigin: PakkiSearchOrigin;
	onQueryChange: (query: string) => void;
	onSyncUrl: (payload: SearchUrlSyncPayload) => void;
}) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const federation = snapshot?.federation ?? 'all';

	const [searchQuery, setSearchQuery] = useState(initialQuery);
	const [searchOrigin, setSearchOrigin] = useState<PakkiSearchOrigin>(initialOrigin);
	const [committed, setCommitted] = useState<{
		query: string;
		origin: PakkiSearchOrigin;
		runId: number;
	} | null>(null);
	const runIdRef = useRef(0);
	const lastAutoExternalSeqRef = useRef(-1);

	useEffect(() => {
		setSearchQuery(externalQuery);
	}, [externalQuery, externalQuerySeq]);

	useEffect(() => {
		setSearchOrigin(initialOrigin);
	}, [initialOrigin]);

	const originOptions = useMemo<readonly PakkiRadiosOption<PakkiSearchOrigin>[]>(() => [
		{ value: 'combined', label: pakkiI18n.ts.all },
		{ value: 'local', label: pakkiI18n.ts.local },
		{ value: 'remote', label: pakkiI18n.ts.remote },
	], []);

	const executeSearch = useCallback((query: string, origin: PakkiSearchOrigin, syncUrl: boolean) => {
		const nextRunId = ++runIdRef.current;
		setCommitted({ query, origin, runId: nextRunId });
		if (syncUrl) {
			onSyncUrl({ tab: 'user', query, origin });
		}
	}, [onSyncUrl]);

	useEffect(() => {
		if (lastAutoExternalSeqRef.current === externalQuerySeq) return;
		lastAutoExternalSeqRef.current = externalQuerySeq;
		const trimmed = externalQuery.trim();
		if (trimmed.length > 0) executeSearch(trimmed, searchOrigin, false);
	}, [executeSearch, externalQuery, externalQuerySeq, searchOrigin]);

	const paginator = usePakkiPaginator<Misskey.entities.UserDetailed>({
		endpoint: 'users/search',
		initialLimit: 10,
		offsetMode: true,
		enabled: committed != null,
		reloadKey: committed ? `user-search-${committed.runId}` : 'idle',
		params: committed
			? { query: committed.query, origin: federation === 'none' ? 'local' : committed.origin, cardOnly: true }
			: {},
	});

	const handleSearchSubmit = useCallback(async (overrideOrigin?: PakkiSearchOrigin) => {
		const trimmed = searchQuery.trim();
		if (!trimmed) return;
		if (await handleQueryShortcutSubmit(trimmed, 'user', bridge)) return;
		executeSearch(trimmed, overrideOrigin ?? searchOrigin, true);
	}, [bridge, executeSearch, searchOrigin, searchQuery]);

	return h('div', { className: '_gaps', 'data-pakki-search-panel': 'user' },
		h('div', { className: '_gaps' },
			...SearchQueryBox({
				value: searchQuery,
				tab: 'user',
				bridge,
				onChange: (next) => {
					setSearchQuery(next);
					onQueryChange(next);
				},
				onSubmit: () => void handleSearchSubmit(),
			}),
			federation !== 'none' && h(PakkiRadios<PakkiSearchOrigin>, {
				value: searchOrigin,
				options: originOptions,
				onChange: (nextOrigin) => {
					setSearchOrigin(nextOrigin);
					void handleSearchSubmit(nextOrigin);
				},
			}),
			h(PakkiButton, {
				large: true,
				primary: true,
				gradate: true,
				rounded: true,
				className: styles.searchSubmitButton,
				onClick: () => void handleSearchSubmit(),
			}, pakkiI18n.ts.search),
		),
		committed != null && h(PakkiFolder, { defaultOpen: true, label: pakkiI18n.ts.searchResult },
			h(PakkiUserList<Misskey.entities.UserDetailed>, { key: `searchUsers:${committed.runId}`, paginator }),
		),
	);
}

export function PakkiSearchPage({
	query: propQuery,
	userId: propUserId,
	username: propUsername,
	host: propHost,
	type: propType,
	tab: propTab,
	origin: propOrigin,
	ignoreNotesSearchAvailable = false,
	onTabChange,
}: PakkiSearchPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();

	const urlRouteParams = useMemo(() => {
		if (!snapshot?.fullPath || stripQueryAndHash(snapshot.fullPath) !== '/search') return null;
		const qs = parsePakkiRouteContext(snapshot.fullPath).query;
		return {
			query: qs.get('q'),
			tab: qs.get('tab') ?? qs.get('type'),
			userId: qs.get('userId') ?? undefined,
			username: qs.get('username') ?? undefined,
			host: qs.get('host') ?? undefined,
			origin: qs.get('origin'),
		};
	}, [snapshot?.fullPath]);

	const initialTab = normalizeSearchTab(propTab ?? propType ?? urlRouteParams?.tab);
	const resolvedOrigin = normalizeSearchOrigin(propOrigin ?? urlRouteParams?.origin);
	const resolvedQuery = propQuery ?? urlRouteParams?.query ?? '';
	const resolvedUserId = propUserId ?? urlRouteParams?.userId;
	const resolvedUsername = propUsername ?? urlRouteParams?.username;
	const resolvedHost = propHost !== undefined ? propHost : urlRouteParams?.host;

	const [internalTab, setInternalTab] = useState<PakkiSearchTab>(initialTab);
	const [externalQueryState, setExternalQueryState] = useState({ query: resolvedQuery, seq: 0 });
	const lastSelfNavigatedPathRef = useRef<string | null>(null);
	const prevExternalQueryRef = useRef(resolvedQuery);
	const latestDraftQueryRef = useRef(resolvedQuery);

	const activeTab = propTab ?? propType ?? internalTab;

	useEffect(() => {
		if (propQuery !== undefined && propQuery !== prevExternalQueryRef.current) {
			prevExternalQueryRef.current = propQuery;
			latestDraftQueryRef.current = propQuery;
			setExternalQueryState((prev) => ({ query: propQuery, seq: prev.seq + 1 }));
		}
	}, [propQuery]);

	useEffect(() => {
		if (!snapshot?.fullPath || stripQueryAndHash(snapshot.fullPath) !== '/search') return;
		if (snapshot.fullPath === lastSelfNavigatedPathRef.current) {
			lastSelfNavigatedPathRef.current = null;
			return;
		}
		if (propTab === undefined && propType === undefined && urlRouteParams?.tab != null) {
			const nextTab = normalizeSearchTab(urlRouteParams.tab);
			setInternalTab((prev) => (prev === nextTab ? prev : nextTab));
		}
		if (propQuery === undefined && urlRouteParams?.query != null && urlRouteParams.query !== prevExternalQueryRef.current) {
			prevExternalQueryRef.current = urlRouteParams.query;
			latestDraftQueryRef.current = urlRouteParams.query;
			setExternalQueryState((prev) => ({ query: urlRouteParams.query ?? '', seq: prev.seq + 1 }));
		}
	}, [propQuery, propTab, propType, snapshot?.fullPath, urlRouteParams?.query, urlRouteParams?.tab]);

	const handleDraftQueryChange = useCallback((nextQuery: string) => {
		latestDraftQueryRef.current = nextQuery;
	}, []);

	const syncSearchUrl = useCallback((payload: SearchUrlSyncPayload) => {
		if (!snapshot || stripQueryAndHash(snapshot.fullPath) !== '/search') return;
		const params = new URLSearchParams(parsePakkiRouteContext(snapshot.fullPath).query);
		params.delete('type');
		params.set('tab', payload.tab);
		const trimmed = payload.query.trim();
		if (trimmed) params.set('q', trimmed);
		else params.delete('q');
		if (payload.tab === 'user' && payload.origin && payload.origin !== 'combined') params.set('origin', payload.origin);
		else params.delete('origin');
		if (payload.tab === 'note' && payload.host) params.set('host', payload.host);
		else params.delete('host');
		if (payload.tab === 'note' && payload.userId) params.set('userId', payload.userId);
		else params.delete('userId');

		const qs = params.toString();
		const nextPath = qs ? `/search?${qs}` : '/search';
		if (nextPath !== snapshot.fullPath) {
			lastSelfNavigatedPathRef.current = nextPath;
			prevExternalQueryRef.current = trimmed;
			bridge?.actions.navigate(nextPath, { mode: 'replace' });
		}
	}, [bridge, snapshot]);

	const handleTabChange = useCallback((nextRaw: string) => {
		const nextTab = normalizeSearchTab(nextRaw);
		if (propTab === undefined && propType === undefined) setInternalTab(nextTab);
		onTabChange?.(nextTab);
		const preservedQuery = latestDraftQueryRef.current;
		if (preservedQuery !== externalQueryState.query) {
			setExternalQueryState((prev) => ({ query: preservedQuery, seq: prev.seq + 1 }));
		}
		syncSearchUrl({ tab: nextTab, query: preservedQuery, origin: resolvedOrigin });
	}, [externalQueryState.query, onTabChange, propTab, propType, resolvedOrigin, syncSearchUrl]);

	const metadata = useMemo(() => ({ title: pakkiI18n.ts.search, icon: 'ti ti-search' }), []);
	usePakkiPageMetadata(metadata);

	const headerTabs = useMemo<readonly PakkiTab<PakkiSearchTab>[]>(() => [
		{ key: 'note', title: pakkiI18n.ts.notes, icon: 'ti ti-pencil' },
		{ key: 'user', title: pakkiI18n.ts.users, icon: 'ti ti-users' },
	], []);

	const notesSearchAvailable = (snapshot?.notesSearchAvailable ?? true) || ignoreNotesSearchAvailable;
	const usersSearchAvailable = snapshot?.usersSearchAvailable ?? true;

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: headerTabs,
		tab: activeTab,
		actions: [],
		swipable: true,
		onTabChange: handleTabChange,
	},
	h('div', { className: '_spacer', style: { ['--MI_SPACER-w' as string]: '800px' } },
		activeTab === 'note'
			? notesSearchAvailable
				? h(SearchNotePanel, {
					initialQuery: externalQueryState.query,
					externalQuery: externalQueryState.query,
					externalQuerySeq: externalQueryState.seq,
					userId: resolvedUserId,
					username: resolvedUsername,
					host: resolvedHost,
					onQueryChange: handleDraftQueryChange,
					onSyncUrl: syncSearchUrl,
				})
				: h(PakkiInfo, { warn: true }, pakkiI18n.ts.notesSearchNotAvailable)
			: usersSearchAvailable
				? h(SearchUserPanel, {
					initialQuery: externalQueryState.query,
					externalQuery: externalQueryState.query,
					externalQuerySeq: externalQueryState.seq,
					initialOrigin: resolvedOrigin,
					onQueryChange: handleDraftQueryChange,
					onSyncUrl: syncSearchUrl,
				})
				: h(PakkiInfo, { warn: true }, pakkiI18n.ts.usersSearchNotAvailable),
	),
	);
}
