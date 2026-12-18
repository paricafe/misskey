/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef } from 'react';
import { pakkiApi } from '../core/api-client.js';
import { pakkiStorage } from '../core/storage.js';
import { savePostFormServerDraft } from './post-form-submit.js';
import type { MutableRefObject } from 'react';
import type * as Misskey from 'misskey-js';
import type { PakkiNoteVisibility, PakkiReactionAcceptance } from '../core/types.js';
import type { PakkiPostFormProps, PakkiStoredDrafts } from './composer-context.js';
import type { PakkiPollEditorValue } from './PakkiPollEditor.js';
import type { PakkiPostFormLiveState } from './post-form-submit.js';

const DRAFT_SAVE_DEBOUNCE_MS = 300;

export type PakkiPostFormDraftSetters = {
	setText: (val: string) => void;
	setUseCw: (val: boolean) => void;
	setCw: (val: string | null) => void;
	setVisibility: (val: PakkiNoteVisibility) => void;
	setLocalOnly: (val: boolean) => void;
	setFiles: (files: Misskey.entities.DriveFile[]) => void;
	setPoll: (poll: PakkiPollEditorValue | null) => void;
	setVisibleUsers: (users: Misskey.entities.UserLite[]) => void;
	pushVisibleUser: (user: Misskey.entities.UserLite) => void;
	setQuoteId: (id: string | null) => void;
	setRenoteTargetNote: (note: Misskey.entities.Note | null) => void;
	setReplyTargetNote: (note: Misskey.entities.Note | null) => void;
	setTargetChannel: (channel: NonNullable<PakkiPostFormProps['channel']> | null) => void;
	setReactionAcceptance: (val: PakkiReactionAcceptance) => void;
	setScheduledAt: (val: number | null) => void;
	setHashtags: (val: string) => void;
	setWithHashtags: (val: boolean) => void;
	setServerDraftId: (id: string | null) => void;
};

export function normalizeRestoredChannelState(
	channel: NonNullable<PakkiPostFormProps['channel']> | null,
	visibility: PakkiNoteVisibility,
	localOnly: boolean,
): {
	channel: NonNullable<PakkiPostFormProps['channel']> | null;
	visibility: PakkiNoteVisibility;
	localOnly: boolean;
} {
	if (channel == null) return { channel: null, visibility, localOnly };
	if (visibility === 'followers' || visibility === 'specified') {
		return { channel: null, visibility, localOnly };
	}
	return {
		channel,
		visibility: !channel.broadcastToPublicTimeline && visibility === 'public' ? 'home' : visibility,
		localOnly: !channel.federationEnabled ? true : localOnly,
	};
}

export function readStoredPostFormDraftData(
	skipLocalDraft: boolean,
	draftKey: string,
): PakkiStoredDrafts[string]['data'] | null {
	if (skipLocalDraft) return null;
	const drafts = pakkiStorage.getJson<PakkiStoredDrafts>('drafts');
	return drafts?.[draftKey]?.data ?? null;
}

