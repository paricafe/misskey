/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { cx, h } from './h.js';
import { canPublishQuickNote, isValidPollDraft } from './layout-rules.js';
import { PakkiComposerExtras } from './PakkiComposerExtras.js';
import { PakkiComposerToolbar } from './PakkiComposerToolbar.js';
import composerStyles from './pakki-composer.module.scss';
import type {
	PakkiAttachedFile,
	PakkiBridgeActions,
	PakkiChannelSummary,
	PakkiNoteVisibility,
	PakkiPollDraft,
	PakkiQuickNotePayload,
	PakkiReactionAcceptance,
	PakkiSnapshot,
	PakkiUserLite,
} from './types.js';
import { i18n } from '@/i18n.js';

type PakkiQuickComposerProps = {
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
};

const VISIBILITY_CYCLE: readonly PakkiNoteVisibility[] = ['public', 'home', 'followers', 'specified'];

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
	const [channels, setChannels] = useState<PakkiChannelSummary[]>([]);
	const [selectedChannel, setSelectedChannel] = useState<PakkiChannelSummary | null>(null);
	const [reactionAcceptance, setReactionAcceptance] = useState<PakkiReactionAcceptance>(null);
	const [dragOver, setDragOver] = useState(false);
	const [submitting, setSubmitting] = useState(false);

	const sectionRef = useRef<HTMLElement | null>(null);
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const channelsLoadedRef = useRef(false);
	const holdingOpenRef = useRef(false);

	useEffect(() => {
		setVisibility(snapshot.defaultVisibility);
	}, [snapshot.defaultVisibility]);

	useEffect(() => {
		setLocalOnly(snapshot.defaultLocalOnly);
	}, [snapshot.defaultLocalOnly]);

	useEffect(() => {
		if (!snapshot.isTimelineRoute || !user?.username || channelsLoadedRef.current) return;
		let cancelled = false;
		channelsLoadedRef.current = true;
		void actions.loadMyChannels().then((loaded) => {
			if (!cancelled) {
				setChannels(loaded);
			}
		}).catch(() => {
			if (!cancelled) channelsLoadedRef.current = false;
		});
		return () => {
			cancelled = true;
			channelsLoadedRef.current = false;
		};
	}, [actions, snapshot.isTimelineRoute, user?.username]);

	useEffect(() => {
		const el = textareaRef.current;
		if (!el) return;
		el.style.height = 'auto';
		el.style.height = `${Math.min(el.scrollHeight, 280)}px`;
	}, [text]);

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
		const picked = await actions.pickUser();
		if (!picked) return;
		setVisibleUsers((prev) => prev.some((u) => u.id === picked.id) ? prev : [...prev, picked]);
	}, [actions]);

	const handleMentionUser = useCallback(async () => {
		holdingOpenRef.current = true;
		try {
			const picked = await actions.pickUser();
			if (!picked) return;
			const handle = picked.host ? `@${picked.username}@${picked.host} ` : `@${picked.username} `;
			insertAtCursor(handle);
		} finally {
			holdingOpenRef.current = false;
		}
	}, [actions, insertAtCursor]);

	const handlePickEmoji = useCallback((anchorEl: HTMLElement | null) => {
		holdingOpenRef.current = true;
		actions.pickEmoji(anchorEl, (emoji) => {
			holdingOpenRef.current = false;
			insertAtCursor(emoji);
		});
		window.setTimeout(() => {
			holdingOpenRef.current = false;
		}, 350);
	}, [actions, insertAtCursor]);

	const handleFocusChannels = useCallback(async () => {
		if (channelsLoadedRef.current && channels.length > 0) return;
		channelsLoadedRef.current = true;
		const loaded = await actions.loadMyChannels();
		setChannels(loaded);
	}, [actions, channels.length]);

	const effectiveVisibility: PakkiNoteVisibility = selectedChannel ? 'public' : visibility;
	const effectiveLocalOnly = selectedChannel || effectiveVisibility === 'specified' ? false : localOnly;

	const openFullEditor = useCallback(() => {
		void actions.openCompose({
			initialText: text || undefined,
			initialCw: cwOpen && cw ? cw : undefined,
			initialVisibility: effectiveVisibility,
			initialLocalOnly: effectiveLocalOnly,
		});
	}, [actions, cw, cwOpen, effectiveLocalOnly, effectiveVisibility, text]);

	const handleCycleVisibility = useCallback(() => {
		const idx = VISIBILITY_CYCLE.indexOf(visibility);
		const next = VISIBILITY_CYCLE[(idx + 1) % VISIBILITY_CYCLE.length];
		setVisibility(next);
	}, [visibility]);

	const canSubmit = canPublishQuickNote({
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
		if (!selectedChannel && effectiveVisibility === 'specified' && visibleUsers.length > 0) {
			payload.visibleUserIds = visibleUsers.map((u) => u.id);
		}
		if (selectedChannel) {
			payload.channelId = selectedChannel.id;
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
			setSelectedChannel(null);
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
		selectedChannel,
		text,
		visibleUsers,
	]);

	if (!snapshot.isTimelineRoute || !user || snapshot.viewport === 'mobile') {
		return null;
	}

	const hasDraftContent = text.length > 0
		|| attachedFiles.length > 0
		|| poll != null
		|| cwOpen
		|| selectedChannel != null
		|| reactionAcceptance != null
		|| uploadingCount > 0;
	const isExpanded = expanded || hasDraftContent;
	const showAdvancedTools = moreToolsOpen
		|| cwOpen
		|| selectedChannel != null
		|| reactionAcceptance != null
		|| effectiveLocalOnly
		|| effectiveVisibility === 'specified';

	return h('section', {
		ref: sectionRef,
		className: cx(
			composerStyles.composer,
			!isExpanded && composerStyles.composerIdle,
			dragOver && composerStyles.composerDragOver,
		),
		'aria-label': i18n.ts.note,
		'data-pakki-composer-expanded': isExpanded ? 'true' : 'false',
		onDragOver: (ev) => {
			if (ev.dataTransfer?.types.includes('Files')) {
				ev.preventDefault();
				setDragOver(true);
				setExpanded(true);
			}
		},
		onDragLeave: () => setDragOver(false),
		onDrop: (ev) => {
			ev.preventDefault();
			setDragOver(false);
			setExpanded(true);
			const files = ev.dataTransfer?.files ? Array.from(ev.dataTransfer.files) : [];
			if (files.length > 0) void handleUploadFiles(files);
		},
		onBlur: (ev) => {
			if (hasDraftContent || holdingOpenRef.current) return;
			const nextTarget = ev.relatedTarget;
			if (nextTarget instanceof Node && sectionRef.current?.contains(nextTarget)) return;
			setExpanded(false);
			setMoreToolsOpen(false);
		},
	},
	h('img', {
		src: user.avatarUrl,
		alt: user.name ?? user.username,
		className: composerStyles.composerAvatar,
	}),
	h('div', { className: composerStyles.composerBody },
		isExpanded && h('div', {
			className: cx(composerStyles.cwReveal, cwOpen && composerStyles.cwRevealOpen),
			inert: !cwOpen ? true : undefined,
		},
		h('div', { className: composerStyles.cwInner },
			h('input', {
				type: 'text',
				value: cw,
				disabled: submitting,
				tabIndex: cwOpen ? undefined : -1,
				className: composerStyles.cwInput,
				placeholder: i18n.ts.annotation,
				'aria-label': i18n.ts.annotation,
				onChange: (ev) => setCw(ev.target.value),
			}),
		),
		),

		h('textarea', {
			ref: textareaRef,
			value: text,
			disabled: submitting,
			rows: isExpanded ? 2 : 1,
			className: cx(composerStyles.composerTextarea, !isExpanded && composerStyles.composerTextareaIdle),
			placeholder: i18n.ts._postForm._placeholders.a,
			'aria-label': i18n.ts.note,
			'data-pakki-quick-composer-input': 'true',
			onFocus: () => setExpanded(true),
			onClick: () => setExpanded(true),
			onChange: (ev) => setText(ev.target.value),
			onPaste: (ev) => {
				const pastedFiles = ev.clipboardData?.files ? Array.from(ev.clipboardData.files) : [];
				if (pastedFiles.length > 0) {
					setExpanded(true);
					void handleUploadFiles(pastedFiles);
				}
			},
			onKeyDown: (ev) => {
				if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
					ev.preventDefault();
					void submitNote();
				}
			},
		}),

		isExpanded && h(PakkiComposerExtras, {
			attachedFiles,
			uploadingCount,
			poll,
			visibility: effectiveVisibility,
			visibleUsers,
			selectedChannel,
			submitting,
			onToggleSensitive: (fileId) => void handleToggleSensitive(fileId),
			onEditCaption: (fileId) => void handleEditCaption(fileId),
			onRemoveFile: (fileId) => setAttachedFiles((prev) => prev.filter((f) => f.id !== fileId)),
			onChangePoll: setPoll,
			onAddRecipient: () => void handleAddRecipient(),
			onRemoveRecipient: (userId) => setVisibleUsers((prev) => prev.filter((u) => u.id !== userId)),
			onClearChannel: () => setSelectedChannel(null),
		}),

		h('input', {
			ref: fileInputRef,
			type: 'file',
			multiple: true,
			accept: 'image/*,video/*,audio/*,*/*',
			style: { display: 'none' },
			onChange: (ev) => {
				holdingOpenRef.current = false;
				const chosen = ev.target.files ? Array.from(ev.target.files) : [];
				ev.target.value = '';
				if (chosen.length > 0) void handleUploadFiles(chosen);
			},
		}),

		isExpanded && h(PakkiComposerToolbar, {
			submitting,
			hasPoll: poll != null,
			cwOpen,
			showAdvancedTools,
			visibility: effectiveVisibility,
			localOnly: effectiveLocalOnly,
			selectedChannel,
			channels,
			reactionAcceptance,
			maxLength: snapshot.maxNoteTextLength,
			textLength: text.length,
			canSubmit,
			onClickUpload: () => {
				holdingOpenRef.current = true;
				window.addEventListener('focus', () => {
					holdingOpenRef.current = false;
				}, { once: true });
				fileInputRef.current?.click();
			},
			onPickDrive: () => void handlePickDrive(),
			onTogglePoll: () => setPoll((prev) => prev ? null : { choices: ['', ''], multiple: false, expiredAfter: null }),
			onPickEmoji: handlePickEmoji,
			onMentionUser: () => void handleMentionUser(),
			onToggleCw: () => setCwOpen((prev) => !prev),
			onToggleAdvancedTools: () => setMoreToolsOpen((prev) => !prev),
			onCycleVisibility: handleCycleVisibility,
			onToggleLocalOnly: () => setLocalOnly((prev) => !prev),
			onFocusChannels: () => void handleFocusChannels(),
			onSelectChannel: (channelId) => setSelectedChannel(channels.find((ch) => ch.id === channelId) ?? null),
			onChangeReactionAcceptance: setReactionAcceptance,
			onOpenFullEditor: openFullEditor,
			onSubmit: () => void submitNote(),
		}),
	),
	);
});
