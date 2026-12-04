/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { i18n } from '@/core/i18n.js';
import { getOverlaySnapshot } from '@/core/overlay.js';
import { getPref, setRememberedPublishState } from '@/core/preferences.js';
import { getAccount } from '@/core/session.js';
import type {
	PakkiAttachedFile,
	PakkiBridgeActions,
	PakkiNoteVisibility,
	PakkiPollDraft,
	PakkiQuickNotePayload,
	PakkiReactionAcceptance,
	PakkiSnapshot,
	PakkiUserLite,
} from '@/core/types.js';
import { getTopDismissableLayerZIndex } from '@/motion/layers.js';
import { cx } from '@/shell/h.js';
import { canPublishQuickNote, isValidPollDraft } from '@/shell/layout-rules.js';
import { PakkiComposerExtras } from '@/shell/PakkiComposerExtras.js';
import { PakkiComposerToolbar } from '@/shell/PakkiComposerToolbar.js';
import composerStyles from '@/shell/pakki-composer.module.scss';
import { useAutosizeTextarea } from '@/ui/use-autosize-textarea.js';

type PakkiQuickComposerProps = {
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
};

export const PakkiQuickComposer = memo<PakkiQuickComposerProps>(({ snapshot, actions }) => {
	const user = snapshot.user;
	const [expanded, setExpanded] = useState(false);
	const [moreToolsOpen, setMoreToolsOpen] = useState(false);
	const [text, setText] = useState('');
	const [cwOpen, setCwOpen] = useState(false);
	const [cw, setCw] = useState('');
	const [visibility, setVisibility] = useState<PakkiNoteVisibility>(snapshot.defaultVisibility);
	const [localOnly, setLocalOnly] = useState(snapshot.defaultLocalOnly);
	const [attachedFiles, setAttachedFiles] = useState<PakkiAttachedFile[]>([]);
	const [uploadingCount, setUploadingCount] = useState(0);
	const [poll, setPoll] = useState<PakkiPollDraft | null>(null);
	const [visibleUsers, setVisibleUsers] = useState<PakkiUserLite[]>([]);
	const [reactionAcceptance, setReactionAcceptance] = useState<PakkiReactionAcceptance>(null);
	const [dragOver, setDragOver] = useState(false);
	const [submitting, setSubmitting] = useState(false);

	const sectionRef = useRef<HTMLElement | null>(null);
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const holdingOpenRef = useRef(false);

	const hasDraftContent = text.length > 0
		|| attachedFiles.length > 0
		|| poll != null
		|| cwOpen
		|| visibleUsers.length > 0
		|| reactionAcceptance != null
		|| uploadingCount > 0;
	const isExpanded = expanded || hasDraftContent;
	const canAutoSyncDefaults = !expanded && text === '' && attachedFiles.length === 0 && poll == null;

	useEffect(() => {
		if (canAutoSyncDefaults) {
			setVisibility(snapshot.defaultVisibility);
		}
	}, [canAutoSyncDefaults, snapshot.defaultVisibility]);

	useEffect(() => {
		if (canAutoSyncDefaults) {
			setLocalOnly(snapshot.defaultLocalOnly);
		}
	}, [canAutoSyncDefaults, snapshot.defaultLocalOnly]);

	useAutosizeTextarea(textareaRef, text, {
		enabled: isExpanded,
		minHeight: 54,
		maxHeight: 280,
	});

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
		setUploadingCount((prev) => prev + rawFiles.length);
		try {
			const uploaded = await actions.uploadFiles(rawFiles);
			if (uploaded.length > 0) {
				setAttachedFiles((prev) => {
					const existing = new Set(prev.map((f) => f.id));
					return [...prev, ...uploaded.filter((f) => !existing.has(f.id))];
				});
			}
		} finally {
			setUploadingCount((prev) => Math.max(0, prev - rawFiles.length));
		}
	}, [actions]);

	const handlePickDrive = useCallback(async () => {
		holdingOpenRef.current = true;
		try {
			const files = await actions.pickDriveFiles();
			if (files.length === 0) return;
			setAttachedFiles((prev) => {
				const existing = new Set(prev.map((f) => f.id));
				return [...prev, ...files.filter((f) => !existing.has(f.id))];
			});
		} finally {
			holdingOpenRef.current = false;
		}
	}, [actions]);

	const handleToggleSensitive = useCallback(async (fileId: string) => {
		const target = attachedFiles.find((f) => f.id === fileId);
		if (!target) return;
		const nextVal = !target.isSensitive;
		const ok = await actions.toggleFileSensitive(fileId, nextVal);
		if (ok) {
			setAttachedFiles((prev) => prev.map((f) => f.id === fileId ? { ...f, isSensitive: nextVal } : f));
		}
	}, [actions, attachedFiles]);

	const handleEditCaption = useCallback(async (fileId: string) => {
		const target = attachedFiles.find((f) => f.id === fileId);
		if (!target) return;
		const nextComment = await actions.editFileCaption(fileId, target.comment);
		if (nextComment !== undefined) {
			setAttachedFiles((prev) => prev.map((f) => f.id === fileId ? { ...f, comment: nextComment } : f));
		}
	}, [actions, attachedFiles]);

	const handleAddRecipient = useCallback(async () => {
		holdingOpenRef.current = true;
		try {
			const picked = await actions.pickUser();
			if (!picked) return;
			setVisibleUsers((prev) => prev.some((u) => u.id === picked.id) ? prev : [...prev, picked]);
		} finally {
			holdingOpenRef.current = false;
		}
	}, [actions]);

	const handlePickEmoji = useCallback((anchorEl: HTMLElement | null) => {
		holdingOpenRef.current = true;
		actions.pickEmoji(anchorEl, (emoji) => {
			holdingOpenRef.current = false;
			insertAtCursor(emoji);
		});
		window.requestAnimationFrame(() => {
			if (getTopDismissableLayerZIndex() > 0) {
				holdingOpenRef.current = false;
			} else {
				window.setTimeout(() => {
					holdingOpenRef.current = false;
				}, 0);
			}
		});
	}, [actions, insertAtCursor]);

	const effectiveVisibility = visibility;
	const effectiveLocalOnly = effectiveVisibility === 'specified' ? false : localOnly;

	const handleChangeVisibility = useCallback((nextVisibility: PakkiNoteVisibility) => {
		const nextLocalOnly = nextVisibility === 'specified' ? false : localOnly;
		setVisibility(nextVisibility);
		if (nextVisibility === 'specified') {
			setLocalOnly(false);
		}
		if (getPref('rememberNoteVisibility')) {
			setRememberedPublishState(nextVisibility, nextLocalOnly);
		}
	}, [localOnly]);

	const handleToggleLocalOnly = useCallback(() => {
		if (visibility === 'specified') {
			setLocalOnly(false);
			if (getPref('rememberNoteVisibility')) {
				setRememberedPublishState(visibility, false);
			}
			return;
		}
		const nextLocalOnly = !localOnly;
		setLocalOnly(nextLocalOnly);
		if (getPref('rememberNoteVisibility')) {
			setRememberedPublishState(visibility, nextLocalOnly);
		}
	}, [localOnly, visibility]);

	const openFullEditor = useCallback(() => {
		void actions.openCompose({
			initialText: text || undefined,
			initialCw: cwOpen ? cw : undefined,
			initialVisibility: effectiveVisibility,
			initialLocalOnly: effectiveLocalOnly,
			// PostFormProps types full entities, while buildPostFormInitialState only maps PakkiAttachedFile / PakkiUserLite fields.
			...(attachedFiles.length > 0 ? { initialFiles: attachedFiles as unknown as Misskey.entities.DriveFile[] } : {}),
			...(effectiveVisibility === 'specified' && visibleUsers.length > 0
				? { initialVisibleUsers: visibleUsers as unknown as Misskey.entities.User[] }
				: {}),
		});
	}, [actions, attachedFiles, cw, cwOpen, effectiveLocalOnly, effectiveVisibility, text, visibleUsers]);

	const canSubmit = canPublishQuickNote({
		text,
		maxLength: snapshot.maxNoteTextLength,
		filesCount: attachedFiles.length,
		poll,
		submitting,
		uploading: uploadingCount > 0,
		cwOpen,
		cw,
	});

	const submitNote = useCallback(async () => {
		if (!canSubmit) return;
		setSubmitting(true);
		const payload: PakkiQuickNotePayload = {
			text,
			cw: cwOpen && cw.trim().length > 0 ? cw : null,
			visibility: effectiveVisibility,
			localOnly: effectiveLocalOnly,
		};
		if (attachedFiles.length > 0) {
			payload.fileIds = attachedFiles.map((f) => f.id);
		}
		if (poll && isValidPollDraft(poll)) {
			payload.poll = {
				choices: poll.choices.map((c) => c.trim()),
				multiple: poll.multiple,
				...(poll.expiredAfter ? { expiredAfter: poll.expiredAfter } : {}),
			};
		}
		if (effectiveVisibility === 'specified' && visibleUsers.length > 0) {
			payload.visibleUserIds = visibleUsers.map((u) => u.id);
		}
		if (reactionAcceptance !== null) {
			payload.reactionAcceptance = reactionAcceptance;
		}

		const ok = await actions.publishQuickNote(payload);
		setSubmitting(false);
		if (ok) {
			setText('');
			setCw('');
			setCwOpen(false);
			setAttachedFiles([]);
			setPoll(null);
			setVisibleUsers([]);
			setReactionAcceptance(null);
			setMoreToolsOpen(false);
			setExpanded(false);
		}
	}, [
		actions,
		attachedFiles,
		canSubmit,
		cw,
		cwOpen,
		effectiveLocalOnly,
		effectiveVisibility,
		poll,
		reactionAcceptance,
		text,
		visibleUsers,
	]);

	if (!snapshot.isTimelineRoute || !user || snapshot.viewport === 'mobile') {
		return null;
	}

	const showAdvancedTools = moreToolsOpen || cwOpen || reactionAcceptance != null;

	return (
		<section
			ref={sectionRef}
			className={cx(
				composerStyles.composer,
				!isExpanded && composerStyles.composerIdle,
				dragOver && composerStyles.composerDragOver,
			)}
			aria-label={i18n.ts.note}
			data-pakki-composer-expanded={isExpanded ? 'true' : 'false'}
			onDragOver={(ev) => {
				if (ev.dataTransfer?.types.includes('Files')) {
					ev.preventDefault();
					setDragOver(true);
					setExpanded(true);
				}
			}}
			onDragLeave={(ev) => {
				if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) {
					setDragOver(false);
				}
			}}
			onDrop={(ev) => {
				ev.preventDefault();
				setDragOver(false);
				setExpanded(true);
				const files = ev.dataTransfer?.files ? Array.from(ev.dataTransfer.files) : [];
				if (files.length > 0) void handleUploadFiles(files);
			}}
			onBlur={(ev) => {
				if (
					hasDraftContent
					|| holdingOpenRef.current
					|| getTopDismissableLayerZIndex() > 0
					|| getOverlaySnapshot().modals.reactionPicker != null
				) return;
				const nextTarget = ev.relatedTarget;
				if (nextTarget instanceof Node && sectionRef.current?.contains(nextTarget)) return;
				setExpanded(false);
				setMoreToolsOpen(false);
			}}
		>
			<img src={user.avatarUrl} alt={user.name ?? user.username} className={composerStyles.composerAvatar} />
			<div className={composerStyles.composerBody}>
				{isExpanded && (
					<div
						className={cx(composerStyles.cwReveal, cwOpen && composerStyles.cwRevealOpen)}
						inert={!cwOpen ? true : undefined}
					>
						<div className={composerStyles.cwInner}>
							<input
								type="text"
								value={cw}
								disabled={submitting}
								tabIndex={cwOpen ? undefined : -1}
								className={composerStyles.cwInput}
								placeholder={i18n.ts.annotation}
								aria-label={i18n.ts.annotation}
								onChange={(ev) => setCw(ev.target.value)}
							/>
						</div>
					</div>
				)}

				<textarea
					ref={textareaRef}
					value={text}
					disabled={submitting}
					rows={isExpanded ? 2 : 1}
					className={cx(composerStyles.composerTextarea, !isExpanded && composerStyles.composerTextareaIdle)}
					placeholder={i18n.ts._postForm._placeholders.a}
					aria-label={i18n.ts.note}
					data-pakki-quick-composer-input="true"
					onFocus={() => setExpanded(true)}
					onClick={() => setExpanded(true)}
					onChange={(ev) => setText(ev.target.value)}
					onPaste={(ev) => {
						const pastedFiles = ev.clipboardData?.files ? Array.from(ev.clipboardData.files) : [];
						if (pastedFiles.length > 0) {
							setExpanded(true);
							void handleUploadFiles(pastedFiles);
						}
					}}
					onKeyDown={(ev) => {
						if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
							ev.preventDefault();
							void submitNote();
						}
					}}
				/>

				{isExpanded && (
					<PakkiComposerExtras
						attachedFiles={attachedFiles}
						uploadingCount={uploadingCount}
						poll={poll}
						visibility={effectiveVisibility}
						visibleUsers={visibleUsers}
						submitting={submitting}
						onToggleSensitive={(fileId) => void handleToggleSensitive(fileId)}
						onEditCaption={(fileId) => void handleEditCaption(fileId)}
						onRemoveFile={(fileId) => setAttachedFiles((prev) => prev.filter((f) => f.id !== fileId))}
						onChangePoll={setPoll}
						onAddRecipient={() => void handleAddRecipient()}
						onRemoveRecipient={(userId) => setVisibleUsers((prev) => prev.filter((u) => u.id !== userId))}
					/>
				)}

				<input
					ref={fileInputRef}
					type="file"
					multiple={true}
					accept="image/*,video/*,audio/*,*/*"
					style={{ display: 'none' }}
					onChange={(ev) => {
						holdingOpenRef.current = false;
						const chosen = ev.target.files ? Array.from(ev.target.files) : [];
						ev.target.value = '';
						if (chosen.length > 0) void handleUploadFiles(chosen);
					}}
				/>

				{isExpanded && (
					<PakkiComposerToolbar
						submitting={submitting}
						hasPoll={poll != null}
						cwOpen={cwOpen}
						showAdvancedTools={showAdvancedTools}
						visibility={effectiveVisibility}
						localOnly={effectiveLocalOnly}
						reactionAcceptance={reactionAcceptance}
						maxLength={snapshot.maxNoteTextLength}
						textLength={text.length}
						canSubmit={canSubmit}
						onClickUpload={() => {
							holdingOpenRef.current = true;
							window.addEventListener('focus', () => {
								holdingOpenRef.current = false;
							}, { once: true });
							fileInputRef.current?.click();
						}}
						onPickDrive={() => void handlePickDrive()}
						onTogglePoll={() => setPoll((prev) => prev ? null : { choices: ['', ''], multiple: false, expiredAfter: null })}
						onPickEmoji={handlePickEmoji}
						onToggleCw={() => setCwOpen((prev) => !prev)}
						onToggleAdvancedTools={() => setMoreToolsOpen((prev) => !prev)}
						onChangeVisibility={handleChangeVisibility}
						disablePublic={Boolean(getAccount()?.isSilenced)}
						onToggleLocalOnly={handleToggleLocalOnly}
						onChangeReactionAcceptance={setReactionAcceptance}
						onOpenFullEditor={openFullEditor}
						onSubmit={() => void submitNote()}
					/>
				)}
			</div>
		</section>
	);
});
