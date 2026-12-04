/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type * as Misskey from 'misskey-js';
import { pakkiApi, pakkiUploadFile } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import {
	alertDialog,
	closePostForm,
	openDrivePicker,
	openReactionPicker,
	openUserPicker,
	promptDialog,
	useOverlaySnapshot,
} from '@/core/overlay.js';
import { getPref, getStoreVal, setStoreVal } from '@/core/preferences.js';
import { getAccount, getInstance, patchAccount } from '@/core/session.js';
import type {
	PakkiAttachedFile,
	PakkiNoteVisibility,
	PakkiPollDraft,
	PakkiReactionAcceptance,
	PakkiUserLite,
	PostFormProps,
} from '@/core/types.js';
import styles from '@/modals/modals.module.scss';
import { NoteSimple } from '@/note/NoteSimple.js';
import { cx } from '@/shell/h.js';
import { canPublishQuickNote, computeInitialPostFormState, isValidPollDraft } from '@/shell/layout-rules.js';
import { PakkiComposerExtras } from '@/shell/PakkiComposerExtras.js';
import { PakkiComposerToolbar } from '@/shell/PakkiComposerToolbar.js';
import composerStyles from '@/shell/pakki-composer.module.scss';

const VISIBILITY_CYCLE: readonly PakkiNoteVisibility[] = ['public', 'home', 'followers', 'specified'];

