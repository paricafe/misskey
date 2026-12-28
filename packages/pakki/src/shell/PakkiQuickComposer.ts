/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { attachEditorAutocomplete } from '../composer/autocomplete-controller.js';
import { PakkiPostFormEmojiEditor } from '../composer/PakkiPostFormEmojiEditor.js';
import { PAKKI_EASING, shouldAnimatePakki } from '../core/pakki-motion.js';
import { i18n } from '../core/runtime.js';
import { cx, h } from './h.js';
import { canPublishQuickNote, isValidPollDraft } from './layout-rules.js';
import { PakkiComposerExtras } from './PakkiComposerExtras.js';
import { PakkiComposerToolbar } from './PakkiComposerToolbar.js';
import { resolvePakkiStaticAvatarUrl } from '../ui/PakkiAvatar.js';
import composerStyles from './pakki-composer.module.scss';
import type { PakkiPostFormEmojiEditorHandle } from '../composer/PakkiPostFormEmojiEditor.js';
import type {
	PakkiBridgeActions,
	PakkiComposeDraft,
	PakkiQuickNotePayload,
	PakkiSnapshot,
	PakkiTextSelection,
} from '../core/types.js';

type PakkiQuickComposerProps = {
	snapshot: PakkiSnapshot;
	isTimelineRoute?: boolean;
	actions: PakkiBridgeActions;
};

function emptyDraft(snapshot: PakkiSnapshot): PakkiComposeDraft {
	return {
		text: '', cw: null, useCw: false,
		visibility: snapshot.defaultVisibility, localOnly: snapshot.defaultLocalOnly,
		files: [], poll: null, visibleUsers: [], reactionAcceptance: null,
		scheduledAt: null, quoteId: null, hashtags: '', withHashtags: false,
		replyTargetNote: null, renoteTargetNote: null, targetChannel: null,
		serverDraftId: null, postAccount: null,
	};
}

