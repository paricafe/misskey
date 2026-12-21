/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { host as configHost } from '@@/js/config.js';
import { dateTimeFormat } from '@@/js/intl-const.js';
import { pakkiApi } from '../../core/api-client.js';
import {
	getPakkiNote,
	ingestPakkiNotes,
	isPakkiNoteDeleted,
	subscribePakkiNoteDeleted,
	usePakkiNote,
} from '../../core/entity-store.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { getPakkiAppearNote } from '../../note/pakki-note-actions.js';
import { handleExternalLinkClick } from '../../overlays/PakkiExternalLink.js';
import { PakkiSystemIcon } from '../../overlays/PakkiSystemIcon.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { getPakkiDiscussionPreview, usePakkiNoteMotion } from '../../ui/pakki-note-motion.js';
import { PakkiNotesTimeline } from '../shared/PakkiNotesTimeline.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { usePakkiPaginator } from '../shared/use-pakki-paginator.js';
import {
	PakkiNoteClipPreview,
	PakkiNoteDetailed,
	orderPakkiConversationChronological,
	resolvePakkiNoteDetailedTab,
} from './PakkiNoteDetailed.js';
import styles from './pakki-note-page.module.scss';
import type { PakkiNoteDetailedTab } from './PakkiNoteDetailed.js';
import type { PakkiPageMetadata } from '../../ui/PakkiPageHeader.js';
import type * as Misskey from 'misskey-js';
import type { CSSProperties } from 'react';

export type PakkiNotePageProps = {
	noteId: string;
	initialTab?: string;
	mock?: boolean;
	className?: string;
	style?: CSSProperties;
};

type NoteLoadErrorKind = 'notFound' | 'error' | null;

const SIGNIN_REQUIRED_BY_AUTHOR_ID = 'fbcc002d-37d9-4944-a6b0-d9e29f2d33ab';
const SIGNIN_REQUIRED_BY_SERVER_ID = '145f88d2-b03d-4087-8143-a78928883c4b';
const NO_SUCH_NOTE_IDS = new Set([
	'24fcbfc6-2e37-42b6-8388-c29b3861a08d',
]);

function isMissingNoteError(err: unknown): boolean {
	if (err instanceof Error && /\b404\b/.test(err.message)) {
		return true;
	}
	if (!err || typeof err !== 'object') return false;
	const candidate = err as {
		id?: unknown;
		code?: unknown;
		status?: unknown;
		statusCode?: unknown;
		httpStatusCode?: unknown;
		info?: { id?: unknown; code?: unknown };
	};
	const id = typeof candidate.id === 'string'
		? candidate.id
		: typeof candidate.info?.id === 'string'
			? candidate.info.id
			: null;
	const code = typeof candidate.code === 'string'
		? candidate.code
		: typeof candidate.info?.code === 'string'
			? candidate.info.code
			: null;

	if (code === 'NO_SUCH_NOTE') return true;
	if (id && (NO_SUCH_NOTE_IDS.has(id) || id.startsWith('b2a9d221-'))) return true;
	if (candidate.status === 404 || candidate.statusCode === 404 || candidate.httpStatusCode === 404) return true;
	return false;
}

function getApiErrorId(err: unknown): string | null {
	if (!err || typeof err !== 'object') return null;
	const candidate = err as { id?: unknown; info?: { id?: unknown } };
	if (typeof candidate.id === 'string') return candidate.id;
	if (typeof candidate.info?.id === 'string') return candidate.info.id;
	return null;
}

function isDefinitiveNoteAccessError(err: unknown): boolean {
	if (isMissingNoteError(err)) return true;
	const errId = getApiErrorId(err);
	if (errId === SIGNIN_REQUIRED_BY_AUTHOR_ID || errId === SIGNIN_REQUIRED_BY_SERVER_ID) return true;
	if (!err || typeof err !== 'object') return false;
	const candidate = err as {
		code?: unknown;
		status?: unknown;
		statusCode?: unknown;
		httpStatusCode?: unknown;
		info?: { code?: unknown; httpStatusCode?: unknown };
	};
	const code = typeof candidate.code === 'string'
		? candidate.code
		: typeof candidate.info?.code === 'string'
			? candidate.info.code
			: null;
	const rawStatus = candidate.httpStatusCode ?? candidate.statusCode ?? candidate.status ?? candidate.info?.httpStatusCode;
	if (rawStatus === 401 || rawStatus === 403 || rawStatus === 404) return true;
	return code === 'CONTENT_RESTRICTED_BY_USER'
		|| code === 'CONTENT_RESTRICTED_BY_SERVER'
		|| code === 'ACCESS_DENIED'
		|| code === 'PERMISSION_DENIED'
		|| code === 'AUTHENTICATION_FAILED';
}

