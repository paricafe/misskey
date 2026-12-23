/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as mfm from 'mfm-js';
import { createSubmissionIdempotencyTracker, isIdempotencyKeyTerminalError } from '@@/js/network.js';
import { pakkiApi } from '../core/api-client.js';
import type { SubmissionIdempotencyTracker } from '@@/js/network.js';
import type { PakkiApiRequestOptions } from '../core/api-client.js';
import { getPakkiChannelMuted, ingestPakkiNotes, setPakkiChannelMuted } from '../core/entity-store.js';
import { pakkiI18n } from '../core/runtime.js';
import { pakkiStorage } from '../core/storage.js';
import { pakkiPlayRippleEffect } from '../emoji/emoji-picker-controller.js';
import { pakkiActions, pakkiAlert, pakkiConfirm } from '../overlays/PakkiOverlayHost.js';
import { recordPakkiHashtagHistory } from './autocomplete.js';
import { extractPostFormMentions, isAnnoyingMfmText } from './composer-context.js';
import type { PakkiUploadItem, PakkiUploaderController } from '../drive/drive-types.js';
import type { PakkiComposeDraft, PakkiNoteVisibility } from '../core/types.js';
import type * as Misskey from 'misskey-js';
import type {
	ClipboardEvent as ReactClipboardEvent,
	DragEvent as ReactDragEvent,
	MouseEvent as ReactMouseEvent,
} from 'react';
import type {
	PakkiPostFormAccount,
	PakkiPostFormChannel,
	PakkiPostFormProps,
	PakkiPostFormRuntime,
	PakkiPostFormUser,
} from './composer-context.js';
import type { PakkiPollEditorValue } from './PakkiPollEditor.js';

export type PakkiPostFormLiveState = PakkiComposeDraft & {
	canPost: boolean;
	draftKey: string;
};

