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

export function usePakkiPostFormDrafts(params: {
	instant: boolean;
	mock: boolean;
	updateMode: boolean;
	hasMentionOrSpecified: boolean;
	hasInitialNote: boolean;
	hasInitialContent?: boolean;
	draftKey: string;
	latestStateRef: MutableRefObject<PakkiPostFormLiveState>;
	watchedDeps: readonly unknown[];
	setters: PakkiPostFormDraftSetters;
}) {
	const {
		instant,
		mock,
		updateMode,
		hasMentionOrSpecified,
		hasInitialNote,
		hasInitialContent = false,
		draftKey,
		latestStateRef,
		watchedDeps,
		setters,
	} = params;

	const draftSaveTimerRef = useRef<number | null>(null);
	const canWatchDraftRef = useRef(false);

	const cancelScheduledDraftSave = useCallback(() => {
		if (draftSaveTimerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(draftSaveTimerRef.current);
			draftSaveTimerRef.current = null;
		}
	}, []);

	const skipLocalDraft = instant || mock || updateMode || hasMentionOrSpecified || hasInitialContent || hasInitialNote;

	const saveDraftNow = useCallback(() => {
		if (skipLocalDraft) return;
		const s = latestStateRef.current;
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
				...(s.visibleUsers.length > 0 ? { visibleUserIds: s.visibleUsers.map((u) => u.id) } : {}),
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
		if (skipLocalDraft) return;
		const draftsData = pakkiStorage.getJson<PakkiStoredDrafts>('drafts') ?? {};
		delete draftsData[latestStateRef.current.draftKey];
		pakkiStorage.setJson('drafts', draftsData);
	}, [cancelScheduledDraftSave, latestStateRef, skipLocalDraft]);

	useEffect(() => {
		if (!instant && !hasMentionOrSpecified && !hasInitialContent && !mock && !updateMode && !hasInitialNote) {
			const drafts = pakkiStorage.getJson<PakkiStoredDrafts>('drafts');
			const draft = drafts?.[draftKey];
			if (draft?.data) {
				setters.setText(draft.data.text);
				setters.setUseCw(draft.data.useCw);
				setters.setCw(draft.data.cw);
				setters.setVisibility(draft.data.visibility);
				setters.setLocalOnly(draft.data.localOnly);
				setters.setFiles((draft.data.files || []).filter(Boolean));
				if (draft.data.poll) setters.setPoll(draft.data.poll);
				if (draft.data.visibleUserIds?.length) {
					void pakkiApi<Misskey.entities.UserLite[]>('users/show', {
						userIds: draft.data.visibleUserIds,
					}).then((users) => users.forEach(setters.pushVisibleUser)).catch(() => {});
				}
				setters.setQuoteId(draft.data.quoteId);
				setters.setReactionAcceptance(draft.data.reactionAcceptance);
				setters.setScheduledAt(draft.data.scheduledAt ?? null);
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

	const saveServerDraft = useCallback(async (opts: { isActuallyScheduled?: boolean } = {}) => (
		savePostFormServerDraft(latestStateRef.current, {
			...opts,
			onCreatedId: (id) => setters.setServerDraftId(id),
		})
	), [latestStateRef, setters]);

	const restoreServerDraft = useCallback((draft: Misskey.entities.NoteDraft) => {
		setters.setText(draft.text ?? '');
		setters.setUseCw(draft.cw != null);
		setters.setCw(draft.cw ?? null);
		setters.setVisibility(draft.visibility);
		setters.setLocalOnly(draft.localOnly ?? false);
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
		if (draft.visibleUserIds?.length) {
			void pakkiApi<Misskey.entities.UserLite[]>('users/show', {
				userIds: draft.visibleUserIds,
			}).then((users) => users.forEach(setters.pushVisibleUser)).catch(() => {});
		}
		setters.setQuoteId(draft.renoteId ?? null);
		setters.setRenoteTargetNote(draft.renote ?? null);
		setters.setReplyTargetNote(draft.reply ?? null);
		setters.setReactionAcceptance(draft.reactionAcceptance ?? null);
		setters.setScheduledAt(draft.scheduledAt ?? null);
		setters.setTargetChannel(
			draft.channel
				? (draft.channel as unknown as NonNullable<PakkiPostFormProps['channel']>)
				: null,
		);
		setters.setServerDraftId(draft.id);
	}, [setters]);

	return {
		deleteDraft,
		saveServerDraft,
		restoreServerDraft,
	};
}
