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
import { getAccount, getInstance } from '@/core/session.js';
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
	publishPostFormNote,
	toAttachedFile,
	toPakkiUserLite,
	usePostFormLifecycle,
} from '@/modals/use-post-form-drafts.js';
import { NoteSimple } from '@/note/NoteSimple.js';
import { cx } from '@/shell/h.js';
import { canPublishQuickNote, isValidCwState } from '@/shell/layout-rules.js';
import { PakkiComposerExtras } from '@/shell/PakkiComposerExtras.js';
import { PakkiComposerToolbar } from '@/shell/PakkiComposerToolbar.js';
import composerStyles from '@/shell/pakki-composer.module.scss';
import { claimZIndex, registerDismissableLayer } from '@/motion/layers.js';
import { Presence } from '@/motion/presence.js';
import { Icon, useDialogFocusTrap } from '@/ui/index.js';
import { useAutosizeTextarea } from '@/ui/use-autosize-textarea.js';

const PostFormDialogBody = memo(({
	formProps,
	open,
	entered,
}: {
	formProps: PostFormProps;
	open: boolean;
	entered: boolean;
}) => {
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
	const scheduledAt = initialState.scheduledAt;
	const [moreToolsOpen, setMoreToolsOpen] = useState(false);
	const [dragOver, setDragOver] = useState(false);
	const [submitting, setSubmitting] = useState(false);

	const dialogRef = useRef<HTMLDivElement | null>(null);
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const closingRef = useRef(false);
	const pointerStartedInsideRef = useRef(false);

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
		scheduledAt,
	}), [attachedFiles, cw, cwOpen, localOnly, poll, reactionAcceptance, scheduledAt, text, visibility, visibleUsers]);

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

	const zIndex = useMemo(() => claimZIndex('modal'), []);

	useEffect(() => {
		if (!open) return;
		return registerDismissableLayer(zIndex, () => {
			if (!submitting) {
				void requestClose(false);
			}
		});
	}, [open, requestClose, submitting, zIndex]);

	useDialogFocusTrap({
		active: open,
		containerRef: dialogRef,
		zIndex,
		initialFocusRef: textareaRef,
	});

	useAutosizeTextarea(textareaRef, text, {
		enabled: open,
		minHeight: 108,
		maxHeight: 340,
	});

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
	const cwValid = isValidCwState(cwOpen, cw);
	const hasContent = canPublishQuickNote({
		text,
		maxLength: maxNoteTextLength,
		filesCount: attachedFiles.length,
		poll,
		submitting,
		uploading: uploadingCount > 0,
		cwOpen,
		cw,
	});
	const canSubmit = open && !recipientsBlocked && cwValid && (
		hasContent || (Boolean(formProps.renote) && !submitting && uploadingCount === 0 && text.length <= maxNoteTextLength)
	);

	const submit = useCallback(async () => {
		if (!open || !canSubmit) return;
		if (!account) {
			await alertDialog(i18n.ts.signinRequired, 'info');
			return;
		}
		setSubmitting(true);
		try {
			await publishPostFormNote({
				formProps,
				account,
				text,
				cwOpen,
				cw,
				visibility,
				effectiveLocalOnly,
				attachedFiles,
				poll,
				visibleUsers,
				reactionAcceptance,
				scheduledAt,
			});
			markSubmitted();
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
		formProps,
		markSubmitted,
		open,
		poll,
		reactionAcceptance,
		scheduledAt,
		text,
		visibility,
		visibleUsers,
	]);

	const title = formProps.reply ? i18n.ts.reply : formProps.renote ? i18n.ts.quote : i18n.ts.note;
	const showAdvancedTools = moreToolsOpen || cwOpen || reactionAcceptance != null;

	return (
		<div
			className={cx(styles.backdrop, entered && styles.backdropEntered)}
			data-pakki-layer-z={zIndex}
			style={{ zIndex, pointerEvents: open ? undefined : 'none' }}
			onPointerDown={(ev) => {
				pointerStartedInsideRef.current = ev.target !== ev.currentTarget;
			}}
			onClick={(ev) => {
				const startedInside = pointerStartedInsideRef.current;
				pointerStartedInsideRef.current = false;
				if (!startedInside && ev.target === ev.currentTarget) {
					void requestClose(true);
				}
			}}
		>
			<div
				ref={dialogRef}
				tabIndex={-1}
				className={cx(
					styles.dialogBox,
					entered && styles.dialogBoxEntered,
					styles.postBox,
					dragOver && composerStyles.composerDragOver,
				)}
				role="dialog"
				aria-modal="true"
				aria-label={title}
				onClick={(ev) => ev.stopPropagation()}
				onDragOver={(ev) => {
					if (!submitting && ev.dataTransfer?.types.includes('Files')) {
						ev.preventDefault();
						setDragOver(true);
					}
				}}
				onDragLeave={(ev) => {
					if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) {
						setDragOver(false);
					}
				}}
				onDrop={(ev) => {
					const hasFiles = Boolean(ev.dataTransfer?.files?.length || ev.dataTransfer?.types.includes('Files'));
					if (!hasFiles) return;
					ev.preventDefault();
					setDragOver(false);
					if (submitting) return;
					const files = ev.dataTransfer?.files ? Array.from(ev.dataTransfer.files) : [];
					if (files.length > 0) void handleUploadFiles(files);
				}}
			>
				<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
					<h3 className={styles.dialogTitle}>{title}</h3>
					<button type="button" className={styles.btn} onClick={() => void requestClose(false)} aria-label={i18n.ts.close}>
						<Icon name="x" size={16} />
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
					onPickEmoji={(anchorEl) => openReactionPicker(anchorEl, insertAtCursor, { mode: 'emoji' })}
					onToggleCw={() => {
						markDraftDirty();
						setCwOpen((prev) => !prev);
					}}
					onToggleAdvancedTools={() => setMoreToolsOpen((prev) => !prev)}
					onChangeVisibility={(next) => {
						markDraftDirty();
						const nextLocalOnly = next === 'specified' ? false : localOnly;
						setVisibility(next);
						if (next === 'specified' && localOnly) {
							setLocalOnly(false);
						}
						if (getPref('rememberNoteVisibility') && !formProps.reply && !formProps.channel && !formProps.specified) {
							setRememberedPublishState(next, nextLocalOnly);
						}
					}}
					disablePublic={Boolean(account?.isSilenced)}
					lockSpecified={formProps.reply?.visibility === 'specified'}
					onToggleLocalOnly={() => {
						markDraftDirty();
						const nextLocalOnly = !localOnly;
						setLocalOnly(nextLocalOnly);
						if (getPref('rememberNoteVisibility') && !formProps.reply && !formProps.channel && !formProps.specified) {
							setRememberedPublishState(visibility, nextLocalOnly);
						}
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
	const prevPostFormRef = useRef<typeof postForm>(null);
	const seqRef = useRef(0);
	const lastRef = useRef<{ props: PostFormProps; seq: number } | null>(null);
	if (postForm && postForm !== prevPostFormRef.current) {
		seqRef.current += 1;
		lastRef.current = { props: postForm.props, seq: seqRef.current };
	}
	prevPostFormRef.current = postForm;
	const active = lastRef.current;

	return (
		<Presence present={Boolean(postForm)} exitDurationMs={190}>
			{(stage) => active && createPortal(
				<PostFormDialogBody
					key={active.seq}
					formProps={active.props}
					open={Boolean(postForm)}
					entered={stage === 'entered'}
				/>,
				window.document.body,
			)}
		</Presence>
	);
});