export function formatPastedFileTimestamp(date: Date, num: number): string {
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())} [${num}]`;
}

function formatPollEditorMinuteTimestamp(ms: number): number | null {
	const pad = (n: number) => String(n).padStart(2, '0');
	const date = new Date(ms);
	const dateStr = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
	const timeStr = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
	const ts = new Date(`${dateStr}T${timeStr}`).getTime();
	if (Number.isFinite(ts)) return ts;
	const fallback = new Date(`${dateStr} ${timeStr}`).getTime();
	return Number.isFinite(fallback) ? fallback : null;
}

export function resolveEditedPostFormPollState(
	currentPoll: PakkiPollEditorValue | null | undefined,
	initialPoll: Misskey.entities.Note['poll'] | undefined,
): {
	changed: boolean;
	resetVotes: boolean;
	payload?: {
		choices: string[];
		multiple: boolean;
		expiresAt: number | null;
		expiredAfter?: number;
	};
} {
	if (!currentPoll || !initialPoll) return { changed: false, resetVotes: false };
	const initialChoices = initialPoll.choices.map((c) => c.text);
	const choicesChanged = initialChoices.length !== currentPoll.choices.length
		|| initialChoices.some((c, idx) => c !== currentPoll.choices[idx]);
	const multipleChanged = initialPoll.multiple !== currentPoll.multiple;
	const initialRawExpiresAt = initialPoll.expiresAt ? new Date(initialPoll.expiresAt).getTime() : null;
	const initialEditorExpiresAt = initialRawExpiresAt != null && Number.isFinite(initialRawExpiresAt)
		? formatPollEditorMinuteTimestamp(initialRawExpiresAt)
		: null;
	const usingAfter = typeof currentPoll.expiredAfter === 'number' && Number.isFinite(currentPoll.expiredAfter);
	const deadlineUnchanged = !usingAfter && (
		currentPoll.expiresAt === initialRawExpiresAt
		|| (initialRawExpiresAt != null && currentPoll.expiresAt === initialEditorExpiresAt)
	);
	const resetVotes = choicesChanged || multipleChanged;
	const changed = resetVotes || !deadlineUnchanged;
	if (!changed) return { changed: false, resetVotes: false };
	const effectiveExpiresAt = usingAfter
		? null
		: (deadlineUnchanged ? initialRawExpiresAt : (currentPoll.expiresAt ?? null));
	return {
		changed: true,
		resetVotes,
		payload: {
			choices: [...currentPoll.choices],
			multiple: currentPoll.multiple,
			expiresAt: effectiveExpiresAt,
			...(usingAfter ? { expiredAfter: currentPoll.expiredAfter! } : {}),
		},
	};
}

function callPostFormApi<T>(
	endpoint: string,
	params: Record<string, unknown>,
	tokenOverride?: string | null,
	options?: PakkiApiRequestOptions,
): Promise<T> {
	if (options !== undefined) {
		return pakkiApi<T>(endpoint, params, undefined, tokenOverride, options);
	}
	return tokenOverride
		? pakkiApi<T>(endpoint, params, undefined, tokenOverride)
		: pakkiApi<T>(endpoint, params);
}

export function mergeUploadedFiles(
	stateFiles: readonly Misskey.entities.DriveFile[],
	liveItems: readonly PakkiUploadItem[],
): Misskey.entities.DriveFile[] {
	const existingIds = new Set(stateFiles.map((f) => f.id));
	const files = [...stateFiles];
	for (const { uploaded } of liveItems) {
		if (uploaded == null || existingIds.has(uploaded.id)) continue;
		existingIds.add(uploaded.id);
		files.push(uploaded);
	}
	return files;
}

export async function savePostFormServerDraft(
	state: PakkiPostFormLiveState,
	opts: {
		isActuallyScheduled?: boolean;
		onCreatedId?: (id: string) => void;
	} = {},
): Promise<void> {
	const endpoint = state.serverDraftId == null ? 'notes/drafts/create' : 'notes/drafts/update';
	const res = await callPostFormApi<Misskey.entities.NotesDraftsCreateResponse | Misskey.entities.NotesDraftsUpdateResponse>(endpoint, {
		...(state.serverDraftId == null ? {} : { draftId: state.serverDraftId }),
		text: state.text,
		cw: state.useCw ? state.cw || null : null,
		visibility: state.visibility,
		localOnly: state.localOnly,
		hashtag: state.withHashtags ? state.hashtags : '',
		fileIds: state.files.map((f) => f.id),
		poll: state.poll,
		visibleUserIds: state.visibleUsers.map((u) => u.id),
		renoteId: state.renoteTargetNote ? state.renoteTargetNote.id : state.quoteId ? state.quoteId : null,
		replyId: state.replyTargetNote ? state.replyTargetNote.id : null,
		channelId: state.targetChannel ? state.targetChannel.id : null,
		reactionAcceptance: state.reactionAcceptance,
		scheduledAt: state.scheduledAt,
		isActuallyScheduled: opts.isActuallyScheduled ?? false,
	}, state.postAccount?.token);
	const draft = 'createdDraft' in res ? res.createdDraft : res.updatedDraft;
	opts.onCreatedId?.(draft.id);
}

export async function executePostFormSubmit(params: {
	ev?: ReactMouseEvent<HTMLButtonElement>;
	useAnimation: boolean;
	mock: boolean;
	updateMode: boolean;
	freezeAfterPosted: boolean;
	initialNote?: Misskey.entities.Note;
	runtime: PakkiPostFormRuntime;
	uploader: PakkiUploaderController;
	getLatestState: () => PakkiPostFormLiveState;
	setVisibility: (next: PakkiNoteVisibility) => void;
	setServerDraftId: (id: string | null) => void;
	setPosting: (next: boolean) => void;
	setPosted: (next: boolean) => void;
	setPostAccount: (acc: PakkiPostFormAccount | null) => void;
	setRecentHashtags: (tags: string[]) => void;
	clear: () => void;
	deleteDraft: () => void;
	onPosted?: (note?: Misskey.entities.Note) => void;
	idempotencyTracker?: SubmissionIdempotencyTracker;
	pendingFileComments?: ReadonlyMap<string, string | null>;
	pendingFileSensitives?: ReadonlyMap<string, boolean>;
}): Promise<void> {
	const {
		ev,
		useAnimation,
		mock,
		updateMode,
		freezeAfterPosted,
		initialNote,
		runtime,
		uploader,
		getLatestState,
		setVisibility,
		setServerDraftId,
		setPosting,
		setPosted,
		setPostAccount,
		setRecentHashtags,
		clear,
		deleteDraft,
		onPosted,
		idempotencyTracker,
		pendingFileComments,
		pendingFileSensitives,
	} = params;

	const s = getLatestState();
	if (!s.canPost) return;

	if (ev && useAnimation) {
		const el = ev.currentTarget;
		const rect = el.getBoundingClientRect();
		const x = rect.left + (el.offsetWidth / 2);
		const y = rect.top + (el.offsetHeight / 2);
		pakkiPlayRippleEffect(x, y);
	}

	const getLiveUploadItems = () => (uploader.getItems ? uploader.getItems() : uploader.items);

	const uploadPendingFiles = async (): Promise<boolean> => {
		await uploader.upload();
		return !getLiveUploadItems().some((i) => i.uploaded == null);
	};

	if (mock) return;

	if (s.scheduledAt != null) {
		setPosting(true);
		try {
			if (getLiveUploadItems().some((x) => x.uploaded == null) && !await uploadPendingFiles()) return;
			const latestScheduled = getLatestState();
			const files = mergeUploadedFiles(latestScheduled.files, getLiveUploadItems());
			await savePostFormServerDraft({ ...latestScheduled, files }, { isActuallyScheduled: true });
		} catch (err) {
			await showPostFormError(err);
			return;
		} finally {
			setPosting(false);
		}
		deleteDraft();
		setServerDraftId(null);
		setPostAccount(null);
		if (freezeAfterPosted) setPosted(true);
		else clear();
		onPosted?.();
		return;
	}

	let finalVisibility = s.visibility;
	if (updateMode && initialNote && finalVisibility !== initialNote.visibility && !s.localOnly) {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.narrowVisibilityConfirmWarn,
		});
		if (canceled) return;
	}
	if (updateMode && initialNote?.poll) {
		const editedPollCheck = resolveEditedPostFormPollState(s.poll, initialNote.poll);
		const existingTotalVotes = initialNote.poll.choices.reduce((acc, c) => acc + (c.votes ?? 0), 0);
		if (editedPollCheck.resetVotes && existingTotalVotes > 0) {
			const { canceled } = await pakkiConfirm({
				type: 'warning',
				text: pakkiI18n.ts.editPollResetVotesConfirmWarn,
			});
			if (canceled) return;
		}
	}
	if (!updateMode && finalVisibility === 'public' && (
		(s.useCw && s.cw != null && s.cw.trim() !== '' && isAnnoyingMfmText(s.cw))
		|| ((!s.useCw || s.cw == null || s.cw.trim() === '') && s.text.trim() !== '' && isAnnoyingMfmText(s.text))
	)) {
		const { canceled, result } = await pakkiActions<'home' | 'cancel' | 'ignore'>({
			type: 'warning',
			text: pakkiI18n.ts.thisPostMayBeAnnoying,
			actions: [
				{ value: 'home', text: pakkiI18n.ts.thisPostMayBeAnnoyingHome, primary: true },
				{ value: 'cancel', text: pakkiI18n.ts.thisPostMayBeAnnoyingCancel },
				{ value: 'ignore', text: pakkiI18n.ts.thisPostMayBeAnnoyingIgnore },
			],
		});
		if (canceled || result === 'cancel') return;
		if (result === 'home') {
			finalVisibility = 'home';
			setVisibility('home');
		}
	}

	if (getLiveUploadItems().some((x) => x.uploaded == null)) {
		const ok = await uploadPendingFiles();
		if (!ok) return;
	}

	const latestAfterUpload = getLatestState();
	const mergedFiles = mergeUploadedFiles(latestAfterUpload.files, getLiveUploadItems());
	let postData: Record<string, unknown> = {
		text: latestAfterUpload.text === '' ? null : latestAfterUpload.text,
		fileIds: mergedFiles.length > 0 ? mergedFiles.map((f) => f.id) : undefined,
		replyId: latestAfterUpload.replyTargetNote ? latestAfterUpload.replyTargetNote.id : undefined,
		renoteId: latestAfterUpload.renoteTargetNote
			? latestAfterUpload.renoteTargetNote.id
			: latestAfterUpload.quoteId
				? latestAfterUpload.quoteId
				: undefined,
		channelId: latestAfterUpload.targetChannel ? latestAfterUpload.targetChannel.id : undefined,
		poll: latestAfterUpload.poll,
		cw: latestAfterUpload.useCw ? (latestAfterUpload.cw ?? '') : null,
		localOnly: finalVisibility === 'specified' ? false : latestAfterUpload.localOnly,
		visibility: finalVisibility,
		visibleUserIds: finalVisibility === 'specified' ? latestAfterUpload.visibleUsers.map((u) => u.id) : undefined,
		reactionAcceptance: latestAfterUpload.reactionAcceptance,
		noteId: updateMode ? initialNote?.id : undefined,
	};

	if (!updateMode && latestAfterUpload.withHashtags && latestAfterUpload.hashtags.trim() !== '') {
		const normalizedTags = latestAfterUpload.hashtags
			.trim()
			.split(' ')
			.filter(Boolean)
			.map((t) => (t.startsWith('#') ? t : `#${t}`))
			.join(' ');
		if (normalizedTags) {
			if (!postData.text) {
				postData.text = normalizedTags;
			} else {
				const lines = String(postData.text).split('\n');
				const lastIdx = lines.length - 1;
				lines[lastIdx] = lines[lastIdx]!.trim() === ''
					? `${lines[lastIdx]}${normalizedTags}`
					: `${lines[lastIdx]} ${normalizedTags}`;
				postData.text = lines.join('\n');
			}
		}
	}

	if (runtime.notePostInterruptors?.length) {
		for (const interruptor of runtime.notePostInterruptors) {
			try {
				postData = await interruptor.handler(structuredClone(postData));
			} catch {
			}
		}
	}

	setPosting(true);
	try {
		const scopeKey = latestAfterUpload.postAccount?.id ?? latestAfterUpload.postAccount?.token ?? runtime.currentUser?.id ?? '';
		const idempotencyKey = !updateMode
			? (idempotencyTracker ?? createSubmissionIdempotencyTracker()).resolveKey('notes/create', postData, scopeKey)
			: undefined;
		const updateFileIds = (postData.fileIds as string[] | undefined) ?? [];
		const updateFileIdSet = new Set(updateFileIds);
		const updateFileComments = pendingFileComments
			? [...pendingFileComments.entries()]
				.filter(([fileId]) => updateFileIdSet.has(fileId))
				.map(([fileId, comment]) => ({ fileId, comment }))
			: [];
		const updateFileSensitives = pendingFileSensitives
			? [...pendingFileSensitives.entries()]
				.filter(([fileId]) => updateFileIdSet.has(fileId))
				.map(([fileId, isSensitive]) => ({ fileId, isSensitive }))
			: [];
		const visibilityNarrowed = updateMode
			&& initialNote != null
			&& postData.visibility !== initialNote.visibility
			&& (postData.visibility === 'public' || postData.visibility === 'home' || postData.visibility === 'followers');
		const editedPoll = updateMode
			? resolveEditedPostFormPollState(postData.poll as PakkiPollEditorValue | null | undefined, initialNote?.poll)
			: { changed: false, resetVotes: false };
		const res = updateMode
			? await callPostFormApi<{ updatedNote: Misskey.entities.Note }>('notes/update', {
				noteId: initialNote!.id,
				text: postData.text,
				cw: postData.cw,
				fileIds: updateFileIds,
				...(visibilityNarrowed ? { visibility: postData.visibility } : {}),
				...(editedPoll.changed && editedPoll.payload ? { poll: editedPoll.payload } : {}),
				...(updateFileComments.length > 0 ? { fileComments: updateFileComments } : {}),
				...(updateFileSensitives.length > 0 ? { fileSensitives: updateFileSensitives } : {}),
			}, latestAfterUpload.postAccount?.token)
			: await callPostFormApi<{ createdNote: Misskey.entities.Note }>(
				'notes/create',
				postData,
				latestAfterUpload.postAccount?.token,
				{ idempotencyKey },
			);
		idempotencyTracker?.reset();

		if (freezeAfterPosted) {
			setPosted(true);
		} else {
			clear();
		}

		if (
			!latestAfterUpload.postAccount
			&& latestAfterUpload.targetChannel
			&& typeof latestAfterUpload.targetChannel.isMuting === 'boolean'
			&& getPakkiChannelMuted(latestAfterUpload.targetChannel.id) === undefined
		) {
			setPakkiChannelMuted(latestAfterUpload.targetChannel.id, latestAfterUpload.targetChannel.isMuting);
		}
		const resultingNote = 'updatedNote' in res ? res.updatedNote : res.createdNote;
		if ('updatedNote' in res) {
			ingestPakkiNotes([res.updatedNote]);
			runtime.onUpdated?.(res.updatedNote);
		} else if ('createdNote' in res) {
			runtime.onPosted?.(res.createdNote);
		}

		deleteDraft();
		if (typeof postData.text === 'string' && postData.text !== '') {
			const parsedTags = mfm.parse(postData.text)
				.filter((n): n is mfm.MfmHashtag => n.type === 'hashtag')
				.map((n) => n.props.hashtag);
			if (parsedTags.length > 0) {
				recordPakkiHashtagHistory(parsedTags);
				setRecentHashtags(pakkiStorage.getJson<string[]>('hashtags') ?? []);
			}
		}
		setPosting(false);
		setPostAccount(null);

		if (!updateMode && latestAfterUpload.serverDraftId != null) {
			void callPostFormApi('notes/drafts/delete', { draftId: latestAfterUpload.serverDraftId }, latestAfterUpload.postAccount?.token).catch(showPostFormError);
		}
		onPosted?.(resultingNote);
	} catch (err) {
		if (isIdempotencyKeyTerminalError(err)) {
			idempotencyTracker?.reset();
		}
		setPosting(false);
		await showPostFormError(err);
	}
}