function toAttachedFile(file: Misskey.entities.DriveFile): PakkiAttachedFile {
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

function toPakkiUserLite(user: Misskey.entities.UserLite): PakkiUserLite {
	return {
		id: user.id,
		username: user.username,
		host: user.host,
		name: user.name,
		avatarUrl: user.avatarUrl,
	};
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

const PostFormDialogBody = memo(({ formProps }: { formProps: PostFormProps }) => {
	const account = getAccount();
	const instance = getInstance();
	const maxNoteTextLength = instance.maxNoteTextLength ?? 3000;

	const initialDefaults = resolveInitialPostState(formProps, account?.isSilenced);
	const keepReplyCw = formProps.initialCw == null && getPref('keepCw') && formProps.reply?.cw != null;
	const [text, setText] = useState(() => resolveInitialText(formProps));
	const [cwOpen, setCwOpen] = useState(() => formProps.initialCw != null || keepReplyCw);
	const [cw, setCw] = useState(() => formProps.initialCw ?? (keepReplyCw ? formProps.reply?.cw ?? '' : ''));
	const [visibility, setVisibility] = useState<PakkiNoteVisibility>(initialDefaults.visibility);
	const [localOnly, setLocalOnly] = useState(initialDefaults.localOnly);
	const [attachedFiles, setAttachedFiles] = useState<PakkiAttachedFile[]>(() => (formProps.initialFiles ?? []).map(toAttachedFile));
	const [uploadingCount, setUploadingCount] = useState(0);
	const [poll, setPoll] = useState<PakkiPollDraft | null>(null);
	const [visibleUsers, setVisibleUsers] = useState<PakkiUserLite[]>(() => {
		const users = [...(formProps.initialVisibleUsers ?? [])];
		if (formProps.specified && !users.some((u) => u.id === formProps.specified?.id)) {
			users.push(formProps.specified);
		}
		if (initialDefaults.visibility === 'specified' && formProps.reply && formProps.reply.userId !== account?.id) {
			if (!users.some((u) => u.id === formProps.reply?.userId)) {
				users.push(formProps.reply.user);
			}
		}
		return users.map(toPakkiUserLite);
	});
	const [reactionAcceptance, setReactionAcceptance] = useState<PakkiReactionAcceptance>(null);
	const [moreToolsOpen, setMoreToolsOpen] = useState(false);
	const [submitting, setSubmitting] = useState(false);

	const textareaRef = useRef<HTMLTextAreaElement | null>(null);
	const fileInputRef = useRef<HTMLInputElement | null>(null);

	useEffect(() => {
		let cancelled = false;
		const replyIds = initialDefaults.visibility === 'specified' && formProps.reply?.visibleUserIds
			? formProps.reply.visibleUserIds.filter((uid) => uid !== account?.id && uid !== formProps.reply?.userId)
			: [];
		if (replyIds.length === 0) return;
		void pakkiApi<Misskey.entities.UserDetailed[]>('users/show', { userIds: replyIds }).then((fetched) => {
			if (cancelled || !Array.isArray(fetched)) return;
			setVisibleUsers((prev) => {
				const seen = new Set(prev.map((u) => u.id));
				const added = fetched.filter((u) => !seen.has(u.id)).map(toPakkiUserLite);
				return added.length > 0 ? [...prev, ...added] : prev;
			});
		}).catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [account?.id, formProps.reply, initialDefaults.visibility]);

	useEffect(() => {
		textareaRef.current?.focus();
	}, []);

	useEffect(() => {
		const onKey = (ev: KeyboardEvent) => {
			if (ev.key === 'Escape' && !submitting) {
				closePostForm();
			}
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [submitting]);

	const insertAtCursor = useCallback((snippet: string) => {
		const el = textareaRef.current;
		if (!el) {
			setText((prev) => `${prev}${snippet}`);
			return;
		}
		const start = el.selectionStart;
		const end = el.selectionEnd;
		setText((prev) => `${prev.slice(0, start)}${snippet}${prev.slice(end)}`);
		window.requestAnimationFrame(() => {
			el.focus();
			const caret = start + snippet.length;
			el.setSelectionRange(caret, caret);
		});
	}, []);

	const handleUploadFiles = useCallback(async (rawFiles: File[]) => {
		if (rawFiles.length === 0) return;
		setUploadingCount((c) => c + rawFiles.length);
		const folderId = getPref('uploadFolder');
		try {
			const uploaded: PakkiAttachedFile[] = [];
			for (const file of rawFiles) {
				try {
					const created = await pakkiUploadFile(file, { folderId });
					uploaded.push(toAttachedFile(created));
				} catch (err) {
					await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
				}
			}
			if (uploaded.length > 0) {
				setAttachedFiles((prev) => {
					const existing = new Set(prev.map((f) => f.id));
					return [...prev, ...uploaded.filter((f) => !existing.has(f.id))];
				});
			}
		} finally {
			setUploadingCount((c) => Math.max(0, c - rawFiles.length));
		}
	}, []);

	const handlePickDrive = useCallback(async () => {
		const files = await openDrivePicker(true);
		if (files.length === 0) return;
		setAttachedFiles((prev) => {
			const existing = new Set(prev.map((f) => f.id));
			return [...prev, ...files.filter((f) => !existing.has(f.id))];
		});
	}, []);

	const handleToggleSensitive = useCallback(async (fileId: string) => {
		const target = attachedFiles.find((f) => f.id === fileId);
		if (!target) return;
		const nextVal = !target.isSensitive;
		try {
			await pakkiApi('drive/files/update', { fileId, isSensitive: nextVal });
			setAttachedFiles((prev) => prev.map((f) => (f.id === fileId ? { ...f, isSensitive: nextVal } : f)));
		} catch (err) {
			await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		}
	}, [attachedFiles]);

	const handleEditCaption = useCallback(async (fileId: string) => {
		const target = attachedFiles.find((f) => f.id === fileId);
		if (!target) return;
		const result = await promptDialog({
			title: i18n.ts.describeFile,
			text: i18n.ts.enterFileDescription,
			defaultValue: target.comment ?? '',
		});
		if (result == null) return;
		const comment = result.trim().length > 0 ? result.trim() : null;
		try {
			await pakkiApi('drive/files/update', { fileId, comment });
			setAttachedFiles((prev) => prev.map((f) => (f.id === fileId ? { ...f, comment } : f)));
		} catch (err) {
			await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		}
	}, [attachedFiles]);

	const handleAddRecipient = useCallback(async () => {
		const picked = await openUserPicker();
		if (!picked) return;
		const lite = toPakkiUserLite(picked);
		setVisibleUsers((prev) => (prev.some((u) => u.id === lite.id) ? prev : [...prev, lite]));
	}, []);

	const effectiveLocalOnly = visibility === 'specified' ? false : localOnly;
	const hasContent = canPublishQuickNote({
		text,
		maxLength: maxNoteTextLength,
		filesCount: attachedFiles.length,
		poll,
		submitting,
		uploading: uploadingCount > 0,
	});
	const canSubmit = hasContent || (Boolean(formProps.renote) && !submitting && uploadingCount === 0 && text.length <= maxNoteTextLength);

	const submit = useCallback(async () => {
		if (!canSubmit) return;
		if (!account) {
			await alertDialog(i18n.ts.signinRequired, 'info');
			return;
		}
		setSubmitting(true);
		try {
			const res = await pakkiApi<{ createdNote: Misskey.entities.Note }>('notes/create', {
				text: text.trim().length > 0 ? text : null,
				cw: cwOpen && cw.trim().length > 0 ? cw : null,
				visibility,
				localOnly: effectiveLocalOnly,
				replyId: formProps.reply?.id,
				renoteId: formProps.renote?.id,
				channelId: formProps.channel?.id,
				fileIds: attachedFiles.length > 0 ? attachedFiles.map((f) => f.id) : undefined,
				poll: poll && isValidPollDraft(poll)
					? {
						choices: poll.choices.map((c) => c.trim()),
						multiple: poll.multiple,
						...(poll.expiredAfter ? { expiredAfter: poll.expiredAfter } : {}),
					}
					: undefined,
				visibleUserIds: visibility === 'specified' && visibleUsers.length > 0
					? visibleUsers.map((u) => u.id)
					: undefined,
				reactionAcceptance: reactionAcceptance ?? undefined,
			});
			patchAccount({ notesCount: (account.notesCount ?? 0) + 1 });
			if (getPref('rememberNoteVisibility') && !formProps.reply && !formProps.channel && !formProps.specified) {
				setStoreVal('visibility', visibility);
				if (visibility !== 'specified') {
					setStoreVal('localOnly', effectiveLocalOnly);
				}
			}
			window.dispatchEvent(new CustomEvent('pakki:note-posted', { detail: res.createdNote }));
			closePostForm();
		} catch (err) {
			await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setSubmitting(false);
		}
	}, [account, attachedFiles, canSubmit, cw, cwOpen, effectiveLocalOnly, formProps.channel?.id, formProps.renote?.id, formProps.reply?.id, poll, reactionAcceptance, text, visibility, visibleUsers]);

	const title = formProps.reply ? i18n.ts.reply : formProps.renote ? i18n.ts.quote : i18n.ts.note;
	const showAdvancedTools = moreToolsOpen || cwOpen || reactionAcceptance != null || effectiveLocalOnly || visibility === 'specified';

	return (
		<div className={styles.backdrop} onClick={() => !submitting && closePostForm()}>
			<div
				className={cx(styles.dialogBox, styles.postBox)}
				role="dialog"
				aria-modal="true"
				aria-label={title}
				onClick={(ev) => ev.stopPropagation()}
			>
				<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
					<h3 className={styles.dialogTitle}>{title}</h3>
					<button type="button" className={styles.btn} onClick={() => closePostForm()} aria-label={i18n.ts.close}>
						<i className="ti ti-x" />
					</button>
				</div>

				{formProps.reply && (
					<div style={{ padding: '10px 12px', borderRadius: 'var(--pakki-radius-md)', background: 'var(--pakki-surface-nested)' }}>
						<NoteSimple note={formProps.reply} />
					</div>
				)}

				{formProps.renote && (
					<div style={{ padding: '10px 12px', borderRadius: 'var(--pakki-radius-md)', background: 'var(--pakki-surface-nested)' }}>
						<NoteSimple note={formProps.renote} />
					</div>
				)}

				{cwOpen && (
					<input
						type="text"
						value={cw}
						disabled={submitting}
						className={styles.dialogInput}
						placeholder={i18n.ts.annotation}
						aria-label={i18n.ts.annotation}
						onChange={(ev) => setCw(ev.target.value)}
					/>
				)}

				<textarea
					ref={textareaRef}
					value={text}
					disabled={submitting}
					rows={4}
					className={composerStyles.composerTextarea}
					placeholder={i18n.ts._postForm._placeholders.a}
					aria-label={i18n.ts.note}
					onChange={(ev) => setText(ev.target.value)}
					onPaste={(ev) => {
						const pasted = ev.clipboardData?.files ? Array.from(ev.clipboardData.files) : [];
						if (pasted.length > 0) void handleUploadFiles(pasted);
					}}
					onKeyDown={(ev) => {
						if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
							ev.preventDefault();
							void submit();
						}
					}}
				/>

				<PakkiComposerExtras
					attachedFiles={attachedFiles}
					uploadingCount={uploadingCount}
					poll={poll}
					visibility={visibility}
					visibleUsers={visibleUsers}
					submitting={submitting}
					onToggleSensitive={(fileId) => void handleToggleSensitive(fileId)}
					onEditCaption={(fileId) => void handleEditCaption(fileId)}
					onRemoveFile={(fileId) => setAttachedFiles((prev) => prev.filter((f) => f.id !== fileId))}
					onChangePoll={setPoll}
					onAddRecipient={() => void handleAddRecipient()}
					onRemoveRecipient={(userId) => setVisibleUsers((prev) => prev.filter((u) => u.id !== userId))}
				/>

				<input
					ref={fileInputRef}
					type="file"
					multiple
					accept="image/*,video/*,audio/*,*/*"
					style={{ display: 'none' }}
					onChange={(ev) => {
						const chosen = ev.target.files ? Array.from(ev.target.files) : [];
						ev.target.value = '';
						if (chosen.length > 0) void handleUploadFiles(chosen);
					}}
				/>

				<PakkiComposerToolbar
					submitting={submitting}
					hasPoll={poll != null}
					cwOpen={cwOpen}
					showAdvancedTools={showAdvancedTools}
					visibility={visibility}
					localOnly={effectiveLocalOnly}
					reactionAcceptance={reactionAcceptance}
					maxLength={maxNoteTextLength}
					textLength={text.length}
					canSubmit={canSubmit}
					submitLabel={formProps.reply ? i18n.ts.reply : formProps.renote ? i18n.ts.renote : i18n.ts.note}
					onClickUpload={() => fileInputRef.current?.click()}
					onPickDrive={() => void handlePickDrive()}
					onTogglePoll={() => setPoll((prev) => (prev ? null : { choices: ['', ''], multiple: false, expiredAfter: null }))}
					onPickEmoji={(anchorEl) => openReactionPicker(anchorEl, insertAtCursor)}
					onToggleCw={() => setCwOpen((prev) => !prev)}
					onToggleAdvancedTools={() => setMoreToolsOpen((prev) => !prev)}
					onCycleVisibility={() => {
						const idx = VISIBILITY_CYCLE.indexOf(visibility);
						setVisibility(VISIBILITY_CYCLE[(idx + 1) % VISIBILITY_CYCLE.length]);
					}}
					onToggleLocalOnly={() => setLocalOnly((prev) => !prev)}
					onChangeReactionAcceptance={setReactionAcceptance}
					onSubmit={() => void submit()}
				/>
			</div>
		</div>
	);
});

export const PostFormModal = memo(() => {
	const { modals } = useOverlaySnapshot();
	const postForm = modals.postForm;
	if (!postForm) return null;
	return createPortal(<PostFormDialogBody formProps={postForm.props} />, window.document.body);
});
