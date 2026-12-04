/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import {
	computePostDraftKey,
	deletePostDraft,
	isPostDraftEligible,
	readPostDraft,
	writePostDraft,
	type PostDraftPayload,
} from '@/core/drafts.js';
import { i18n } from '@/core/i18n.js';
import { alertDialog } from '@/core/overlay.js';
import { getPref, getStoreVal } from '@/core/preferences.js';
import type { PakkiAttachedFile, PakkiNoteVisibility, PakkiUserLite, PostFormProps } from '@/core/types.js';
import { smallerRenoteVisibility } from '@/note/note-helpers.js';
import { computeInitialPostFormState } from '@/shell/layout-rules.js';

const DRAFT_SAVE_DEBOUNCE_MS = 300;

export function toAttachedFile(file: Misskey.entities.DriveFile | PakkiAttachedFile): PakkiAttachedFile {
	return {
		id: file.id,
		name: file.name,
		type: file.type,
		url: file.url,
		thumbnailUrl: file.thumbnailUrl,
		isSensitive: file.isSensitive,
		comment: file.comment,
	};
}

export function toPakkiUserLite(user: Misskey.entities.UserLite): PakkiUserLite {
	return {
		id: user.id,
		username: user.username,
		host: user.host,
		name: user.name,
		avatarUrl: user.avatarUrl,
	};
}

export function computePostFormLookupIds(
	formProps: PostFormProps,
	accountId: string | undefined,
	effectiveVisibility: string,
	initialDraft: PostDraftPayload | null,
	initialUserIds: ReadonlySet<string>,
): string[] {
	const ids = new Set<string>();
	if (effectiveVisibility === 'specified' && formProps.reply?.visibleUserIds) {
		for (const uid of formProps.reply.visibleUserIds) {
			if (uid && uid !== accountId && uid !== formProps.reply.userId && !initialUserIds.has(uid)) {
				ids.add(uid);
			}
		}
	}
	if (initialDraft?.visibleUserIds) {
		for (const uid of initialDraft.visibleUserIds) {
			if (uid && uid !== accountId && !initialUserIds.has(uid)) {
				ids.add(uid);
			}
		}
	}
	return [...ids];
}

export function usePostFormLifecycle(opts: {
	formProps: PostFormProps;
	accountId: string | undefined;
	lookupIds: string[];
	draftPayload: PostDraftPayload;
	setVisibleUsers: React.Dispatch<React.SetStateAction<PakkiUserLite[]>>;
}) {
	const { formProps, accountId, lookupIds, draftPayload, setVisibleUsers } = opts;
	const draftEligible = isPostDraftEligible(formProps, accountId);
	const draftKey = draftEligible ? computePostDraftKey(formProps, accountId) : null;

	const [resolvingRecipients, setResolvingRecipients] = useState(() => lookupIds.length > 0);
	const [recipientResolveFailed, setRecipientResolveFailed] = useState(false);

	const submittedRef = useRef(false);
	const draftDirtyRef = useRef(false);
	const saveTimerRef = useRef<number | null>(null);
	const latestRef = useRef({ draftKey, draftEligible, payload: draftPayload });
	latestRef.current = { draftKey, draftEligible, payload: draftPayload };

	useEffect(() => {
		if (lookupIds.length === 0) {
			setResolvingRecipients(false);
			setRecipientResolveFailed(false);
			return;
		}
		let cancelled = false;
		setResolvingRecipients(true);
		setRecipientResolveFailed(false);
		void pakkiApi<Misskey.entities.UserDetailed[]>('users/show', { userIds: lookupIds }).then((fetched) => {
			if (cancelled) return;
			if (Array.isArray(fetched) && fetched.length > 0) {
				setVisibleUsers((prev) => {
					const seen = new Set(prev.map((u) => u.id));
					const added = fetched.filter((u) => !seen.has(u.id)).map(toPakkiUserLite);
					return added.length > 0 ? [...prev, ...added] : prev;
				});
			}
			setResolvingRecipients(false);
		}).catch(async (err) => {
			if (cancelled) return;
			setResolvingRecipients(false);
			setRecipientResolveFailed(true);
			await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		});
		return () => {
			cancelled = true;
		};
	}, [lookupIds, setVisibleUsers]);

	const flushDraftSave = useCallback(() => {
		if (saveTimerRef.current != null) {
			window.clearTimeout(saveTimerRef.current);
			saveTimerRef.current = null;
		}
		const cur = latestRef.current;
		if (!cur.draftEligible || !cur.draftKey || submittedRef.current || !draftDirtyRef.current) return;
		writePostDraft(cur.draftKey, cur.payload);
	}, []);

	const markDraftDirty = useCallback(() => {
		draftDirtyRef.current = true;
	}, []);

	const markSubmitted = useCallback(() => {
		submittedRef.current = true;
		draftDirtyRef.current = false;
		if (saveTimerRef.current != null) {
			window.clearTimeout(saveTimerRef.current);
			saveTimerRef.current = null;
		}
		if (draftKey) deletePostDraft(draftKey);
	}, [draftKey]);

	useEffect(() => {
		if (!draftEligible || !draftKey || submittedRef.current || !draftDirtyRef.current) return;
		if (saveTimerRef.current != null) {
			window.clearTimeout(saveTimerRef.current);
		}
		saveTimerRef.current = window.setTimeout(() => {
			saveTimerRef.current = null;
			const cur = latestRef.current;
			if (!cur.draftEligible || !cur.draftKey || submittedRef.current || !draftDirtyRef.current) return;
			writePostDraft(cur.draftKey, cur.payload);
		}, DRAFT_SAVE_DEBOUNCE_MS);
	}, [draftEligible, draftKey, draftPayload]);

	useEffect(() => {
		window.addEventListener('pagehide', flushDraftSave);
		return () => {
			window.removeEventListener('pagehide', flushDraftSave);
			flushDraftSave();
		};
	}, [flushDraftSave]);

	return {
		draftEligible,
		draftKey,
		resolvingRecipients,
		recipientResolveFailed,
		markDraftDirty,
		markSubmitted,
		flushDraftSave,
	};
}