export async function showPostFormError(err: unknown) {
	const errObj = err as { message?: string; id?: string } | undefined;
	await pakkiAlert({
		type: 'error',
		text: errObj?.message ? `${errObj.message}${errObj.id ? `\n${errObj.id}` : ''}` : pakkiI18n.ts.somethingHappened,
	});
}

export async function handlePostFormPasteEvent(
	ev: ReactClipboardEvent<HTMLElement>,
	opts: {
		mock: boolean;
		updateMode?: boolean;
		localUrl: string;
		hasRenoteOrQuote: boolean;
		uploader: PakkiUploaderController;
		insertIntoTextEditor: (text: string) => void;
		setQuoteId: (id: string | null) => void;
	},
): Promise<void> {
	if (opts.mock || !ev.clipboardData) return;

	const pastedFiles: File[] = [];
	const items = Array.from(ev.clipboardData.items ?? []);
	for (let i = 0; i < items.length; i++) {
		const item = items[i]!;
		if (item.kind === 'file') {
			const file = item.getAsFile();
			if (!file) continue;
			const lio = file.name.lastIndexOf('.');
			const ext = lio >= 0 ? file.name.slice(lio) : '';
			const formattedName = `${formatPastedFileTimestamp(new Date(file.lastModified || Date.now()), i + 1)}${ext}`;
			pastedFiles.push(new File([file], formattedName, { type: file.type }));
		}
	}
	if (pastedFiles.length > 0) {
		ev.preventDefault();
		opts.uploader.addFiles(pastedFiles);
		return;
	}

	const paste = ev.clipboardData.getData('text');
	if (!opts.updateMode && !opts.hasRenoteOrQuote && paste.startsWith(`${opts.localUrl}/notes/`)) {
		ev.preventDefault();
		const { canceled } = await pakkiConfirm({
			type: 'info',
			text: pakkiI18n.ts.quoteQuestion,
		});
		if (canceled) {
			opts.insertIntoTextEditor(paste);
			return;
		}
		const extractedId = paste.substring(opts.localUrl.length).match(/^\/notes\/(.+?)\/?$/)?.[1] ?? null;
		opts.setQuoteId(extractedId);
		return;
	}

	if (paste.length > 1000) {
		ev.preventDefault();
		const { canceled } = await pakkiConfirm({
			type: 'info',
			text: pakkiI18n.ts.attachAsFileQuestion,
		});
		if (canceled) {
			opts.insertIntoTextEditor(paste);
			return;
		}
		const fileName = formatPastedFileTimestamp(new Date(), 0);
		const file = new File([paste], `${fileName}.txt`, { type: 'text/plain' });
		opts.uploader.addFiles([file]);
	}
}