function shouldFetchClips(appearNote: Misskey.entities.Note, activeTab: PakkiNoteDetailedTab): boolean {
	if (activeTab === 'clips') return true;
	if (appearNote.clippedCount == null || appearNote.clippedCount > 0) return true;
	const createdMs = new Date(appearNote.createdAt).getTime();
	return Number.isFinite(createdMs) && createdMs < new Date('2023-10-01').getTime();
}

export function PakkiNotePage(props: PakkiNotePageProps) {
	return h(PakkiNotePageInner, {
		key: props.noteId,
		...props,
	});
}

function PakkiNotePageInner({
	noteId,
	initialTab,
	mock = false,
	className,
	style,
}: PakkiNotePageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();

	const resolvedInitialTab = resolvePakkiNoteDetailedTab(initialTab);
	const [activeTab, setActiveTab] = useState<PakkiNoteDetailedTab>(resolvedInitialTab);

	useEffect(() => {
		setActiveTab(resolvePakkiNoteDetailedTab(initialTab));
	}, [initialTab]);

	const [initialServerNote] = useState<Misskey.entities.Note | null>(() => {
		if (mock) return null;
		const ctxNote = bridge?.actions.getServerContextNote?.(noteId) ?? null;
		return ctxNote && ctxNote.id === noteId ? ctxNote : null;
	});

	const [fetchedNote, setFetchedNote] = useState<Misskey.entities.Note | null>(initialServerNote);
	const [clips, setClips] = useState<Misskey.entities.Clip[] | undefined>(undefined);
	const [conversation, setConversation] = useState<Misskey.entities.Note[] | undefined>(undefined);
	const [showPrev, setShowPrev] = useState<'user' | 'channel' | false>(false);
	const [showNext, setShowNext] = useState<'user' | 'channel' | false>(false);
	const [errorKind, setErrorKind] = useState<NoteLoadErrorKind>(null);
	const [cacheBlocked, setCacheBlocked] = useState(false);
	const [deleted, setDeleted] = useState(() => isPakkiNoteDeleted(noteId));

	const [preview] = useState(() => mock ? null : getPakkiDiscussionPreview(noteId));
	const storeNote = usePakkiNote(noteId, cacheBlocked ? (fetchedNote ?? undefined) : (fetchedNote ?? preview?.note));
	const liveNote = cacheBlocked ? fetchedNote : (storeNote ?? fetchedNote);
	const note = deleted || errorKind != null ? null : liveNote;
	const pageRef = usePakkiNoteMotion(noteId, note, !mock && !deleted, snapshot?.animation !== false, conversation !== undefined);

	const requestGenRef = useRef(0);
	const mountedRef = useRef(true);
	const cacheBlockedRef = useRef(cacheBlocked);
	cacheBlockedRef.current = cacheBlocked;
	const fetchedNoteRef = useRef(fetchedNote);
	fetchedNoteRef.current = fetchedNote;

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			requestGenRef.current += 1;
		};
	}, []);

	useEffect(() => {
		if (initialServerNote) {
			ingestPakkiNotes([initialServerNote]);
		}
	}, [initialServerNote]);

	useEffect(() => {
		const onDeleted = (deletedId: string) => {
			if (deletedId === noteId) {
				setDeleted(true);
			}
		};
		const unsubStore = subscribePakkiNoteDeleted(onDeleted);
		const unsubGlobal = bridge?.actions.subscribeGlobalEvent?.('noteDeleted', onDeleted);
		return () => {
			unsubStore();
			unsubGlobal?.();
		};
	}, [bridge, noteId]);

	const startClipsFetch = useCallback((appearNote: Misskey.entities.Note): {
		shouldClips: boolean;
		promise: Promise<Misskey.entities.Clip[]>;
	} => {
		const shouldClips = shouldFetchClips(appearNote, resolvedInitialTab);
		const promise = shouldClips
			? pakkiApi<Misskey.entities.Clip[]>('notes/clips', { noteId: appearNote.id })
				.then((res) => (Array.isArray(res) ? res : []))
				.catch(() => [] as Misskey.entities.Clip[])
			: Promise.resolve([] as Misskey.entities.Clip[]);
		return { shouldClips, promise };
	}, [resolvedInitialTab]);

	const startRawConversationFetch = useCallback((appearNote: Misskey.entities.Note): Promise<Misskey.entities.Note[] | null> => {
		return pakkiApi<Misskey.entities.Note[]>('notes/conversation', { noteId: appearNote.id })
			.then((res) => (Array.isArray(res) ? res : []))
			.catch(() => null);
	}, []);

	const fetchClipsAndConversation = useCallback(async (
		targetNote: Misskey.entities.Note,
		gen: number,
		options?: {
			skipConversation?: boolean;
			skipClips?: boolean;
			prefetchedClipsPromise?: Promise<Misskey.entities.Clip[]>;
			prefetchedRawConvPromise?: Promise<Misskey.entities.Note[] | null>;
		},
	): Promise<void> => {
		const appearNote = getPakkiAppearNote(targetNote);
		const clipsPromise = options?.skipClips
			? Promise.resolve<Misskey.entities.Clip[] | undefined>(undefined)
			: (options?.prefetchedClipsPromise ?? startClipsFetch(appearNote).promise);

		const rawConvPromise = options?.skipConversation
			? Promise.resolve<Misskey.entities.Note[] | null | undefined>(undefined)
			: (options?.prefetchedRawConvPromise ?? startRawConversationFetch(appearNote));

		const [nextClips, rawConv] = await Promise.all([clipsPromise, rawConvPromise]);
		if (!mountedRef.current || gen !== requestGenRef.current) return;
		if (nextClips !== undefined) setClips(nextClips);
		if (rawConv !== undefined) {
			if (rawConv) ingestPakkiNotes(rawConv);
			setConversation(orderPakkiConversationChronological(rawConv ?? [], appearNote));
		}
	}, [startClipsFetch, startRawConversationFetch]);

	const loadNote = useCallback(async () => {
		const gen = ++requestGenRef.current;
		setShowPrev(false);
		setShowNext(false);
		setErrorKind(null);
		setDeleted(isPakkiNoteDeleted(noteId));

		if (mock || isPakkiNoteDeleted(noteId)) {
			return;
		}

		let prefetchedAppear: Misskey.entities.Note | null = null;
		let storePrefetch: {
			appearId: string;
			shouldClips: boolean;
			clipsPromise: Promise<Misskey.entities.Clip[]>;
			rawConvPromise: Promise<Misskey.entities.Note[] | null>;
		} | null = null;
		const currentCtxNote = cacheBlockedRef.current ? null : (fetchedNoteRef.current ?? bridge?.actions.getServerContextNote?.(noteId) ?? null);
		if (currentCtxNote && currentCtxNote.id === noteId) {
			ingestPakkiNotes([currentCtxNote]);
			setFetchedNote(currentCtxNote);
			prefetchedAppear = getPakkiAppearNote(currentCtxNote);
			void fetchClipsAndConversation(currentCtxNote, gen);
		} else {
			setFetchedNote(null);
			setClips(undefined);
			setConversation(undefined);
			const cachedStoreNote = cacheBlockedRef.current ? null : (getPakkiNote(noteId) ?? null);
			if (cachedStoreNote && cachedStoreNote.id === noteId) {
				const cachedAppear = getPakkiAppearNote(cachedStoreNote);
				const clipsTask = startClipsFetch(cachedAppear);
				storePrefetch = {
					appearId: cachedAppear.id,
					shouldClips: clipsTask.shouldClips,
					clipsPromise: clipsTask.promise,
					rawConvPromise: startRawConversationFetch(cachedAppear),
				};
			}
		}

		try {
			const res = await pakkiApi<Misskey.entities.Note>('notes/show', { noteId });
			if (!mountedRef.current || gen !== requestGenRef.current) return;
			ingestPakkiNotes([res]);
			cacheBlockedRef.current = false;
			setCacheBlocked(false);
			setFetchedNote(res);
			setErrorKind(null);
			const nextAppear = getPakkiAppearNote(res);
			const sameAppear = prefetchedAppear != null && prefetchedAppear.id === nextAppear.id;
			const clipsAlreadyAttempted = prefetchedAppear != null
				&& prefetchedAppear.id === nextAppear.id
				&& shouldFetchClips(prefetchedAppear, resolvedInitialTab) === shouldFetchClips(nextAppear, resolvedInitialTab);
			const canReuseStoreConv = storePrefetch != null && storePrefetch.appearId === nextAppear.id;
			const canReuseStoreClips = canReuseStoreConv
				&& storePrefetch != null
				&& storePrefetch.shouldClips === shouldFetchClips(nextAppear, resolvedInitialTab);
			await fetchClipsAndConversation(res, gen, {
				skipConversation: sameAppear,
				skipClips: clipsAlreadyAttempted,
				prefetchedClipsPromise: canReuseStoreClips ? storePrefetch?.clipsPromise : undefined,
				prefetchedRawConvPromise: canReuseStoreConv ? storePrefetch?.rawConvPromise : undefined,
			});
		} catch (err) {
			if (!mountedRef.current || gen !== requestGenRef.current) return;
			const definitive = isDefinitiveNoteAccessError(err);
			if (!definitive && !cacheBlockedRef.current && (fetchedNoteRef.current?.id === noteId || getPakkiNote(noteId) != null || preview?.note != null)) {
				return;
			}
			const nextErrorKind: NoteLoadErrorKind = isMissingNoteError(err) ? 'notFound' : 'error';
			if (definitive) {
				cacheBlockedRef.current = true;
				setCacheBlocked(true);
				setFetchedNote(null);
				setClips(undefined);
				setConversation(undefined);
			}
			setErrorKind(nextErrorKind);
			const errId = getApiErrorId(err);
			if (errId === SIGNIN_REQUIRED_BY_AUTHOR_ID || errId === SIGNIN_REQUIRED_BY_SERVER_ID) {
				const remoteHost = snapshot?.localHost ?? configHost;
				const loggedIn = await bridge?.actions.openPleaseLogin?.({
					path: '/',
					message: errId === SIGNIN_REQUIRED_BY_AUTHOR_ID
						? pakkiI18n.ts.thisContentsAreMarkedAsSigninRequiredByAuthor
						: pakkiI18n.ts.signinOrContinueOnRemote,
					openOnRemote: {
						type: 'lookup',
						url: `https://${remoteHost}/notes/${noteId}`,
					},
				});
				if (!mountedRef.current || gen !== requestGenRef.current) return;
				if (loggedIn) {
					void loadNote();
					return;
				}
			}
		}
	}, [bridge, fetchClipsAndConversation, mock, noteId, preview?.note, resolvedInitialTab, snapshot?.localHost, startClipsFetch, startRawConversationFetch]);

	useEffect(() => {
		void loadNote();
	}, [loadNote]);

	const prevUserPaginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: 'users/notes',
		initialLimit: 10,
		initialId: noteId,
		params: () => (note ? { userId: note.userId, excludeDirectMessages: true } : {}),
		reloadKey: `${noteId}:${note?.userId ?? ''}`,
		enabled: !mock && showPrev === 'user' && note != null,
	});

	const nextUserPaginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: 'users/notes',
		initialLimit: 10,
		initialId: noteId,
		initialDirection: 'newer',
		params: () => (note ? { userId: note.userId, excludeDirectMessages: true } : {}),
		reloadKey: `${noteId}:${note?.userId ?? ''}`,
		enabled: !mock && showNext === 'user' && note != null,
	});

	const prevChannelPaginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: 'channels/timeline',
		initialLimit: 10,
		initialId: noteId,
		params: () => (note?.channelId != null ? { channelId: note.channelId } : {}),
		reloadKey: `${noteId}:${note?.channelId ?? ''}`,
		enabled: !mock && showPrev === 'channel' && note?.channelId != null,
	});

	const nextChannelPaginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: 'channels/timeline',
		initialLimit: 10,
		initialId: noteId,
		initialDirection: 'newer',
		params: () => (note?.channelId != null ? { channelId: note.channelId } : {}),
		reloadKey: `${noteId}:${note?.channelId ?? ''}`,
		enabled: !mock && showNext === 'channel' && note?.channelId != null,
	});

	const pageTitle = useMemo(() => {
		if (note) {
			return pakkiI18n.tsx.noteOf({ user: note.user.name || note.user.username });
		}
		if (errorKind === 'notFound') return pakkiI18n.ts.notFound;
		return pakkiI18n.ts.note;
	}, [errorKind, note]);

	const pageSubtitle = useMemo(() => {
		if (!note) return undefined;
		return dateTimeFormat.format(new Date(note.createdAt));
	}, [note]);

	usePakkiPageMetadata({
		title: pageTitle,
		subtitle: pageSubtitle,
		icon: 'ti ti-note',
	}, [pageSubtitle, pageTitle]);

	const headerMetadata = useMemo<PakkiPageMetadata>(() => (
		note
			? {
				title: pageTitle,
				subtitle: pageSubtitle,
				avatar: note.user,
			}
			: {
				title: pageTitle,
				icon: 'ti ti-note',
			}
	), [note, pageSubtitle, pageTitle]);

	const renderBody = () => {
		if (deleted) {
			return h('div', { 'data-pakki-note-deleted': 'true' },
				h(PakkiResult, {
					type: 'notFound',
					text: pakkiI18n.ts.deletedNote,
				}),
			);
		}

		if (note) {
			const remoteHref = note.url ?? note.uri ?? undefined;
			return h('div', null,
				showNext && h('div', { className: '_margin' },
					h(PakkiNotesTimeline, {
						direction: 'up',
						withControl: false,
						pullToRefresh: false,
						paginator: showNext === 'channel' ? nextChannelPaginator : nextUserPaginator,
						noGap: true,
						forceDisableInfiniteScroll: true,
					}),
				),
				h('div', { className: '_margin' },
					!showNext && h('div', { className: cx('_buttons', styles.loadNext) },
						note.channelId && h(PakkiButton, {
							rounded: true,
							className: styles.loadButton,
							dataTestId: 'note-load-next-channel',
							onClick: () => setShowNext('channel'),
						}, h('i', { className: 'ti ti-chevron-up' }), ' ', h('i', { className: 'ti ti-device-tv' })),
						h(PakkiButton, {
							rounded: true,
							className: styles.loadButton,
							dataTestId: 'note-load-next-user',
							onClick: () => setShowNext('user'),
						}, h('i', { className: 'ti ti-chevron-up' }), ' ', h('i', { className: 'ti ti-user' })),
					),
					h('div', { className: '_margin _gaps_s' },
						note.user.host != null && h('div', {
							className: styles.remoteCaution,
							'data-pakki-remote-caution': 'true',
						},
						h(PakkiSystemIcon, { type: 'warn', inline: true, style: { marginRight: '8px' } }),
						pakkiI18n.ts.remoteUserCaution,
						remoteHref && h('a', {
							className: cx(styles.remoteCautionLink, '_pakkiExternalLink'),
							href: remoteHref,
							onClick: handleExternalLinkClick,
							rel: 'nofollow noopener noreferrer',
							target: '_blank',
						}, pakkiI18n.ts.showOnRemote, ' ', h('i', { className: 'ti ti-external-link', 'aria-hidden': true })),
						),
						h(PakkiNoteDetailed, {
							note,
							initialTab,
							clips,
							clipsLoading: !mock && clips === undefined,
							conversation: conversation ?? preview?.ancestors,
							skipAutoConversation: !mock && conversation === undefined,
							mock,
							className: styles.pageNote,
							onTabChange: setActiveTab,
						}),
					),
					clips && clips.length > 0 && activeTab !== 'clips' && h('div', {
						className: '_margin',
						'data-pakki-note-clips-section': 'true',
					},
					h('div', { className: styles.clipsHeading }, pakkiI18n.ts.clip),
					h('div', { className: '_gaps' },
						clips.map((item) => h(PakkiNoteClipPreview, {
							key: item.id,
							clip: item,
						})),
					),
					),
					!showPrev && h('div', { className: cx('_buttons', styles.loadPrev) },
						note.channelId && h(PakkiButton, {
							rounded: true,
							className: styles.loadButton,
							dataTestId: 'note-load-prev-channel',
							onClick: () => setShowPrev('channel'),
						}, h('i', { className: 'ti ti-chevron-down' }), ' ', h('i', { className: 'ti ti-device-tv' })),
						h(PakkiButton, {
							rounded: true,
							className: styles.loadButton,
							dataTestId: 'note-load-prev-user',
							onClick: () => setShowPrev('user'),
						}, h('i', { className: 'ti ti-chevron-down' }), ' ', h('i', { className: 'ti ti-user' })),
					),
				),
				showPrev && h('div', { className: '_margin' },
					h(PakkiNotesTimeline, {
						withControl: false,
						pullToRefresh: false,
						paginator: showPrev === 'channel' ? prevChannelPaginator : prevUserPaginator,
						noGap: true,
					}),
				),
			);
		}

		if (errorKind === 'notFound') {
			return h(PakkiResult, { type: 'notFound' });
		}

		if (errorKind === 'error') {
			return h(PakkiResult, { type: 'error' },
				h(PakkiButton, {
					rounded: true,
					primary: true,
					inline: true,
					onClick: () => { void loadNote(); },
				}, pakkiI18n.ts.retry),
			);
		}

		return h(PakkiLoading);
	};

	return h(PakkiPageWithHeader, {
		metadata: headerMetadata,
		actions: [],
		tabs: [],
		className,
		style,
	},
	h('div', {
		ref: pageRef,
		className: cx('_spacer', styles.spacer),
		'data-pakki-note-page': noteId,
	}, renderBody()),
	);
}