export function usePakkiPostFormDrafts(params: {
	skipLocalDraft: boolean;
	draftKey: string;
	initialRestoredDraft?: PakkiStoredDrafts[string]['data'] | null;
	latestStateRef: MutableRefObject<PakkiPostFormLiveState>;
	watchedDeps: readonly unknown[];
	setters: PakkiPostFormDraftSetters;
}) {
	const {
		skipLocalDraft,
		draftKey,
		initialRestoredDraft,
		latestStateRef,
		watchedDeps,
		setters,
	} = params;

	const draftSaveTimerRef = useRef<number | null>(null);
	const canWatchDraftRef = useRef(false);
	const unresolvedVisibleUserIdsRef = useRef<string[]>([]);

	const cancelScheduledDraftSave = useCallback(() => {
		if (draftSaveTimerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(draftSaveTimerRef.current);
			draftSaveTimerRef.current = null;
		}
	}, []);

	const saveDraftNow = useCallback(() => {
		if (skipLocalDraft) return;
		const s = latestStateRef.current;
		if (s.visibleUsers.length > 0 || s.visibility !== 'specified') {
			unresolvedVisibleUserIdsRef.current = [];
		}
		const visibleUserIds = s.visibleUsers.length > 0
			? s.visibleUsers.map((u) => u.id)
			: (s.visibility === 'specified' ? unresolvedVisibleUserIdsRef.current : []);
		const draftsData = pakkiStorage.getJson<PakkiStoredDrafts>('drafts') ?? {};
		draftsData[s.draftKey] = {
			updatedAt: new Date().toISOString(),
			data: {
				text: s.text,
				useCw: s.useCw,
				cw: s.cw,
				visibility: s.visibility,
				localOnly: s.localOnly,
				files: s.files,
				poll: s.poll,
				...(visibleUserIds.length > 0 ? { visibleUserIds } : {}),
				quoteId: s.quoteId,
				reactionAcceptance: s.reactionAcceptance,
				scheduledAt: s.scheduledAt,
			},
		};
		pakkiStorage.setJson('drafts', draftsData);
	}, [latestStateRef, skipLocalDraft]);

	const flushDraftSave = useCallback(() => {
		if (draftSaveTimerRef.current == null) return;
		cancelScheduledDraftSave();
		saveDraftNow();
	}, [cancelScheduledDraftSave, saveDraftNow]);

	const deleteDraft = useCallback(() => {
		cancelScheduledDraftSave();
		unresolvedVisibleUserIdsRef.current = [];
		if (skipLocalDraft) return;
		const draftsData = pakkiStorage.getJson<PakkiStoredDrafts>('drafts') ?? {};
		delete draftsData[latestStateRef.current.draftKey];
		pakkiStorage.setJson('drafts', draftsData);
	}, [cancelScheduledDraftSave, latestStateRef, skipLocalDraft]);

	useEffect(() => {
		if (!skipLocalDraft) {
			if (initialRestoredDraft !== undefined) {
				if (initialRestoredDraft?.visibleUserIds?.length) {
					unresolvedVisibleUserIdsRef.current = [...initialRestoredDraft.visibleUserIds];
					void pakkiApi<Misskey.entities.UserLite[]>('users/show', {
						userIds: initialRestoredDraft.visibleUserIds,
					}).then((users) => {
						unresolvedVisibleUserIdsRef.current = [];
						users.forEach(setters.pushVisibleUser);
					}).catch(() => {});
				}
			} else {
				const draftData = readStoredPostFormDraftData(false, draftKey);
				if (draftData) {
					setters.setText(draftData.text);
					setters.setUseCw(draftData.useCw);
					setters.setCw(draftData.cw);
					const normalized = normalizeRestoredChannelState(
						latestStateRef.current.targetChannel,
						draftData.visibility,
						draftData.localOnly,
					);
					if (normalized.channel !== latestStateRef.current.targetChannel) {
						setters.setTargetChannel(normalized.channel);
					}
					setters.setVisibility(normalized.visibility);
					setters.setLocalOnly(normalized.localOnly);
					setters.setFiles((draftData.files || []).filter(Boolean));
					if (draftData.poll) setters.setPoll(draftData.poll);
					if (draftData.visibleUserIds?.length) {
						unresolvedVisibleUserIdsRef.current = [...draftData.visibleUserIds];
						void pakkiApi<Misskey.entities.UserLite[]>('users/show', {
							userIds: draftData.visibleUserIds,
						}).then((users) => {
							unresolvedVisibleUserIdsRef.current = [];
							users.forEach(setters.pushVisibleUser);
						}).catch(() => {});
					}
					setters.setQuoteId(draftData.quoteId);
					setters.setReactionAcceptance(draftData.reactionAcceptance);
					setters.setScheduledAt(draftData.scheduledAt ?? null);
				}
			}
		}
		canWatchDraftRef.current = true;
	}, []);

	useEffect(() => {
		if (!canWatchDraftRef.current || skipLocalDraft || typeof window === 'undefined') {
			return undefined;
		}
		cancelScheduledDraftSave();
		draftSaveTimerRef.current = window.setTimeout(() => {
			draftSaveTimerRef.current = null;
			saveDraftNow();
		}, DRAFT_SAVE_DEBOUNCE_MS);
		return undefined;
	}, [cancelScheduledDraftSave, saveDraftNow, skipLocalDraft, ...watchedDeps]);

	useEffect(() => {
		if (typeof window === 'undefined') return undefined;
		window.addEventListener('pagehide', flushDraftSave);
		return () => {
			window.removeEventListener('pagehide', flushDraftSave);
			flushDraftSave();
		};
	}, [flushDraftSave]);

	const saveServerDraft = useCallback(async (opts: { isActuallyScheduled?: boolean; files?: Misskey.entities.DriveFile[] } = {}) => {
		const { files, ...saveOpts } = opts;
		const state = files ? { ...latestStateRef.current, files } : latestStateRef.current;
		return savePostFormServerDraft(state, {
			...saveOpts,
			onCreatedId: (id) => setters.setServerDraftId(id),
		});
	}, [latestStateRef, setters]);

	const restoreServerDraft = useCallback((draft: Misskey.entities.NoteDraft) => {
		setters.setText(draft.text ?? '');
		setters.setUseCw(draft.cw != null);
		setters.setCw(draft.cw ?? null);
		const restoredChannel = draft.channel
			? (draft.channel as unknown as NonNullable<PakkiPostFormProps['channel']>)
			: null;
		const normalized = normalizeRestoredChannelState(
			restoredChannel,
			draft.visibility,
			draft.localOnly ?? false,
		);
		setters.setVisibility(normalized.visibility);
		setters.setLocalOnly(normalized.localOnly);
		setters.setFiles(draft.files ?? []);
		setters.setHashtags(draft.hashtag ?? '');
		setters.setWithHashtags(Boolean(draft.hashtag));
		if (draft.poll) {
			setters.setPoll({
				choices: draft.poll.choices,
				multiple: draft.poll.multiple,
				expiresAt: draft.poll.expiresAt ? new Date(draft.poll.expiresAt).getTime() : null,
				expiredAfter: null,
			});
		} else {
			setters.setPoll(null);
		}
		setters.setVisibleUsers([]);
		unresolvedVisibleUserIdsRef.current = draft.visibleUserIds?.length ? [...draft.visibleUserIds] : [];
		if (draft.visibleUserIds?.length) {
			void pakkiApi<Misskey.entities.UserLite[]>('users/show', {
				userIds: draft.visibleUserIds,
			}).then((users) => {
				unresolvedVisibleUserIdsRef.current = [];
				users.forEach(setters.pushVisibleUser);
			}).catch(() => {});
		}
		setters.setQuoteId(draft.renoteId ?? null);
		setters.setRenoteTargetNote(draft.renote ?? null);
		setters.setReplyTargetNote(draft.reply ?? null);
		setters.setReactionAcceptance(draft.reactionAcceptance ?? null);
		setters.setScheduledAt(draft.scheduledAt ?? null);
		setters.setTargetChannel(normalized.channel);
		setters.setServerDraftId(draft.id);
	}, [setters]);

	return {
		deleteDraft,
		saveServerDraft,
		restoreServerDraft,
	};
}