export function handlePostFormDragOverEvent(
	ev: ReactDragEvent<HTMLDivElement>,
	onDragHover: (next: boolean) => void,
): void {
	const dt = ev.dataTransfer;
	if (!dt || !dt.items?.length) return;
	const isFile = dt.items[0]?.kind === 'file';
	const isDriveDrag = dt.types?.[0]?.toLowerCase() === 'misskey/drivefiles';
	if (isFile || isDriveDrag) {
		ev.preventDefault();
		ev.stopPropagation();
		onDragHover(true);
	}
}

export function handlePostFormDropEvent(
	ev: ReactDragEvent<HTMLDivElement>,
	opts: {
		onDragHover: (next: boolean) => void;
		uploader: PakkiUploaderController;
		onAddDriveFiles: (files: Misskey.entities.DriveFile[]) => void;
	},
): void {
	opts.onDragHover(false);
	const dt = ev.dataTransfer;
	if (!dt) return;
	if (dt.files && dt.files.length > 0) {
		ev.preventDefault();
		ev.stopPropagation();
		opts.uploader.addFiles(Array.from(dt.files));
		return;
	}
	const rawDrive = dt.getData('misskey/drivefiles');
	if (rawDrive) {
		try {
			const dropped = JSON.parse(rawDrive) as Misskey.entities.DriveFile[];
			if (Array.isArray(dropped)) {
				ev.preventDefault();
				ev.stopPropagation();
				opts.onAddDriveFiles(dropped);
			}
		} catch {
		}
	}
}

