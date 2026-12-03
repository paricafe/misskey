/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef, useState } from 'react';
import {
	usePakkiCopy,
	usePakkiOverlay,
	usePakkiPreferences,
	usePakkiSession,
} from '../../core/context.js';
import { readString, removeKey, writeString } from '../../core/storage.js';
import { updateDriveFileMeta, uploadDriveFile } from './composer-upload.js';
import styles from './composer.module.scss';
import { PollBuilder } from './PollBuilder.js';
import type { PakkiComposerLaunchOptions } from '../../core/overlay.js';
import type { PakkiVisibility } from '../../core/preferences.js';
import type { PakkiPollDraft } from './PollBuilder.js';
import type { entities } from 'misskey-js';
import type { ClipboardEvent, DragEvent, KeyboardEvent } from 'react';

type UploadQueueItem = {
	localId: string;
	name: string;
	percent: number;
};

export function ComposerForm(props: {
	mode: 'inline' | 'modal';
	options?: PakkiComposerLaunchOptions;
	onSubmitted?: (note: entities.Note) => void;
	onCancel?: () => void;
}) {
	const { store: session, state: sessionState } = usePakkiSession();
	const { state: prefs } = usePakkiPreferences();
	const { store: overlay } = usePakkiOverlay();
	const { t, format } = usePakkiCopy();

	const editingNote = props.options?.editingNote ?? null;
	const replyTarget = props.options?.reply ?? null;
	const renoteTarget = props.options?.renote ?? null;
	const isFreshDraft = !editingNote && !replyTarget && !renoteTarget && !props.options?.initialText;

	const [text, setText] = useState<string>(() => {
		if (editingNote) return editingNote.text ?? '';
		if (props.options?.initialText != null) return props.options.initialText;
		if (replyTarget) {
			const acc = replyTarget.user.host ? `@${replyTarget.user.username}@${replyTarget.user.host} ` : `@${replyTarget.user.username} `;
			return replyTarget.userId === sessionState.account?.id ? '' : acc;
		}
		if (isFreshDraft) return readString('pakkiComposerDraft') ?? '';
		return '';
	});
	const [cw, setCw] = useState<string | null>(() => editingNote?.cw ?? props.options?.initialCw ?? null);
	const [visibility, setVisibility] = useState<PakkiVisibility>(() => (
		props.options?.initialVisibility
		?? (replyTarget?.visibility as PakkiVisibility | undefined)
		?? prefs.defaultVisibility
	));
	const [localOnly, setLocalOnly] = useState<boolean>(() => Boolean(props.options?.initialLocalOnly));
	const [files, setFiles] = useState<entities.DriveFile[]>(() => (
		editingNote?.files ?? props.options?.initialFiles ?? []
	));
	const [uploads, setUploads] = useState<UploadQueueItem[]>([]);
	const [poll, setPoll] = useState<PakkiPollDraft | null>(() => props.options?.initialPoll ?? null);
	const [submitting, setSubmitting] = useState(false);

	const textareaRef = useRef<HTMLTextAreaElement | null>(null);
	const fileInputRef = useRef<HTMLInputElement | null>(null);

	useEffect(() => {
		if (!isFreshDraft) return;
		if (text) writeString('pakkiComposerDraft', text);
		else removeKey('pakkiComposerDraft');
	}, [isFreshDraft, text]);

	useEffect(() => {
		const el = textareaRef.current;
		if (!el) return;
		el.style.height = 'auto';
		el.style.height = `${Math.min(280, Math.max(64, el.scrollHeight))}px`;
	}, [text]);

	const maxLen = sessionState.meta.maxNoteTextLength ?? 3000;
	const charCount = text.length;
	const overLimit = charCount > maxLen;
	const validPoll = poll ? poll.choices.filter((c) => c.trim().length > 0) : null;
	const hasContent = Boolean(
		text.trim().length > 0
		|| files.length > 0
		|| (validPoll && validPoll.length >= 2)
		|| renoteTarget,
	);
	const canSubmit = hasContent && !overLimit && !submitting && uploads.length === 0;

	const ratio = Math.min(1, charCount / Math.max(1, maxLen));
	const ringRadius = 9;
	const circumference = 2 * Math.PI * ringRadius;
	const dashOffset = circumference * (1 - ratio);
	const ringColor = overLimit
		? 'var(--pakki-error)'
		: ratio > 0.85
			? 'var(--pakki-warn)'
			: 'var(--pakki-accent)';

	const insertAtCursor = (snippet: string) => {
		const el = textareaRef.current;
		if (!el) {
			setText((prev) => `${prev}${snippet}`);
			return;
		}
		const start = el.selectionStart ?? text.length;
		const end = el.selectionEnd ?? start;
		const next = `${text.slice(0, start)}${snippet}${text.slice(end)}`;
		setText(next);
		window.requestAnimationFrame(() => {
			el.focus();
			el.setSelectionRange(start + snippet.length, start + snippet.length);
		});
	};

	const uploadIncomingFiles = async (incoming: FileList | File[]) => {
		const client = session.getClient();
		for (const file of Array.from(incoming)) {
			if (files.length >= 16) break;
			const localId = `up-${Date.now()}-${Math.random()}`;
			setUploads((prev) => [...prev, { localId, name: file.name, percent: 0 }]);
			try {
				const created = await uploadDriveFile({
					client,
					file,
					onProgress: (prog) => {
						setUploads((prev) => prev.map((u) => (u.localId === localId ? { ...u, percent: prog.percent } : u)));
					},
				});
				setFiles((prev) => [...prev, created]);
			} catch (err) {
				overlay.toast(err instanceof Error ? err.message : t('composerUploadFailed'), 'error');
			} finally {
				setUploads((prev) => prev.filter((u) => u.localId !== localId));
			}
		}
	};

	const toggleSensitive = async (file: entities.DriveFile) => {
		const prevSensitive = file.isSensitive;
		const next = !prevSensitive;
		setFiles((prev) => prev.map((f) => (f.id === file.id ? { ...f, isSensitive: next } : f)));
		try {
			await updateDriveFileMeta(session.getClient(), file.id, { isSensitive: next });
		} catch (err) {
			setFiles((prev) => prev.map((f) => (f.id === file.id ? { ...f, isSensitive: prevSensitive } : f)));
			overlay.toast(err instanceof Error ? err.message : t('composerUploadFailed'), 'error');
		}
	};

	const editAltText = async (file: entities.DriveFile) => {
		const prevComment = file.comment;
		const next = await overlay.prompt({
			title: t('fileAltPrompt'),
			initialValue: file.comment ?? '',
		});
		if (next == null) return;
		const trimmed = next.trim() || null;
		setFiles((prev) => prev.map((f) => (f.id === file.id ? { ...f, comment: trimmed } : f)));
		try {
			await updateDriveFileMeta(session.getClient(), file.id, { comment: trimmed });
		} catch (err) {
			setFiles((prev) => prev.map((f) => (f.id === file.id ? { ...f, comment: prevComment } : f)));
			overlay.toast(err instanceof Error ? err.message : t('composerUploadFailed'), 'error');
		}
	};

	const handleSubmit = async () => {
		if (!canSubmit) return;
		if (!sessionState.account) {
			overlay.openSignInDialog();
			return;
		}
		setSubmitting(true);
		try {
			const client = session.getClient();
			if (editingNote) {
				const res = await client.request('notes/update', {
					noteId: editingNote.id,
					text: text || null,
					cw: cw != null ? cw : null,
					fileIds: files.map((f) => f.id),
					fileComments: files.map((f) => ({ fileId: f.id, comment: f.comment ?? null })),
				});
				overlay.toast(t('composerUpdated'), 'success');
				props.options?.onSubmitted?.(res.updatedNote);
				props.onSubmitted?.(res.updatedNote);
				return;
			}

			const res = await client.request('notes/create', {
				text: text || null,
				cw: cw != null ? cw : null,
				visibility,
				visibleUserIds: visibility === 'specified'
					? (props.options?.initialVisibleUsers ?? []).map((u) => u.id)
					: undefined,
				localOnly: localOnly || undefined,
				replyId: replyTarget?.id ?? undefined,
				renoteId: renoteTarget?.id ?? undefined,
				fileIds: files.length > 0 ? files.map((f) => f.id) : undefined,
				poll: validPoll && validPoll.length >= 2
					? {
						choices: validPoll,
						multiple: poll!.multiple,
						expiredAfter: poll!.expiredAfter,
					}
					: undefined,
			});
			if (isFreshDraft) removeKey('pakkiComposerDraft');
			setText('');
			setCw(null);
			setFiles([]);
			setPoll(null);
			overlay.toast(t('composerPosted'), 'success');
			props.options?.onSubmitted?.(res.createdNote);
			props.onSubmitted?.(res.createdNote);
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Failed to post note', 'error');
		} finally {
			setSubmitting(false);
		}
	};

	const handleKeyDown = (ev: KeyboardEvent<HTMLTextAreaElement>) => {
		if (ev.key !== 'Enter') return;
		if (ev.metaKey || ev.ctrlKey || (prefs.sendOnEnter && !ev.shiftKey)) {
			ev.preventDefault();
			void handleSubmit();
		}
	};

	const handlePaste = (ev: ClipboardEvent<HTMLTextAreaElement>) => {
		const pastedFiles = ev.clipboardData?.files;
		if (pastedFiles && pastedFiles.length > 0) {
			ev.preventDefault();
			void uploadIncomingFiles(pastedFiles);
		}
	};

	const handleDrop = (ev: DragEvent<HTMLDivElement>) => {
		if (ev.dataTransfer?.files && ev.dataTransfer.files.length > 0) {
			ev.preventDefault();
			void uploadIncomingFiles(ev.dataTransfer.files);
		}
	};

	return (
		<div onDragOver={(ev) => ev.preventDefault()} onDrop={handleDrop}>
			{replyTarget ? (
				<div className={styles.contextPreview}>
					<div className={styles.contextAuthor}>{format('composerReplyTo', { name: replyTarget.user.username })}</div>
					<div>{replyTarget.text}</div>
				</div>
			) : null}

			{renoteTarget ? (
				<div className={styles.contextPreview}>
					<div className={styles.contextAuthor}>{format('composerQuote', { name: renoteTarget.user.username })}</div>
					<div>{renoteTarget.text}</div>
				</div>
			) : null}

			{cw != null ? (
				<input
					type="text"
					className={styles.cwInput}
					placeholder={t('composerCwPlaceholder')}
					value={cw}
					data-pakki-composer-cw="true"
					onChange={(ev) => setCw(ev.target.value)}
				/>
			) : null}

			<div className={styles.composerRow}>
				{sessionState.account?.avatarUrl ? (
					<img src={sessionState.account.avatarUrl} alt="" className={styles.composerAvatar} />
				) : null}
				<div className={styles.textareaWrap}>
					<textarea
						ref={textareaRef}
						autoFocus={props.mode === 'modal'}
						className={styles.composerTextarea}
						placeholder={t('composerPlaceholder')}
						value={text}
						data-pakki-composer-textarea="true"
						onChange={(ev) => setText(ev.target.value)}
						onKeyDown={handleKeyDown}
						onPaste={handlePaste}
					/>
				</div>
			</div>

			{uploads.length > 0 || files.length > 0 ? (
				<div className={styles.attachmentsGrid}>
					{uploads.map((up) => (
						<div key={up.localId} className={styles.attachmentChip}>
							<div className={styles.attachmentMeta}>
								<span className={styles.attachmentName}>{up.name}</span>
								<div className={styles.uploadProgressTrack}>
									<div className={styles.uploadProgressFill} style={{ width: `${up.percent}%` }} />
								</div>
							</div>
						</div>
					))}
					{files.map((file) => (
						<div key={file.id} className={styles.attachmentChip}>
							{file.type.startsWith('image/') ? (
								<img src={file.thumbnailUrl ?? file.url} alt="" className={styles.attachmentThumb} />
							) : (
								<i className="ti ti-file" aria-hidden="true" />
							)}
							<div className={styles.attachmentMeta}>
								<span className={styles.attachmentName}>{file.name}</span>
								<div className={styles.attachmentActions}>
									<button
										type="button"
										className={`${styles.miniPillBtn} ${file.isSensitive ? styles.miniPillActive : ''}`}
										onClick={() => void toggleSensitive(file)}
									>
										{t('fileSensitive')}
									</button>
									<button type="button" className={styles.miniPillBtn} onClick={() => void editAltText(file)}>
										ALT
									</button>
									<button
										type="button"
										className={styles.miniPillBtn}
										aria-label={t('fileRemove')}
										onClick={() => setFiles((prev) => prev.filter((f) => f.id !== file.id))}
									>
										<i className="ti ti-x" aria-hidden="true" />
									</button>
								</div>
							</div>
						</div>
					))}
				</div>
			) : null}

			{poll ? (
				<PollBuilder
					value={poll}
					onChange={setPoll}
					onRemove={() => setPoll(null)}
				/>
			) : null}

			<div className={styles.toolbar}>
				<div className={styles.toolbarGroup}>
					<input
						ref={fileInputRef}
						type="file"
						multiple
						style={{ display: 'none' }}
						onChange={(ev) => {
							if (ev.target.files) void uploadIncomingFiles(ev.target.files);
							ev.target.value = '';
						}}
					/>
					<button
						type="button"
						className={styles.toolBtn}
						title={t('composerAttachFile')}
						onClick={() => fileInputRef.current?.click()}
					>
						<i className="ti ti-upload" aria-hidden="true" />
					</button>
					<button
						type="button"
						className={styles.toolBtn}
						title={t('composerAttachDrive')}
						onClick={() => {
							void overlay.openDrivePicker({ multiple: true, initialSelected: files }).then((picked) => {
								if (picked) setFiles(picked);
							});
						}}
					>
						<i className="ti ti-cloud" aria-hidden="true" />
					</button>
					{!editingNote ? (
						<button
							type="button"
							className={`${styles.toolBtn} ${poll ? styles.toolBtnActive : ''}`}
							title={t('composerAddPoll')}
							data-pakki-composer-poll-toggle="true"
							onClick={() => setPoll((prev) => (prev ? null : { choices: ['', ''], multiple: false, expiredAfter: null }))}
						>
							<i className="ti ti-list-check" aria-hidden="true" />
						</button>
					) : null}
					<button
						type="button"
						className={`${styles.toolBtn} ${cw != null ? styles.toolBtnActive : ''}`}
						title={t('composerAddCw')}
						data-pakki-composer-cw-toggle="true"
						onClick={() => setCw((prev) => (prev == null ? '' : null))}
					>
						CW
					</button>
					<button
						type="button"
						className={styles.toolBtn}
						title={t('composerAddEmoji')}
						onClick={() => overlay.openReactionPicker((emoji) => insertAtCursor(emoji))}
					>
						<i className="ti ti-mood-smile" aria-hidden="true" />
					</button>
					{!editingNote ? (
						<>
							<select
								className={styles.visSelect}
								value={visibility}
								data-pakki-composer-visibility="true"
								onChange={(ev) => setVisibility(ev.target.value as PakkiVisibility)}
							>
								<option value="public">{t('visPublic')}</option>
								<option value="home">{t('visHome')}</option>
								<option value="followers">{t('visFollowers')}</option>
								<option value="specified">{t('visSpecified')}</option>
							</select>
							<button
								type="button"
								className={`${styles.toolBtn} ${localOnly ? styles.toolBtnActive : ''}`}
								title={t('composerLocalOnly')}
								onClick={() => setLocalOnly((v) => !v)}
							>
								<i className="ti ti-rocket-off" aria-hidden="true" />
							</button>
						</>
					) : null}
				</div>

				<div className={styles.submitCluster}>
					<span className={styles.charRingWrap} data-pakki-composer-char-count={charCount}>
						<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
							<circle cx="12" cy="12" r={ringRadius} fill="none" stroke="var(--pakki-surface-control)" strokeWidth="2.4" />
							<circle
								cx="12"
								cy="12"
								r={ringRadius}
								fill="none"
								stroke={ringColor}
								strokeWidth="2.4"
								strokeDasharray={circumference}
								strokeDashoffset={dashOffset}
								transform="rotate(-90 12 12)"
							/>
						</svg>
						{maxLen - charCount <= 200 ? <span>{maxLen - charCount}</span> : null}
					</span>
					{props.onCancel ? (
						<button type="button" className={styles.toolBtn} onClick={props.onCancel}>
							{t('cancel')}
						</button>
					) : null}
					<button
						type="button"
						disabled={!canSubmit}
						className={styles.submitBtn}
						data-pakki-composer-submit="true"
						onClick={() => void handleSubmit()}
					>
						{submitting ? t('composerPosting') : editingNote ? t('composerSave') : t('composerPost')}
					</button>
				</div>
			</div>
		</div>
	);
}