export function getInitialPostDraft(formProps: PostFormProps, accountId: string | undefined): PostDraftPayload | null {
	if (!isPostDraftEligible(formProps, accountId)) return null;
	return readPostDraft(computePostDraftKey(formProps, accountId));
}

function resolveInitialPostState(props: PostFormProps, isSilenced?: boolean): { visibility: PakkiNoteVisibility; localOnly: boolean } {
	return computeInitialPostFormState({
		initialVisibility: props.initialVisibility,
		initialLocalOnly: props.initialLocalOnly,
		rememberNoteVisibility: getPref('rememberNoteVisibility'),
		storedVisibility: getStoreVal('visibility'),
		storedLocalOnly: getStoreVal('localOnly'),
		defaultVisibility: getPref('defaultNoteVisibility'),
		defaultLocalOnly: getPref('defaultNoteLocalOnly'),
		isSilenced,
		hasChannel: props.channel != null,
		replyVisibility: props.reply?.visibility,
		hasSpecified: props.specified != null,
	});
}

function resolveInitialText(props: PostFormProps): string {
	if (props.initialText != null) return props.initialText;
	if (props.mentionUsers && props.mentionUsers.length > 0) {
		return `${props.mentionUsers.map((u) => (u.host ? `@${u.username}@${u.host}` : `@${u.username}`)).join(' ')} `;
	}
	return '';
}

export function buildPostFormInitialState(formProps: PostFormProps, account: { id?: string; isSilenced?: boolean } | null) {
	const defaults = resolveInitialPostState(formProps, account?.isSilenced);
	const draft = getInitialPostDraft(formProps, account?.id);
	const keepReplyCw = formProps.initialCw == null && getPref('keepCw') && formProps.reply?.cw != null;
	let vis = draft?.visibility ?? defaults.visibility;
	if (formProps.initialVisibility == null) {
		if (formProps.channel) vis = 'public';
		else if (formProps.specified || formProps.reply?.visibility === 'specified') vis = 'specified';
		else if (formProps.reply) vis = smallerRenoteVisibility(vis, formProps.reply.visibility);
	}
	if (account?.isSilenced && vis === 'public') vis = 'home';
	let loc = draft ? draft.localOnly : defaults.localOnly;
	if (formProps.channel && formProps.initialLocalOnly == null) loc = false;
	if (vis === 'specified') loc = false;

	const seedUsers = [...(formProps.initialVisibleUsers ?? [])];
	if (formProps.specified && !seedUsers.some((u) => u.id === formProps.specified?.id)) {
		seedUsers.push(formProps.specified);
	}
	if (vis === 'specified' && formProps.reply && formProps.reply.userId !== account?.id) {
		if (!seedUsers.some((u) => u.id === formProps.reply?.userId)) {
			seedUsers.push(formProps.reply.user);
		}
	}
	const visibleUsers = seedUsers.map(toPakkiUserLite);
	const seedIds = new Set(visibleUsers.map((u) => u.id));
	const lookupIds = computePostFormLookupIds(formProps, account?.id, vis, draft, seedIds);

	return {
		text: draft ? draft.text : resolveInitialText(formProps),
		cwOpen: formProps.initialCw != null || (draft ? draft.useCw : keepReplyCw),
		cw: formProps.initialCw ?? (draft ? (draft.cw ?? '') : (keepReplyCw ? (formProps.reply?.cw ?? '') : '')),
		visibility: vis,
		localOnly: loc,
		attachedFiles: formProps.initialFiles && formProps.initialFiles.length > 0
			? formProps.initialFiles.map(toAttachedFile)
			: (draft?.files ?? []).map(toAttachedFile),
		poll: draft?.poll ?? null,
		visibleUsers,
		reactionAcceptance: draft?.reactionAcceptance ?? null,
		lookupIds,
	};
}