export function resolveInitialPostFormVisibility(params: {
	initialNote?: Misskey.entities.Note;
	channelProp: PakkiPostFormChannel | null;
	specified?: Misskey.entities.UserLite;
	initialVisibility?: PakkiNoteVisibility;
	rememberNoteVisibility: boolean;
	runtime: PakkiPostFormRuntime;
	currentUser: PakkiPostFormUser | null;
	replyProp: Misskey.entities.Note | null;
}): PakkiNoteVisibility {
	const {
		initialNote,
		channelProp,
		specified,
		initialVisibility,
		rememberNoteVisibility,
		runtime,
		currentUser,
		replyProp,
	} = params;
	if (initialNote) return initialNote.visibility;
	const effectiveChannel = replyProp && (replyProp.visibility === 'followers' || replyProp.visibility === 'specified')
		? null
		: channelProp;
	if (effectiveChannel) {
		if (!effectiveChannel.broadcastToPublicTimeline || currentUser?.isSilenced || replyProp?.visibility === 'home') {
			return 'home';
		}
		return 'public';
	}
	if (specified) return 'specified';
	let vis: PakkiNoteVisibility = initialVisibility
		?? (rememberNoteVisibility ? pakkiStorage.getJson<PakkiNoteVisibility>('postForm:visibility') : undefined)
		?? runtime.defaultVisibility
		?? 'public';
	if (currentUser?.isSilenced && vis === 'public') {
		vis = 'home';
	}
	if (replyProp && ['home', 'followers', 'specified'].includes(replyProp.visibility)) {
		if (replyProp.visibility === 'home' && vis === 'followers') {
			vis = 'followers';
		} else if ((replyProp.visibility === 'home' || replyProp.visibility === 'followers') && vis === 'specified') {
			vis = 'specified';
		} else {
			vis = replyProp.visibility;
		}
	}
	return vis;
}

