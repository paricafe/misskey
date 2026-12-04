/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type * as Misskey from 'misskey-js';
import { pakkiApi, pakkiUploadFile } from '@/core/api.js';
import type { PostDraftPayload } from '@/core/drafts.js';
import { i18n } from '@/core/i18n.js';
import {
	alertDialog,
	closePostForm,
	confirmDialog,
	openDrivePicker,
	openReactionPicker,
	openUserPicker,
	promptDialog,
	useOverlaySnapshot,
} from '@/core/overlay.js';
import { getPref, setRememberedPublishState } from '@/core/preferences.js';
import { getAccount, getInstance, patchAccount } from '@/core/session.js';
import type {
	PakkiAttachedFile,
	PakkiNoteVisibility,
	PakkiPollDraft,
	PakkiReactionAcceptance,
	PostFormProps,
} from '@/core/types.js';
import styles from '@/modals/modals.module.scss';
import {
	buildPostFormInitialState,
	toAttachedFile,
	toPakkiUserLite,
	usePostFormLifecycle,
} from '@/modals/use-post-form-drafts.js';
import { NoteSimple } from '@/note/NoteSimple.js';
import { cx } from '@/shell/h.js';
import { canPublishQuickNote, isValidPollDraft } from '@/shell/layout-rules.js';
import { PakkiComposerExtras } from '@/shell/PakkiComposerExtras.js';
import { PakkiComposerToolbar } from '@/shell/PakkiComposerToolbar.js';
import composerStyles from '@/shell/pakki-composer.module.scss';

const VISIBILITY_CYCLE: readonly PakkiNoteVisibility[] = ['public', 'home', 'followers', 'specified'];

