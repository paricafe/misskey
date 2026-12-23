/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { forwardRef } from 'react';
import { pakkiI18n, renderPakkiTsxWithSlots } from '../core/runtime.js';
import { pakkiStorage } from '../core/storage.js';
import { PakkiAcct } from '../mfm/PakkiAcct.js';
import { PakkiTime } from '../mfm/PakkiMfmLeafNodes.js';
import { PakkiNoteSimple } from '../note/PakkiNoteSimple.js';
import { cx, h } from '../shell/h.js';
import { PakkiInfo } from '../ui/PakkiInfo.js';
import { PakkiPollEditor } from './PakkiPollEditor.js';
import { PakkiPostFormAttaches } from './PakkiPostFormAttaches.js';
import { PakkiPostFormEmojiEditor } from './PakkiPostFormEmojiEditor.js';
import { PakkiPostFormHeader } from './PakkiPostFormHeader.js';
import { PakkiPostFormToolbar } from './PakkiPostFormToolbar.js';
import { usePakkiPostFormState } from './use-pakki-post-form-state.js';
import styles from './pakki-post-form.module.scss';
import type { PakkiPostFormHandle, PakkiPostFormProps } from './composer-context.js';
import type {
	ChangeEvent,
	ClipboardEvent as ReactClipboardEvent,
	MouseEvent as ReactMouseEvent,
} from 'react';

const SCHEDULE_TIME_MARKER = '__PAKKI_SCHEDULE_TIME__';