export function resolveInitialPostFormVisibleUsers(params: {
	initialVisibleUsers: Misskey.entities.UserLite[];
	specified?: Misskey.entities.UserLite;
	replyProp: Misskey.entities.Note | null;
	currentUser: PakkiPostFormUser | null;
}): Misskey.entities.UserLite[] {
	const map = new Map<string, Misskey.entities.UserLite>();
	const pushUnique = (u: Misskey.entities.UserLite) => {
		const key = `${u.username}@${u.host ?? ''}`;
		if (!map.has(key)) map.set(key, u);
	};
	params.initialVisibleUsers.forEach(pushUnique);
	if (params.specified) pushUnique(params.specified);
	if (
		params.replyProp
		&& params.replyProp.visibility === 'specified'
		&& params.currentUser
		&& params.replyProp.userId !== params.currentUser.id
	) {
		pushUnique(params.replyProp.user);
	}
	return Array.from(map.values());
}

export function resolveInitialPostFormPoll(initialNote?: PakkiPostFormProps['initialNote']): PakkiPollEditorValue | null {
	if (!initialNote?.poll) return null;
	return {
		choices: initialNote.poll.choices.map((c) => c.text),
		multiple: initialNote.poll.multiple,
		expiresAt: initialNote.poll.expiresAt ? new Date(initialNote.poll.expiresAt).getTime() : null,
		expiredAfter: null,
	};
}