const PostFormDialogBody = memo(({ formProps }: { formProps: PostFormProps }) => {
	const account = getAccount();
	const instance = getInstance();
	const maxNoteTextLength = instance.maxNoteTextLength ?? 3000;

	const [initialState] = useState(() => buildPostFormInitialState(formProps, account));

	const [text, setText] = useState(initialState.text);
	const [cwOpen, setCwOpen] = useState(initialState.cwOpen);
	const [cw, setCw] = useState(initialState.cw);
	const [visibility, setVisibility] = useState<PakkiNoteVisibility>(initialState.visibility);
	const [localOnly, setLocalOnly] = useState(initialState.localOnly);
	const [attachedFiles, setAttachedFiles] = useState<PakkiAttachedFile[]>(initialState.attachedFiles);
	const [uploadingCount, setUploadingCount] = useState(0);
	const [poll, setPoll] = useState<PakkiPollDraft | null>(initialState.poll);
	const [visibleUsers, setVisibleUsers] = useState(initialState.visibleUsers);
	const [reactionAcceptance, setReactionAcceptance] = useState<PakkiReactionAcceptance>(initialState.reactionAcceptance);
	const [moreToolsOpen, setMoreToolsOpen] = useState(false);
	const [submitting, setSubmitting] = useState(false);

	const textareaRef = useRef<HTMLTextAreaElement | null>(null);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const closingRef = useRef(false);

	const draftPayload = useMemo<PostDraftPayload>(() => ({
		text,
		useCw: cwOpen,
		cw: cwOpen ? cw : null,
		visibility,
		localOnly,
		files: attachedFiles,
		poll,
		visibleUserIds: visibleUsers.map((u) => u.id),
		reactionAcceptance,
	}), [attachedFiles, cw, cwOpen, localOnly, poll, reactionAcceptance, text, visibility, visibleUsers]);

	const {
		draftEligible,
		resolvingRecipients,
		recipientResolveFailed,
		markDraftDirty,
		markSubmitted,
		flushDraftSave,
	} = usePostFormLifecycle({
		formProps,
		accountId: account?.id,
		lookupIds: initialState.lookupIds,
		draftPayload,
		setVisibleUsers,
	});

	const requestClose = useCallback(async (fromBackdrop = false) => {
		if (submitting || closingRef.current) return;
		closingRef.current = true;
		try {
			if (uploadingCount > 0) {
				const ok = await confirmDialog(i18n.ts._postForm.quitInspiteOfThereAreUnuploadedFilesConfirm);
				if (!ok) return;
			} else if (fromBackdrop && !draftEligible) {
				const hasUnsaved = text !== initialState.text
					|| cw !== initialState.cw
					|| cwOpen !== initialState.cwOpen
					|| attachedFiles.length > initialState.attachedFiles.length
					|| poll != null;
				if (hasUnsaved) {
					const ok = await confirmDialog(i18n.ts._imageEffector.discardChangesConfirm);
					if (!ok) return;
				}
			}
			flushDraftSave();
			closePostForm();
		} finally {
			closingRef.current = false;
		}
	}, [
		attachedFiles.length,
		cw,
		cwOpen,
		draftEligible,
		flushDraftSave,
		initialState.attachedFiles.length,
		initialState.cw,
		initialState.cwOpen,
		initialState.text,
		poll,
		submitting,
		text,
		uploadingCount,
	]);

	useEffect(() => {
		textareaRef.current?.focus();
	}, []);

	useEffect(() => {
		const onKey = (ev: KeyboardEvent) => {
			if (ev.key === 'Escape' && !submitting) {
				void requestClose(false);
			}
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [requestClose, submitting]);

	const insertAtCursor = useCallback((snippet: string) => {
		markDraftDirty();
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
	}, [markDraftDirty]);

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
				markDraftDirty();
				setAttachedFiles((prev) => {
					const existing = new Set(prev.map((f) => f.id));
					return [...prev, ...uploaded.filter((f) => !existing.has(f.id))];
				});
			}
		} finally {
			setUploadingCount((c) => Math.max(0, c - rawFiles.length));
		}
	}, [markDraftDirty]);

	const handlePickDrive = useCallback(async () => {
		const files = await openDrivePicker(true);
		if (files.length === 0) return;
		markDraftDirty();
		setAttachedFiles((prev) => {
			const existing = new Set(prev.map((f) => f.id));
			return [...prev, ...files.filter((f) => !existing.has(f.id))];
		});
	}, [markDraftDirty]);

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
		markDraftDirty();
		const lite = toPakkiUserLite(picked);
		setVisibleUsers((prev) => (prev.some((u) => u.id === lite.id) ? prev : [...prev, lite]));
	}, [markDraftDirty]);

	const effectiveLocalOnly = visibility === 'specified' ? false : localOnly;
	const recipientsBlocked = resolvingRecipients || (visibility === 'specified' && recipientResolveFailed);
	const hasContent = canPublishQuickNote({
		text,
		maxLength: maxNoteTextLength,
		filesCount: attachedFiles.length,
		poll,
		submitting,
		uploading: uploadingCount > 0,
	});
	const canSubmit = !recipientsBlocked && (
		hasContent || (Boolean(formProps.renote) && !submitting && uploadingCount === 0 && text.length <= maxNoteTextLength)
	);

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
				setRememberedPublishState(
					visibility,
					visibility !== 'specified' ? effectiveLocalOnly : undefined,
				);
			}
			markSubmitted();
			window.dispatchEvent(new CustomEvent('pakki:note-posted', { detail: res.createdNote }));
			closePostForm();
		} catch (err) {
			await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setSubmitting(false);
		}
	}, [
		account,
		attachedFiles,
		canSubmit,
		cw,
		cwOpen,
		effectiveLocalOnly,
		formProps.channel?.id,
		formProps.renote?.id,
		formProps.reply?.id,
		formProps.specified,
		markSubmitted,
		poll,
		reactionAcceptance,
		text,
		visibility,
		visibleUsers,
	]);

	const title = formProps.reply ? i18n.ts.reply : formProps.renote ? i18n.ts.quote : i18n.ts.note;
	const showAdvancedTools = moreToolsOpen || cwOpen || reactionAcceptance != null || effectiveLocalOnly || visibility === 'specified';

	return (
		<div className={styles.backdrop} onClick={() => void requestClose(true)}>
			<div
				className={cx(styles.dialogBox, styles.postBox)}
				role="dialog"
				aria-modal="true"
				aria-label={title}
				onClick={(ev) => ev.stopPropagation()}
			>
				<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
					<h3 className={styles.dialogTitle}>{title}</h3>
					<button type="button" className={styles.btn} onClick={() => void requestClose(false)} aria-label={i18n.ts.close}>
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
						onChange={(ev) => {
							markDraftDirty();
							setCw(ev.target.value);
						}}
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
					onChange={(ev) => {
						markDraftDirty();
						setText(ev.target.value);
					}}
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
					onRemoveFile={(fileId) => {
						markDraftDirty();
						setAttachedFiles((prev) => prev.filter((f) => f.id !== fileId));
					}}
					onChangePoll={(nextPoll) => {
						markDraftDirty();
						setPoll(nextPoll);
					}}
					onAddRecipient={() => void handleAddRecipient()}
					onRemoveRecipient={(userId) => {
						markDraftDirty();
						setVisibleUsers((prev) => prev.filter((u) => u.id !== userId));
					}}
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
					onTogglePoll={() => {
						markDraftDirty();
						setPoll((prev) => (prev ? null : { choices: ['', ''], multiple: false, expiredAfter: null }));
					}}
					onPickEmoji={(anchorEl) => openReactionPicker(anchorEl, insertAtCursor)}
					onToggleCw={() => {
						markDraftDirty();
						setCwOpen((prev) => !prev);
					}}
					onToggleAdvancedTools={() => setMoreToolsOpen((prev) => !prev)}
					onCycleVisibility={() => {
						markDraftDirty();
						const idx = VISIBILITY_CYCLE.indexOf(visibility);
						setVisibility(VISIBILITY_CYCLE[(idx + 1) % VISIBILITY_CYCLE.length]);
					}}
					onToggleLocalOnly={() => {
						markDraftDirty();
						setLocalOnly((prev) => !prev);
					}}
					onChangeReactionAcceptance={(nextAcc) => {
						markDraftDirty();
						setReactionAcceptance(nextAcc);
					}}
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
	const p = postForm.props;
	const formKey = `${p.reply?.id ?? ''}:${p.renote?.id ?? ''}:${p.channel?.id ?? ''}:${p.specified?.id ?? ''}:${p.initialText ?? ''}`;
	return createPortal(<PostFormDialogBody key={formKey} formProps={p} />, window.document.body);
});