export const PakkiPostForm = forwardRef<PakkiPostFormHandle, PakkiPostFormProps>((props, ref) => {
	const {
		updateMode = false,
		fixed = false,
		mock = false,
		className,
		onCancel,
		onFileChangeSensitive,
	} = props;

	const state = usePakkiPostFormState(props, ref);

	const submitText = updateMode
		? pakkiI18n.ts.save
		: state.scheduledAt != null
			? pakkiI18n.ts.schedule
			: state.renoteTargetNote
				? pakkiI18n.ts.quote
				: state.replyTargetNote
					? pakkiI18n.ts.reply
					: pakkiI18n.ts.note;

	const submitIcon = state.posted || updateMode
		? 'ti ti-check'
		: state.scheduledAt != null
			? 'ti ti-calendar-time'
			: state.replyTargetNote
				? 'ti ti-arrow-back-up'
				: state.renoteTargetNote
					? 'ti ti-quote'
					: 'ti ti-send';

	return h('div', {
		className: cx(styles.root, state.dragHover && styles.dragHover, className),
		'data-pakki-post-form': 'true',
		onDragOver: state.handleDragOver,
		onDragEnter: () => state.setDragHover(true),
		onDragLeave: () => state.setDragHover(false),
		onDrop: state.handleDrop,
	},
	h(PakkiPostFormHeader, {
		canCollapse: props.fullscreen || props.quickCompose != null,
		fixed,
		updateMode,
		posting: state.posting,
		posted: state.posted,
		canPost: state.canPost,
		activeUser: state.activeUser,
		targetChannel: state.targetChannel,
		visibility: state.visibility,
		canChangeVisibility: state.canChangeVisibility,
		localOnly: state.localOnly,
		submitText,
		submitIcon,
		accountMenuElRef: state.accountMenuElRef,
		visibilityButtonRef: state.visibilityButtonRef,
		otherSettingsButtonRef: state.otherSettingsButtonRef,
		submitButtonElRef: state.submitButtonElRef,
		onCancel,
		onOpenAccountMenu: () => { void state.openAccountMenu(); },
		onOpenVisibilityMenu: state.openVisibilityMenu,
		onShowOtherSettings: state.showOtherSettings,
		onSubmit: (ev: ReactMouseEvent<HTMLButtonElement>) => { void state.post(ev); },
	}),
	h('div', { className: styles.editorBody },
		state.replyTargetNote && h(PakkiNoteSimple, { className: styles.targetNote, note: state.replyTargetNote }),
		state.renoteTargetNote && h(PakkiNoteSimple, { className: styles.targetNote, note: state.renoteTargetNote }),
		state.quoteId && h('div', { className: styles.withQuote },
			h('i', { className: 'ti ti-quote' }),
			' ',
			pakkiI18n.ts.quoteAttached,
			!updateMode && h('button', {
				type: 'button',
				className: '_button',
				'aria-label': pakkiI18n.ts.remove,
				onClick: () => {
					state.setQuoteId(null);
					state.setRenoteTargetNote(null);
				},
			}, h('i', { className: 'ti ti-x' })),
		),
		state.visibility === 'specified' && h('div', { className: styles.toSpecified, 'data-pakki-recipients': 'true' },
			h('span', { style: { marginRight: '8px' } }, pakkiI18n.ts.recipient),
			h('div', { className: styles.visibleUsers },
				state.visibleUsers.map((u) => h('span', { key: u.id, className: styles.visibleUser },
					h(PakkiAcct, { user: u }),
					h('button', {
						type: 'button',
						className: '_button',
						style: { padding: '4px 8px' },
						disabled: updateMode,
						'aria-label': pakkiI18n.ts.remove,
						onClick: () => state.setVisibleUsers((prev) => prev.filter((item) => item.id !== u.id)),
					}, h('i', { className: 'ti ti-x' })),
				)),
				h('button', {
					type: 'button',
					className: '_buttonPrimary',
					style: { padding: '4px', borderRadius: 'var(--pakki-radius-xs)' },
					disabled: updateMode,
					'aria-label': pakkiI18n.ts.add,
					onClick: () => { void state.handleAddVisibleUser(); },
				}, h('i', { className: 'ti ti-plus ti-fw' })),
			),
		),
		state.scheduledAt != null && h(PakkiInfo, { className: styles.scheduledAt },
			renderPakkiTsxWithSlots(
				pakkiI18n.tsx.scheduleToPostOnX({ x: SCHEDULE_TIME_MARKER }),
				{
					[SCHEDULE_TIME_MARKER]: h('span', { style: { fontWeight: 'bold' } }, h(PakkiTime, { time: state.scheduledAt, mode: 'detail' })),
				},
			),
			' - ',
			h('button', {
				type: 'button',
				className: '_textButton',
				onClick: () => state.setScheduledAt(null),
			}, pakkiI18n.ts.cancel),
		),
		state.hasNotSpecifiedMentions && !updateMode && h(PakkiInfo, {
			warn: true,
			className: styles.hasNotSpecifiedMentions,
		},
		pakkiI18n.ts.notSpecifiedMentionWarning,
		' - ',
		h('button', {
			type: 'button',
			className: '_textButton',
			'data-testid': 'add-missing-mention',
			onClick: () => { void state.addMissingMention(); },
		}, pakkiI18n.ts.add),
		),
		state.useCw && h('div', { className: styles.cwOuter },
			h('textarea', {
				ref: state.cwInputElRef,
				value: state.cw ?? '',
				className: styles.cw,
				placeholder: pakkiI18n.ts.annotation,
				'aria-label': pakkiI18n.ts.annotation,
				'data-testid': 'post-form-cw',
				disabled: state.posting || state.posted,
				onChange: (ev: ChangeEvent<HTMLTextAreaElement>) => state.setCw(ev.target.value),
				onKeyDown: state.handleEditorKeyDown,
				onKeyUp: state.handleEditorKeyUp,
				onCompositionEnd: state.handleCompositionEnd,
			}),
			state.maxCwTextLength - state.cwTextLength < 20 && h('div', {
				className: cx('_acrylic', styles.cwTextCount, state.cwTextLength > state.maxCwTextLength && styles.cwTextOver),
			}, String(state.maxCwTextLength - state.cwTextLength)),
		),
		h('div', { className: cx(styles.textOuter, state.useCw && styles.withCw) },
			state.targetChannel && h('div', {
				className: styles.colorBar,
				style: { background: state.targetChannel.color },
			}),
			state.renderEmojiInPostForm
				? h(PakkiPostFormEmojiEditor, {
					ref: state.emojiEditorRef,
					value: state.text,
					onChange: state.setText,
					className: styles.text,
					disabled: state.posting || state.posted,
					readonly: state.textAreaReadOnly,
					placeholder: state.placeholder,
					dataTestId: 'post-form-text',
					onKeyDown: state.handleEditorKeyDown,
					onKeyUp: state.handleEditorKeyUp,
					onPaste: (ev) => { void state.handlePaste(ev); },
					onCompositionUpdate: state.handleCompositionUpdate,
					onCompositionEnd: state.handleCompositionEnd,
					onImeTextLengthChange: state.setImeTextLength,
				})
				: h('textarea', {
					ref: state.textareaElRef,
					value: state.text,
					className: styles.text,
					disabled: state.posting || state.posted,
					readOnly: state.textAreaReadOnly,
					placeholder: state.placeholder,
					'aria-label': state.placeholder,
					'data-testid': 'post-form-text',
					onChange: (ev: ChangeEvent<HTMLTextAreaElement>) => state.setText(ev.target.value),
					onKeyDown: state.handleEditorKeyDown,
					onKeyUp: state.handleEditorKeyUp,
					onPaste: (ev: ReactClipboardEvent<HTMLTextAreaElement>) => { void state.handlePaste(ev); },
					onCompositionUpdate: state.handleCompositionUpdate,
					onCompositionEnd: state.handleCompositionEnd,
				}),
			state.maxTextLength - state.textLength < 100 && h('div', {
				className: cx('_acrylic', styles.textCount, state.textLength > state.maxTextLength && styles.textOver),
			}, String(state.maxTextLength - state.textLength)),
		),
		!updateMode && state.withHashtags && h('input', {
			ref: state.hashtagsInputElRef,
			value: state.hashtags,
			className: styles.hashtags,
			placeholder: pakkiI18n.ts.hashtags,
			'aria-label': pakkiI18n.ts.hashtags,
			'data-testid': 'post-form-hashtags',
			list: state.hashtagsListId,
			onChange: (ev: ChangeEvent<HTMLInputElement>) => {
				state.setHashtags(ev.target.value);
				pakkiStorage.setJson('postFormHashtags', ev.target.value);
			},
		}),
		h(PakkiPostFormAttaches, {
			files: state.files,
			deferPersistence: updateMode,
			onChangeFiles: state.setFiles,
			onDetach: (id) => {
				state.forgetPendingFileMeta(id);
				state.setFiles((prev) => prev.filter((f) => f.id !== id));
			},
			onChangeSensitive: (file, to) => {
				state.recordPendingFileSensitive(file.id, to);
				if (mock) onFileChangeSensitive?.(file.id, to);
			},
			onChangeComment: (file, comment) => {
				state.recordPendingFileComment(file.id, comment);
			},
			onFileDeleted: (file) => state.runtime.onFileDeleted?.(file),
			uploadItems: state.uploader.items,
			uploader: state.uploader,
			devMode: state.runtime.devMode,
			mock,
		}),
		state.poll && (!updateMode || props.initialNote?.poll != null) && h(PakkiPollEditor, {
			value: state.poll,
			onChange: state.setPoll,
			onDestroyed: !updateMode ? () => state.setPoll(null) : undefined,
		}),
		h('input', {
			ref: state.fileInputRef,
			type: 'file',
			multiple: true,
			style: { display: 'none' },
			onChange: (ev: ChangeEvent<HTMLInputElement>) => {
				const chosen = ev.target.files ? Array.from(ev.target.files) : [];
				ev.target.value = '';
				if (chosen.length > 0) state.uploader.addFiles(chosen);
			},
		}),
	),
	h(PakkiPostFormToolbar, {
		footerElRef: state.footerElRef,
		fullscreen: props.fullscreen,
		onToggleFullscreen: props.onToggleFullscreen,
		updateMode,
		hasPoll: Boolean(state.poll),
		useCw: state.useCw,
		withHashtags: state.withHashtags,
		showAddMfmFunction: state.showAddMfmFunction,
		postFormActions: state.postFormActions,
		textLength: state.textLength,
		maxTextLength: state.maxTextLength,
		showTextManageButton: state.showTextManageButton,
		isUndoAvailable: state.currentHistoryIndex >= 0,
		onChooseFileFromPc: () => { void state.handleChooseFileFromPc(); },
		onChooseFileFromDrive: state.handleChooseFileFromDrive,
		onTogglePoll: () => state.setPoll((prev) => (prev ? null : { choices: ['', ''], multiple: false, expiresAt: null, expiredAfter: null })),
		onToggleCw: () => state.setUseCw((prev) => !prev),
		onToggleHashtags: () => {
			state.setWithHashtags((prev) => {
				const next = !prev;
				pakkiStorage.setJson('postFormWithHashtags', next);
				return next;
			});
		},
		onInsertMention: () => { void state.handleInsertMention(); },
		onInsertEmoji: state.handleInsertEmoji,
		onInsertMfmFunction: state.handleInsertMfmFunction,
		onShowActions: state.handleShowActions,
		onTextManageClick: state.handleTextManageClick,
	}),
	!updateMode && h('datalist', { id: state.hashtagsListId },
		state.recentHashtags.map((tag) => h('option', { key: tag, value: tag })),
	),
	);
});