export const PakkiQuickComposer = memo<PakkiQuickComposerProps>(({ snapshot, isTimelineRoute, actions }) => {
	const user = snapshot.user;
	const [expanded, setExpanded] = useState(false);
	const [moreToolsOpen, setMoreToolsOpen] = useState(false);
	const [draft, setDraft] = useState(() => emptyDraft(snapshot));
	const { text, cw, useCw: cwOpen, visibility, localOnly, files: attachedFiles, poll, visibleUsers, reactionAcceptance } = draft;
	const [editor, setEditor] = useState<'quick' | 'full' | 'returning'>('quick');
	const fullEditorOpen = editor !== 'quick';
	const [uploadingCount, setUploadingCount] = useState(0);
	const [dragOver, setDragOver] = useState(false);
	const [submitting, setSubmitting] = useState(false);

	const returnedSelection = useRef<PakkiTextSelection | null>(null);
	const sectionRef = useRef<HTMLElement | null>(null);
	const editorRef = useRef<PakkiPostFormEmojiEditorHandle | null>(null);
	const [editorKey, setEditorKey] = useState(0);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const holdingOpenRef = useRef(false);

	const onTimeline = (isTimelineRoute ?? snapshot.isTimelineRoute) && snapshot.timelineSrc !== 'event' && !!user && snapshot.viewport !== 'mobile';
	const hasDraftContent = text.length > 0 || attachedFiles.length > 0 || poll != null || cwOpen
		|| reactionAcceptance != null || visibleUsers.length > 0 || uploadingCount > 0;
	const needsFullEditor = Boolean(draft.scheduledAt || draft.quoteId || draft.replyTargetNote || draft.renoteTargetNote
		|| draft.targetChannel || draft.serverDraftId || draft.postAccount || (draft.withHashtags && draft.hashtags.trim()));
	const isExpanded = expanded || hasDraftContent || needsFullEditor;

	useEffect(() => {
		setDraft((prev) => ({ ...prev, visibility: snapshot.defaultVisibility, localOnly: snapshot.defaultLocalOnly }));
	}, [snapshot.defaultVisibility, snapshot.defaultLocalOnly]);

	useLayoutEffect(() => {
		const input = editorRef.current;
		if (!input || fullEditorOpen || !returnedSelection.current) return;
		const { start, end } = returnedSelection.current;
		returnedSelection.current = null;
		input.focus({ preventScroll: true });
		input.setSelectionRange(start, end);
	}, [fullEditorOpen, onTimeline]);

	const updateText = useCallback((next: string) => setDraft(prev => ({ ...prev, text: next })), []);

	useEffect(() => {
		if (!onTimeline || fullEditorOpen) return;
		const autocomplete = attachEditorAutocomplete(editorRef.current, updateText, { onlyType: ['mfmTag', 'mfmParam'] });
		return () => autocomplete?.detach();
	}, [editorKey, fullEditorOpen, onTimeline, updateText]);

	const extrasOffsets = useRef(new Map<HTMLElement, number>());
	const measureComposer = useCallback(() => {
		const frame = sectionRef.current;
		const content = frame?.firstElementChild;
		if (!frame || !content) return;
		const height = `${content.getBoundingClientRect().height}px`;
		const offsets = new Map<HTMLElement, number>();
		for (const item of content.querySelectorAll<HTMLElement>('[data-pakki-composer-extra]')) {
			offsets.set(item, item.offsetTop);
		}
		if (frame.style.height !== height) frame.style.height = height;
		for (const [item, top] of offsets) {
			const previous = extrasOffsets.current.get(item);
			if (previous != null && previous !== top && item.animate && shouldAnimatePakki()) {
				item.animate([{ translate: `0 ${previous - top}px` }, { translate: '0 0' }], {
					duration: 240, easing: PAKKI_EASING.settle,
				});
			}
		}
		extrasOffsets.current = offsets;
	}, []);

	useLayoutEffect(() => {
		const frame = sectionRef.current;
		const content = frame?.firstElementChild;
		if (!frame || !content || !snapshot.animation || !shouldAnimatePakki() || typeof ResizeObserver === 'undefined') return;
		measureComposer();
		const observer = new ResizeObserver(measureComposer);
		observer.observe(content);
		return () => {
			observer.disconnect();
			extrasOffsets.current.clear();
			frame.style.removeProperty('height');
		};
	}, [onTimeline, snapshot.animation, measureComposer]);

	useLayoutEffect(() => {
		if (sectionRef.current?.style.height) measureComposer();
	}, [attachedFiles.length, cwOpen, isExpanded, measureComposer, moreToolsOpen, uploadingCount, visibility]);

	const appendFiles = useCallback((files: PakkiComposeDraft['files']) => {
		if (!files.length) return;
		setDraft((prev) => {
			const existing = new Set(prev.files.map((file) => file.id));
			return { ...prev, files: [...prev.files, ...files.filter((file) => !existing.has(file.id))] };
		});
	}, []);

	const handleUploadFiles = useCallback(async (rawFiles: File[]) => {
		if (rawFiles.length === 0) return;
		setUploadingCount((prev) => prev + rawFiles.length);
		try {
			appendFiles(await actions.uploadFiles(rawFiles));
		} finally {
			setUploadingCount((prev) => Math.max(0, prev - rawFiles.length));
		}
	}, [actions, appendFiles]);

	const handlePickDrive = useCallback(async () => {
		appendFiles(await actions.pickDriveFiles());
	}, [actions, appendFiles]);

	const handleToggleSensitive = useCallback(async (fileId: string) => {
		const target = attachedFiles.find((f) => f.id === fileId);
		if (!target) return;
		const nextVal = !target.isSensitive;
		const ok = await actions.toggleFileSensitive(fileId, nextVal);
		if (ok) {
			setDraft((prev) => ({ ...prev, files: prev.files.map((f) => f.id === fileId ? { ...f, isSensitive: nextVal } : f) }));
		}
	}, [actions, attachedFiles]);

	const handleEditCaption = useCallback(async (fileId: string) => {
		const target = attachedFiles.find((f) => f.id === fileId);
		if (!target) return;
		const nextComment = await actions.editFileCaption(fileId, target.comment);
		if (nextComment !== undefined) {
			setDraft((prev) => ({ ...prev, files: prev.files.map((f) => f.id === fileId ? { ...f, comment: nextComment } : f) }));
		}
	}, [actions, attachedFiles]);

	const handleAddRecipient = useCallback(async () => {
		const picked = await actions.pickUser();
		if (!picked) return;
		setDraft((prev) => prev.visibleUsers.some((u) => u.id === picked.id) ? prev : { ...prev, visibleUsers: [...prev.visibleUsers, picked] });
	}, [actions]);

	const handlePickEmoji = useCallback((anchorEl: HTMLElement | null) => {
		holdingOpenRef.current = true;
		actions.pickEmoji(anchorEl, (emoji) => {
			holdingOpenRef.current = false;
			editorRef.current?.insertText(emoji);
		});
		window.setTimeout(() => {
			holdingOpenRef.current = false;
		}, 350);
	}, [actions]);

	const effectiveLocalOnly = visibility === 'specified' ? false : localOnly;

	const finishPost = useCallback(() => {
		returnedSelection.current = null;
		setDraft(emptyDraft(snapshot));
		// Do not carry undo history across published notes.
		setEditorKey(key => key + 1);
		setMoreToolsOpen(false);
		setExpanded(false);
	}, [snapshot]);

	const openFullEditor = useCallback(async () => {
		const anchor = sectionRef.current;
		const el = editorRef.current;
		if (!anchor || !el || uploadingCount || submitting || fullEditorOpen) return;
		holdingOpenRef.current = true;
		setEditor('full');
		try {
			await actions.openCompose({
				quickCompose: {
					anchor,
					draft: { ...draft, localOnly: effectiveLocalOnly },
					selection: { start: el.selectionStart, end: el.selectionEnd },
					onReturn: (next, selection) => {
						setEditor('returning');
						returnedSelection.current = selection;
						setDraft(next);
						setExpanded(true);
					},
					onPosted: () => {
						setEditor('returning');
						finishPost();
					},
				},
			});
		} finally {
			holdingOpenRef.current = false;
			setEditor('quick');
		}
	}, [actions, draft, effectiveLocalOnly, finishPost, fullEditorOpen, submitting, uploadingCount]);

	const handlePickVisibility = useCallback((anchorEl: HTMLElement | null) => {
		if (!actions.pickVisibility) return;
		holdingOpenRef.current = true;
		actions.pickVisibility(anchorEl, {
			visibility,
			localOnly: effectiveLocalOnly,
		}, (next) => {
			holdingOpenRef.current = false;
			setDraft((prev) => ({ ...prev, visibility: next.visibility, localOnly: next.localOnly }));
			setExpanded(true);
		});
		window.setTimeout(() => {
			holdingOpenRef.current = false;
		}, 350);
	}, [actions, effectiveLocalOnly, visibility]);

	const canSubmit = !needsFullEditor && !fullEditorOpen
		&& (visibility !== 'specified' || visibleUsers.length > 0)
		&& canPublishQuickNote({
			text,
			maxLength: snapshot.maxNoteTextLength,
			filesCount: attachedFiles.length,
			poll,
			submitting,
			uploading: uploadingCount > 0,
		});

	const submitNote = useCallback(async () => {
		if (!canSubmit) return;
		setSubmitting(true);
		const payload: PakkiQuickNotePayload = {
			text,
			cw: cwOpen && cw?.trim() ? cw : null,
			visibility,
			localOnly: effectiveLocalOnly,
		};
		if (attachedFiles.length > 0) {
			payload.fileIds = attachedFiles.map((f) => f.id);
		}
		if (poll && isValidPollDraft(poll)) {
			payload.poll = {
				choices: poll.choices.map((c) => c.trim()),
				multiple: poll.multiple,
				...(poll.expiresAt ? { expiresAt: poll.expiresAt } : {}),
				...(poll.expiredAfter ? { expiredAfter: poll.expiredAfter } : {}),
			};
		}
		if (visibility === 'specified' && visibleUsers.length > 0) {
			payload.visibleUserIds = visibleUsers.map((u) => u.id);
		}
		if (reactionAcceptance !== null) {
			payload.reactionAcceptance = reactionAcceptance;
		}

		try {
			if (await actions.publishQuickNote(payload)) finishPost();
		} finally {
			setSubmitting(false);
		}
	}, [
		finishPost,
		actions,
		attachedFiles,
		canSubmit,
		cw,
		cwOpen,
		effectiveLocalOnly,
		visibility,
		poll,
		reactionAcceptance,
		text,
		visibleUsers,
	]);

	if (!onTimeline) {
		return null;
	}

	return h('section', {
		ref: sectionRef,
		inert: fullEditorOpen,
		className: cx(
			composerStyles.composer,
			!isExpanded && composerStyles.composerIdle,
			editor === 'full' && composerStyles.composerInDialog,
			snapshot.animation && composerStyles.composerAnimated,
			dragOver && composerStyles.composerDragOver,
		),
		'aria-label': i18n.ts.note,
		'data-pakki-composer-expanded': isExpanded ? 'true' : 'false',
		onDragOver: (ev) => {
			if (!submitting && !fullEditorOpen && ev.dataTransfer?.types.includes('Files')) {
				ev.preventDefault();
				setDragOver(true);
				setExpanded(true);
			}
		},
		onDragLeave: () => setDragOver(false),
		onDrop: (ev) => {
			ev.preventDefault();
			setDragOver(false);
			if (submitting || fullEditorOpen) return;
			setExpanded(true);
			const files = ev.dataTransfer?.files ? Array.from(ev.dataTransfer.files) : [];
			if (files.length > 0) void handleUploadFiles(files);
		},
		onBlur: (ev) => {
			if (hasDraftContent || needsFullEditor || holdingOpenRef.current) return;
			const nextTarget = ev.relatedTarget;
			if (nextTarget instanceof Node && sectionRef.current?.contains(nextTarget)) return;
			setExpanded(false);
			setMoreToolsOpen(false);
		},
	},
	h('div', { className: composerStyles.composerInner },
		h('img', {
			src: resolvePakkiStaticAvatarUrl(user.avatarUrl, Boolean(snapshot.useStaticAvatars), actions.getStaticImageUrl) ?? user.avatarUrl,
			alt: user.name ?? user.username,
			className: composerStyles.composerAvatar,
		}),
		h('div', { className: composerStyles.composerBody },
			h(PakkiPostFormEmojiEditor, {
				key: editorKey,
				ref: editorRef,
				quickCompose: true,
				value: text,
				disabled: submitting,
				className: composerStyles.composerEditor,
				placeholder: i18n.ts._postForm._placeholders.a,
				ariaLabel: i18n.ts.note,
				onFocus: () => setExpanded(true),
				onChange: updateText,
				onPaste: (ev) => {
					const pastedFiles = ev.clipboardData?.files ? Array.from(ev.clipboardData.files) : [];
					if (pastedFiles.length > 0) {
						setExpanded(true);
						void handleUploadFiles(pastedFiles);
					}
				},
				onKeyDown: (ev) => {
					if (!ev.nativeEvent.isComposing && (ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
						ev.preventDefault();
						if (needsFullEditor) void openFullEditor();
						else void submitNote();
					}
				},
			}),

			h('input', {
				ref: fileInputRef,
				type: 'file',
				multiple: true,
				accept: 'image/*,video/*,audio/*,*/*',
				style: { display: 'none' },
				onChange: (ev) => {
					const chosen = ev.target.files ? Array.from(ev.target.files) : [];
					ev.target.value = '';
					if (chosen.length > 0) void handleUploadFiles(chosen);
				},
			}),

			isExpanded && h(PakkiComposerToolbar, {
				submitting,
				hasPoll: poll != null,
				cwOpen,
				showAdvancedTools: moreToolsOpen,
				canExpand: !submitting && !uploadingCount,
				needsFullEditor,
				visibility,
				localOnly: effectiveLocalOnly,
				reactionAcceptance,
				maxLength: snapshot.maxNoteTextLength,
				textLength: text.length,
				canSubmit,
				onClickUpload: () => fileInputRef.current?.click(),
				onPickDrive: handlePickDrive,
				onAttachmentOpenChange: (open) => { holdingOpenRef.current = open; },
				onTogglePoll: () => setDraft({ ...draft, poll: poll ? null : { choices: ['', ''], multiple: false, expiredAfter: null, expiresAt: null } }),
				onPickEmoji: handlePickEmoji,
				onToggleCw: () => setDraft({ ...draft, useCw: !cwOpen }),
				onToggleAdvancedTools: () => setMoreToolsOpen((prev) => !prev),
				onPickVisibility: handlePickVisibility,
				onChangeReactionAcceptance: (value) => setDraft({ ...draft, reactionAcceptance: value }),
				onOpenFullEditor: openFullEditor,
				onSubmit: () => void submitNote(),
			}),

			isExpanded && cwOpen && h('input', {
				type: 'text',
				value: cw ?? '',
				disabled: submitting,
				className: composerStyles.cwInput,
				'data-pakki-composer-extra': true,
				placeholder: i18n.ts.annotation,
				'aria-label': i18n.ts.annotation,
				onChange: (ev) => setDraft({ ...draft, cw: ev.target.value }),
			}),

			isExpanded && h(PakkiComposerExtras, {
				attachedFiles,
				uploadingCount,
				poll,
				visibility,
				visibleUsers,
				submitting,
				onToggleSensitive: (fileId) => void handleToggleSensitive(fileId),
				onEditCaption: (fileId) => void handleEditCaption(fileId),
				onRemoveFile: (fileId) => setDraft({ ...draft, files: attachedFiles.filter((f) => f.id !== fileId) }),
				onChangePoll: (next) => setDraft({ ...draft, poll: next }),
				onAddRecipient: () => void handleAddRecipient(),
				onRemoveRecipient: (userId) => setDraft({ ...draft, visibleUsers: visibleUsers.filter((u) => u.id !== userId) }),
			}),
		),
	),
	);
});