export function computePostFormCanPost(params: {
	mock: boolean;
	updateMode: boolean;
	initialNote?: Misskey.entities.Note;
	posting: boolean;
	posted: boolean;
	isUploadingOrPreprocessing: boolean;
	text?: string;
	textLength: number;
	filesCount: number;
	uploadItemsCount: number;
	poll: PakkiPollEditorValue | null;
	renoteTargetNote: Misskey.entities.Note | null;
	quoteId: string | null;
	maxTextLength: number;
	useCw: boolean;
	cw: string | null;
	cwTextLength: number;
	maxCwTextLength: number;
}): boolean {
	const hasBodyContent = params.updateMode
		? (
			(params.text !== undefined ? params.text.trim().length >= 1 : params.textLength >= 1)
			|| params.filesCount >= 1
			|| params.uploadItemsCount >= 1
			|| Boolean(params.initialNote?.poll != null || params.poll != null)
		)
		: (
			params.textLength >= 1
			|| params.filesCount >= 1
			|| params.uploadItemsCount >= 1
			|| params.poll != null
			|| params.renoteTargetNote != null
			|| params.quoteId != null
		);
	const isPollValid = !params.poll || (
		params.poll.choices.length >= 2 && (
			!params.updateMode || (
				params.poll.choices.length <= 10
				&& params.poll.choices.every((c) => c.trim().length > 0 && c.length <= 50)
				&& new Set(params.poll.choices).size === params.poll.choices.length
				&& (params.poll.expiredAfter == null || params.poll.expiredAfter >= 1)
			)
		)
	);
	return !params.mock
		&& (!params.updateMode || params.initialNote != null)
		&& !params.posting
		&& !params.posted
		&& !params.isUploadingOrPreprocessing
		&& hasBodyContent
		&& params.textLength <= params.maxTextLength
		&& (!params.useCw || (params.cw != null && params.cw.trim() !== '' && params.cwTextLength <= params.maxCwTextLength))
		&& params.filesCount <= 16
		&& isPollValid;
}

export function checkHasNotSpecifiedMentions(params: {
	visibility: PakkiNoteVisibility;
	updateMode: boolean;
	text: string;
	visibleUsers: readonly Misskey.entities.UserLite[];
	localHost: string;
}): boolean {
	if (params.visibility !== 'specified' || params.updateMode) return false;
	const ast = mfm.parse(params.text);
	for (const x of extractPostFormMentions(ast)) {
		const exists = params.visibleUsers.some((u) => (
			u.username === x.username && ((u.host === x.host) || (x.host === params.localHost && u.host == null))
		));
		if (!exists) return true;
	}
	return false;
}

export async function addMissingPostFormMentions(params: {
	text: string;
	visibleUsers: readonly Misskey.entities.UserLite[];
	pushVisibleUser: (user: Misskey.entities.UserLite) => void;
}): Promise<void> {
	const ast = mfm.parse(params.text);
	for (const x of extractPostFormMentions(ast)) {
		const exists = params.visibleUsers.some((u) => u.username === x.username && u.host === x.host);
		if (!exists) {
			try {
				const user = await pakkiApi<Misskey.entities.UserDetailed>('users/show', {
					username: x.username,
					host: x.host,
				});
				params.pushVisibleUser(user);
			} catch {
			}
		}
	}
}
