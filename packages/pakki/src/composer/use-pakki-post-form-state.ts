/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	useCallback,
	useEffect,
	useId,
	useImperativeHandle,
	useMemo,
	useRef,
	useState,
} from 'react';
import * as Misskey from 'misskey-js';
import { MFM_TAGS } from '@@/js/const.js';
import { createSubmissionIdempotencyTracker } from '@@/js/network.js';
import type { SubmissionIdempotencyTracker } from '@@/js/network.js';
import { pakkiApi } from '../core/api-client.js';
import { useOptionalPakkiBridge } from '../core/host-context.js';
import { pakkiI18n } from '../core/runtime.js';
import { pakkiStorage } from '../core/storage.js';
import { usePakkiShouldAnimate } from '../note/note-context.js';
import { pakkiConfirm } from '../overlays/PakkiOverlayHost.js';
import {
	computeInitialReplyText,
	computePostFormDraftKey,
	configHost,
	configUrl,
	usePakkiComposerUploader,
	usePakkiPostFormRuntime,
	usesLocalPostDraft,
} from './composer-context.js';
import {
	choosePostFormFilesFromDrive,
	choosePostFormFilesFromPc,
	openPostFormAccountMenu,
	openPostFormOtherSettingsMenu,
	openPostFormVisibilityMenu,
	pickPostFormUserWithFallback,
	promptReactionAcceptance,
	promptSchedulePost,
	showPostFormEmojiPicker,
	showPostFormMfmMenu,
	showPostFormPluginActionsMenu,
} from './post-form-menus.js';
import {
	addMissingPostFormMentions,
	checkHasNotSpecifiedMentions,
	computePostFormCanPost,
	executePostFormSubmit,
	handlePostFormDragOverEvent,
	handlePostFormDropEvent,
	handlePostFormPasteEvent,
	mergeUploadedFiles,
	resolveInitialPostFormPoll,
	resolveInitialPostFormVisibility,
	resolveInitialPostFormVisibleUsers,
	showPostFormError,
} from './post-form-submit.js';
import {
	normalizeRestoredChannelState,
	readStoredPostFormDraftData,
	usePakkiPostFormDrafts,
} from './use-pakki-post-form-drafts.js';
import { usePakkiPostFormEditorBindings } from './use-pakki-post-form-editor-bindings.js';
import type {
	PakkiPostFormAccount,
	PakkiPostFormHandle,
	PakkiPostFormProps,
} from './composer-context.js';
import type { PakkiPollEditorValue } from './PakkiPollEditor.js';
import type { PakkiPostFormEmojiEditorHandle } from './PakkiPostFormEmojiEditor.js';
import type { PakkiPostFormLiveState } from './post-form-submit.js';
import type { PakkiPostFormDraftSetters } from './use-pakki-post-form-drafts.js';
import type { PakkiNoteVisibility, PakkiReactionAcceptance } from '../core/types.js';
import type {
	ClipboardEvent as ReactClipboardEvent,
	CompositionEvent as ReactCompositionEvent,
	DragEvent as ReactDragEvent,
	ForwardedRef,
	KeyboardEvent as ReactKeyboardEvent,
	MouseEvent as ReactMouseEvent,
} from 'react';

export function usePakkiPostFormState(
	props: PakkiPostFormProps,
	ref: ForwardedRef<PakkiPostFormHandle>,
) {
	const quickDraft = props.quickCompose?.draft;
	const {
		reply: replyProp = quickDraft?.replyTargetNote ?? null,
		renote: renoteProp = quickDraft?.renoteTargetNote ?? null,
		channel: channelProp = quickDraft?.targetChannel ?? null,
		mention,
		specified,
		initialText,
		initialCw,
		initialVisibility,
		initialFiles,
		initialLocalOnly,
		initialVisibleUsers = [],
		initialNote,
		updateMode = false,
		autofocus = true,
		freezeAfterPosted = false,
		mock = false,
		onPosted,
		onEsc,
	} = props;

	const runtime = usePakkiPostFormRuntime();
	const bridge = useOptionalPakkiBridge();
	const useAnimation = usePakkiShouldAnimate();
	const hashtagsListId = useId();

	const localHost = runtime.localHost ?? configHost;
	const localUrl = runtime.localUrl ?? configUrl;
	const currentUser = runtime.currentUser ?? null;
	const maxTextLength = runtime.maxNoteTextLength ?? 1000;
	const maxCwTextLength = runtime.maxCwTextLength ?? 100;
	const rememberNoteVisibility = runtime.rememberNoteVisibility ?? false;
	const renderEmojiInPostForm = runtime.renderEmojiInPostForm ?? true;
	const emojiAutoSpacing = runtime.emojiAutoSpacing ?? true;
	const enableUndoClearPostForm = runtime.enableUndoClearPostForm ?? true;
	const showAddMfmFunction = runtime.enableQuickAddMfmFunction ?? true;
	const postFormActions = runtime.postFormActions ?? [];
	const mfmFunctions = runtime.mfmFunctions ?? MFM_TAGS;

	const skipLocalDraft = !usesLocalPostDraft(props);
	const initialEffectiveChannel = useMemo(() => {
		const candidate = replyProp && (replyProp.visibility === 'followers' || replyProp.visibility === 'specified')
			? null
			: channelProp;
		if (candidate && quickDraft && (quickDraft.visibility === 'followers' || quickDraft.visibility === 'specified')) {
			return null;
		}
		return candidate;
	}, []);
	const initialRestoredDraft = useMemo(() => {
		if (skipLocalDraft) return null;
		const key = computePostFormDraftKey({
			channelId: initialEffectiveChannel?.id,
			renoteId: renoteProp?.id,
			replyId: replyProp?.id,
			userId: currentUser?.id,
		});
		return readStoredPostFormDraftData(false, key);
	}, []);
	const initialNormalizedDraftChannel = useMemo(() => (
		initialRestoredDraft
			? normalizeRestoredChannelState(initialEffectiveChannel, initialRestoredDraft.visibility, initialRestoredDraft.localOnly)
			: null
	), []);

	const [replyTargetNote, setReplyTargetNote] = useState<Misskey.entities.Note | null>(replyProp);
	const [renoteTargetNote, setRenoteTargetNote] = useState<Misskey.entities.Note | null>(renoteProp);
	const [targetChannel, setTargetChannel] = useState(
		initialNormalizedDraftChannel ? initialNormalizedDraftChannel.channel : initialEffectiveChannel,
	);
	const [postAccount, setPostAccount] = useState<PakkiPostFormAccount | null>(quickDraft?.postAccount ?? null);

	const initialTextComputed = useMemo(
		() => initialRestoredDraft?.text ?? quickDraft?.text ?? initialNote?.text ?? computeInitialReplyText({ mention, initialText, reply: replyProp }, currentUser, localHost),
		[],
	);

	const [text, setText] = useState<string>(initialTextComputed);
	const [cw, setCw] = useState<string | null>(
		initialRestoredDraft !== null ? initialRestoredDraft.cw : (quickDraft?.cw ?? initialNote?.cw ?? initialCw ?? null),
	);
	const [useCw, setUseCw] = useState<boolean>(() => {
		if (initialRestoredDraft !== null) return initialRestoredDraft.useCw;
		if (quickDraft) return quickDraft.useCw;
		if (initialNote) return initialNote.cw != null;
		if (initialCw) return true;
		if (runtime.keepCw && replyProp?.cw) return true;
		return false;
	});

	useEffect(() => {
		if (!initialRestoredDraft && !quickDraft && !initialNote && !initialCw && runtime.keepCw && replyProp?.cw) {
			setUseCw(true);
			setCw((prev) => prev ?? replyProp.cw ?? null);
		}
	}, [initialCw, initialNote, initialRestoredDraft, quickDraft, replyProp, runtime.keepCw]);

	const [visibility, setVisibility] = useState<PakkiNoteVisibility>(() => {
		if (initialNormalizedDraftChannel) {
			return initialNormalizedDraftChannel.visibility;
		}
		if (quickDraft) {
			if (initialEffectiveChannel && !initialEffectiveChannel.broadcastToPublicTimeline && quickDraft.visibility === 'public') {
				return 'home';
			}
			return quickDraft.visibility;
		}
		return resolveInitialPostFormVisibility({
			initialNote,
			channelProp: initialEffectiveChannel,
			specified,
			initialVisibility,
			rememberNoteVisibility,
			runtime,
			currentUser,
			replyProp,
		});
	});

	const [localOnly, setLocalOnly] = useState<boolean>(() => {
		if (initialNormalizedDraftChannel) {
			return initialNormalizedDraftChannel.localOnly;
		}
		if (quickDraft) {
			if (initialEffectiveChannel && !initialEffectiveChannel.federationEnabled) return true;
			return quickDraft.localOnly;
		}
		if (initialNote) return initialNote.localOnly ?? false;
		if (initialEffectiveChannel) return !initialEffectiveChannel.federationEnabled;
		return initialLocalOnly
			?? (rememberNoteVisibility ? pakkiStorage.getJson<boolean>('postForm:localOnly') : undefined)
			?? runtime.defaultLocalOnly
			?? false;
	});

	const [files, setFilesState] = useState<Misskey.entities.DriveFile[]>(() => {
		const raw = initialRestoredDraft
			? (initialRestoredDraft.files || []).filter(Boolean)
			: (quickDraft?.files ?? initialNote?.files ?? initialFiles ?? []);
		return raw.map((f) => ({ ...f }));
	});
	const pendingFileCommentsRef = useRef<Map<string, string | null>>(new Map());
	const pendingFileSensitivesRef = useRef<Map<string, boolean>>(new Map());
	const filesRef = useRef<Misskey.entities.DriveFile[]>(files);
	filesRef.current = files;
	const setFiles = useCallback((
		nextOrUpdater: Misskey.entities.DriveFile[] | ((prev: Misskey.entities.DriveFile[]) => Misskey.entities.DriveFile[]),
	) => {
		const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(filesRef.current) : nextOrUpdater;
		filesRef.current = next;
		setFilesState(next);
	}, []);
	const [poll, setPoll] = useState<PakkiPollEditorValue | null>(() => (
		initialRestoredDraft?.poll ?? quickDraft?.poll ?? resolveInitialPostFormPoll(initialNote)
	));

	const [visibleUsers, setVisibleUsers] = useState<Misskey.entities.UserLite[]>(() => quickDraft?.visibleUsers ?? resolveInitialPostFormVisibleUsers({
		initialVisibleUsers,
		specified,
		replyProp,
		currentUser,
	}));

	const [reactionAcceptance, setReactionAcceptance] = useState<PakkiReactionAcceptance>(
		initialRestoredDraft
			? initialRestoredDraft.reactionAcceptance
			: (quickDraft ? quickDraft.reactionAcceptance : initialNote?.reactionAcceptance ?? runtime.reactionAcceptance ?? null),
	);
	const [scheduledAt, setScheduledAt] = useState<number | null>(
		initialRestoredDraft ? (initialRestoredDraft.scheduledAt ?? null) : (quickDraft?.scheduledAt ?? null),
	);
	const [quoteId, setQuoteId] = useState<string | null>(
		initialRestoredDraft ? initialRestoredDraft.quoteId : (quickDraft?.quoteId ?? (initialNote && renoteProp ? renoteProp.id : null)),
	);
	const [serverDraftId, setServerDraftId] = useState<string | null>(quickDraft?.serverDraftId ?? null);
	const [withHashtags, setWithHashtags] = useState<boolean>(() => (
		updateMode ? false : quickDraft?.withHashtags ?? pakkiStorage.getJson<boolean>('postFormWithHashtags') ?? false
	));
	const [hashtags, setHashtags] = useState<string>(() => (
		updateMode ? '' : quickDraft?.hashtags ?? pakkiStorage.getJson<string>('postFormHashtags') ?? ''
	));
	const [recentHashtags, setRecentHashtags] = useState<string[]>(() => (
		pakkiStorage.getJson<string[]>('hashtags') ?? []
	));

	const [posting, setPosting] = useState(false);
	const [posted, setPosted] = useState(false);
	const [dragHover, setDragHover] = useState(false);
	const [imeTextLength, setImeTextLength] = useState(0);
	const [textAreaReadOnly, setTextAreaReadOnly] = useState(false);
	const justEndedCompositionRef = useRef(false);
	const emojiPickerRequestIdRef = useRef(0);
	const submittingRef = useRef(false);

	const textareaElRef = useRef<HTMLTextAreaElement | null>(null);
	const emojiEditorRef = useRef<PakkiPostFormEmojiEditorHandle | null>(null);
	const cwInputElRef = useRef<HTMLTextAreaElement | null>(null);
	const hashtagsInputElRef = useRef<HTMLInputElement | null>(null);
	const visibilityButtonRef = useRef<HTMLButtonElement | null>(null);
	const otherSettingsButtonRef = useRef<HTMLButtonElement | null>(null);
	const accountMenuElRef = useRef<HTMLButtonElement | null>(null);
	const footerElRef = useRef<HTMLElement | null>(null);
	const submitButtonElRef = useRef<HTMLButtonElement | null>(null);
	const fileInputRef = useRef<HTMLInputElement | null>(null);

	const builtInUploader = usePakkiComposerUploader({
		driveContext: runtime.driveContext,
		folderId: runtime.uploadFolder,
		keepOriginalFilename: runtime.keepOriginalFilename,
		onItemUploaded: (uploadedFile, item) => {
			setFiles((prev) => (prev.some((f) => f.id === uploadedFile.id) ? prev : [...prev, uploadedFile]));
			builtInUploader.removeItem(item);
		},
	});
	const externalUploader = useMemo(
		() => (runtime.createUploader ? runtime.createUploader({ folderId: runtime.uploadFolder, multiple: true }) : null),
		[runtime.createUploader, runtime.uploadFolder],
	);
	const uploader = externalUploader ?? builtInUploader;

	const placeholder = useMemo(() => {
		if (renoteTargetNote) return pakkiI18n.ts._postForm.quotePlaceholder;
		if (replyTargetNote) return pakkiI18n.ts._postForm.replyPlaceholder;
		if (targetChannel) return pakkiI18n.ts._postForm.channelPlaceholder;
		return pakkiI18n.ts._postForm._placeholders.a;
	}, [renoteTargetNote, replyTargetNote, targetChannel]);

	const draftKey = useMemo(() => computePostFormDraftKey({
		channelId: targetChannel?.id,
		renoteId: renoteTargetNote?.id,
		replyId: replyTargetNote?.id,
		userId: currentUser?.id,
	}), [currentUser?.id, renoteTargetNote?.id, replyTargetNote?.id, targetChannel?.id]);

	const pushVisibleUser = useCallback((user: Misskey.entities.UserLite) => {
		setVisibleUsers((prev) => (
			prev.some((u) => u.username === user.username && u.host === user.host)
				? prev
				: [...prev, user]
		));
	}, []);

	useEffect(() => {
		if (visibility !== 'specified' || !initialNote?.visibleUserIds?.length) return;
		let cancelled = false;
		void pakkiApi<Misskey.entities.UserLite[]>('users/show', { userIds: initialNote.visibleUserIds }).then((users) => {
			if (!cancelled) users.forEach(pushVisibleUser);
		}).catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [initialNote, pushVisibleUser, visibility]);

	useEffect(() => {
		if (visibility !== 'specified' || !replyTargetNote?.visibleUserIds?.length || initialNote) return;
		const ids = replyTargetNote.visibleUserIds.filter((uid) => uid !== currentUser?.id && uid !== replyTargetNote.userId);
		if (ids.length === 0) return;
		let cancelled = false;
		void pakkiApi<Misskey.entities.UserLite[]>('users/show', { userIds: ids }).then((users) => {
			if (!cancelled) users.forEach(pushVisibleUser);
		}).catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [currentUser?.id, pushVisibleUser, replyTargetNote, visibility]);

	const textLength = text.length + imeTextLength;
	const cwTextLength = cw?.length ?? 0;

	const isUploadingOrPreprocessing = uploader.hasUploadingFiles || uploader.items.some((i) => i.preprocessing);
	const canPost = computePostFormCanPost({
		mock,
		updateMode,
		initialNote,
		posting,
		posted,
		isUploadingOrPreprocessing,
		text,
		textLength,
		filesCount: files.length,
		uploadItemsCount: uploader.items.length,
		poll,
		renoteTargetNote,
		quoteId,
		maxTextLength,
		useCw,
		cw,
		cwTextLength,
		maxCwTextLength,
	});

	const canSaveAsServerDraft = canPost && (textLength > 0 || files.length > 0 || uploader.items.length > 0 || poll != null);

	const hasNotSpecifiedMentions = useMemo(() => checkHasNotSpecifiedMentions({
		visibility,
		updateMode,
		text,
		visibleUsers,
		localHost,
	}), [localHost, text, updateMode, visibility, visibleUsers]);

	const addMissingMention = useCallback(() => addMissingPostFormMentions({
		text,
		visibleUsers,
		pushVisibleUser,
	}), [pushVisibleUser, text, visibleUsers]);

	const liveState: PakkiPostFormLiveState = {
		text,
		cw,
		useCw,
		visibility,
		localOnly,
		files,
		poll,
		visibleUsers,
		quoteId,
		reactionAcceptance,
		scheduledAt,
		hashtags,
		withHashtags,
		replyTargetNote,
		renoteTargetNote,
		targetChannel,
		serverDraftId,
		postAccount,
		canPost,
		draftKey,
	};
	const latestStateRef = useRef<PakkiPostFormLiveState>(liveState);
	latestStateRef.current = liveState;

	const draftSetters = useMemo<PakkiPostFormDraftSetters>(() => ({
		setText,
		setUseCw,
		setCw,
		setVisibility,
		setLocalOnly,
		setFiles,
		setPoll,
		setVisibleUsers,
		pushVisibleUser,
		setQuoteId,
		setRenoteTargetNote,
		setReplyTargetNote,
		setTargetChannel,
		setReactionAcceptance,
		setScheduledAt,
		setHashtags,
		setWithHashtags,
		setServerDraftId,
	}), [pushVisibleUser, setFiles]);

	const { deleteDraft, saveServerDraft, restoreServerDraft } = usePakkiPostFormDrafts({
		skipLocalDraft,
		draftKey,
		initialRestoredDraft,
		latestStateRef,
		watchedDeps: [
			cw,
			files,
			localOnly,
			poll,
			quoteId,
			reactionAcceptance,
			scheduledAt,
			text,
			useCw,
			visibility,
			visibleUsers,
		],
		setters: draftSetters,
	});

	useEffect(() => () => {
		uploader.abortAll();
	}, []);

	const selectUserFallback = useCallback(
		() => pickPostFormUserWithFallback({ runtime, bridge, localOnly }),
		[bridge, localOnly, runtime],
	);

	const {
		currentHistoryIndex,
		getTextSelection,
		focusTextEditor,
		insertIntoTextEditor,
		saveToHistory,
		handleTextManageClick,
	} = usePakkiPostFormEditorBindings({
		text,
		setText,
		setCw,
		setHashtags,
		useCw,
		updateMode,
		withHashtags,
		autofocus,
		initialSelection: props.quickCompose?.selection,
		renderEmojiInPostForm,
		emojiAutoSpacing,
		recentUsers: runtime.recentUsers,
		pinnedUsers: runtime.pinnedUsers,
		selectUserFallback,
		latestStateRef,
		textareaElRef,
		emojiEditorRef,
		cwInputElRef,
		hashtagsInputElRef,
	});

	const submissionIdempotencyRef = useRef<SubmissionIdempotencyTracker | null>(null);
	submissionIdempotencyRef.current ??= createSubmissionIdempotencyTracker();
	useEffect(() => {
		submissionIdempotencyRef.current?.reset();
	}, [
		cw,
		files,
		hashtags,
		localOnly,
		poll,
		postAccount?.id,
		quoteId,
		reactionAcceptance,
		text,
		useCw,
		visibility,
		visibleUsers,
		withHashtags,
	]);

	const clear = useCallback(() => {
		submissionIdempotencyRef.current?.reset();
		pendingFileCommentsRef.current.clear();
		pendingFileSensitivesRef.current.clear();
		setServerDraftId(null);
		setText('');
		setCw(null);
		setUseCw(false);
		setFiles([]);
		setPoll(null);
		setQuoteId(null);
		setScheduledAt(null);
		uploader.abortAll();
		if ('reset' in uploader && typeof uploader.reset === 'function') {
			uploader.reset();
		} else {
			for (const item of [...uploader.items]) {
				uploader.removeItem(item);
			}
		}
	}, [uploader]);

	const canClose = useCallback(async (): Promise<boolean> => {
		if (quickDraft && (submittingRef.current || posted)) return false;
		if (!uploader.allUploaded && uploader.items.length > 0) {
			const { canceled } = await pakkiConfirm({
				type: 'question',
				text: pakkiI18n.ts._postForm.quitInspiteOfThereAreUnuploadedFilesConfirm,
				okText: pakkiI18n.ts.yes,
				cancelText: pakkiI18n.ts.no,
			});
			if (canceled) return false;
		}
		return true;
	}, [posted, quickDraft, uploader]);

	useImperativeHandle(ref, () => ({
		clear,
		returnToQuickComposer: () => {
			if (!props.quickCompose) return;
			const { canPost, draftKey, ...draft } = latestStateRef.current;
			props.quickCompose.onReturn(draft, getTextSelection());
		},
		abortUploader: () => uploader.abortAll(),
		canClose,
		focus: () => focusTextEditor(text.length, text.length),
	}), [canClose, clear, focusTextEditor, getTextSelection, props.quickCompose, text.length, uploader]);

	const post = useCallback(async (ev?: ReactMouseEvent<HTMLButtonElement>) => {
		if (submittingRef.current) return;
		submittingRef.current = true;
		try {
			return await executePostFormSubmit({
				ev,
				useAnimation,
				mock,
				updateMode,
				freezeAfterPosted,
				initialNote,
				runtime,
				uploader,
				getLatestState: () => ({ ...latestStateRef.current, files: filesRef.current }),
				setVisibility,
				setServerDraftId,
				setPosting,
				setPosted,
				setPostAccount,
				setRecentHashtags,
				clear,
				deleteDraft,
				onPosted,
				idempotencyTracker: submissionIdempotencyRef.current ?? undefined,
				pendingFileComments: pendingFileCommentsRef.current,
				pendingFileSensitives: pendingFileSensitivesRef.current,
			});
		} finally {
			submittingRef.current = false;
		}
	}, [clear, deleteDraft, freezeAfterPosted, initialNote, mock, onPosted, runtime, updateMode, uploader, useAnimation]);

	const allowedEditVisibilities = useMemo<readonly PakkiNoteVisibility[] | null>(() => {
		if (!updateMode || !initialNote) return null;
		const base = initialNote.visibility;
		if (base === 'specified' || base === 'followers') return [base];
		if (targetChannel != null || initialNote.channelId != null) {
			return base === 'public' ? ['public', 'home'] : [base];
		}
		return base === 'home' ? ['home', 'followers'] : ['public', 'home', 'followers'];
	}, [initialNote, targetChannel, updateMode]);

	const canChangeVisibility = updateMode
		? (allowedEditVisibilities?.length ?? 0) > 1
		: !(targetChannel != null && !targetChannel.broadcastToPublicTimeline);

	const openVisibilityMenu = useCallback(() => {
		if (!canChangeVisibility) return;
		const disablePublic = Boolean(targetChannel && !targetChannel.broadcastToPublicTimeline);
		const channelOnly = Boolean(targetChannel || (updateMode && initialNote?.channelId));
		const disableLocalOnly = updateMode || Boolean(targetChannel && !targetChannel.federationEnabled);
		openPostFormVisibilityMenu({
			visibility,
			isSilenced: Boolean(currentUser?.isSilenced),
			isReplyVisibilitySpecified: replyTargetNote?.visibility === 'specified',
			localOnly,
			showLocalOnly: updateMode ? false : undefined,
			disablePublic,
			channelOnly,
			disableLocalOnly,
			allowedVisibilities: allowedEditVisibilities ?? undefined,
			rememberNoteVisibility: updateMode ? false : rememberNoteVisibility,
			anchorElement: visibilityButtonRef.current,
			onChangeVisibility: (next) => {
				if (allowedEditVisibilities && !allowedEditVisibilities.includes(next)) return;
				if (targetChannel || (updateMode && initialNote?.channelId)) {
					if (next !== 'public' && next !== 'home') return;
					setVisibility(targetChannel && !targetChannel.broadcastToPublicTimeline ? 'home' : next);
					return;
				}
				setVisibility(next);
			},
			onChangeLocalOnly: (next) => {
				if (updateMode) return;
				if (targetChannel && !targetChannel.federationEnabled) {
					setLocalOnly(true);
					return;
				}
				setLocalOnly(next);
			},
		});
	}, [allowedEditVisibilities, canChangeVisibility, currentUser?.isSilenced, initialNote?.channelId, localOnly, rememberNoteVisibility, replyTargetNote?.visibility, targetChannel, updateMode, visibility]);

	const showOtherSettings = useCallback(() => {
		openPostFormOtherSettingsMenu({
			anchorElement: otherSettingsButtonRef.current,
			textLength,
			maxTextLength,
			updateMode,
			mock,
			reactionAcceptance,
			canSaveAsServerDraft,
			scheduledNoteLimit: currentUser?.policies?.scheduledNoteLimit,
			onToggleReactionAcceptance: () => { void promptReactionAcceptance(reactionAcceptance, setReactionAcceptance); },
			onSaveServerDraft: async () => {
				if (submittingRef.current) return;
				submittingRef.current = true;
				setPosting(true);
				try {
					const getLiveUploadItems = () => (uploader.getItems ? uploader.getItems() : uploader.items);
					if (getLiveUploadItems().some((item) => item.uploaded == null)) {
						await uploader.upload();
						if (getLiveUploadItems().some((item) => item.uploaded == null)) return;
					}
					const files = mergeUploadedFiles(filesRef.current, getLiveUploadItems());
					await saveServerDraft({ files });
				} catch (err) {
					await showPostFormError(err);
				} finally {
					setPosting(false);
					submittingRef.current = false;
				}
			},
			onSchedulePost: () => { void promptSchedulePost(setScheduledAt); },
			onReset: clear,
		});
	}, [
		canSaveAsServerDraft,
		clear,
		currentUser?.policies?.scheduledNoteLimit,
		maxTextLength,
		mock,
		reactionAcceptance,
		saveServerDraft,
		textLength,
		updateMode,
		uploader,
	]);

	const openAccountMenu = useCallback(async () => {
		if (mock || updateMode) return;
		await openPostFormAccountMenu({
			runtime,
			currentUser,
			postAccount,
			anchorElement: accountMenuElRef.current,
			onSelectPostAccount: account => {
				if (submittingRef.current) return;
				if (account?.id !== postAccount?.id) setServerDraftId(null);
				setPostAccount(account);
			},
			onRestoreServerDraft: draft => {
				if (submittingRef.current) return;
				setPostAccount(null);
				restoreServerDraft(draft);
			},
		});
	}, [currentUser, mock, postAccount, restoreServerDraft, runtime, updateMode]);

	const handleAddVisibleUser = useCallback(async () => {
		const user = await selectUserFallback();
		if (!user) return;
		pushVisibleUser(user);
		if (!text.toLowerCase().includes(`@${user.username.toLowerCase()}`)) {
			setText((prev) => `@${Misskey.acct.toString(user)} ${prev}`);
		}
	}, [pushVisibleUser, selectUserFallback, text]);

	const handleChooseFileFromPc = useCallback(
		() => choosePostFormFilesFromPc({ mock, uploader, fileInput: fileInputRef.current }),
		[mock, uploader],
	);

	const handleChooseFileFromDrive = useCallback(
		() => choosePostFormFilesFromDrive({
			mock,
			bridge,
			onAppendFiles: (picked) => setFiles((prev) => [...prev, ...picked]),
		}),
		[bridge, mock, setFiles],
	);

	const handleInsertMention = useCallback(async () => {
		const user = await selectUserFallback();
		if (!user) return;
		insertIntoTextEditor(`@${Misskey.acct.toString(user)} `);
	}, [insertIntoTextEditor, selectUserFallback]);

	const handleInsertEmoji = useCallback((ev: ReactMouseEvent<HTMLButtonElement>) => {
		showPostFormEmojiPicker({
			target: ev.currentTarget,
			requestIdRef: emojiPickerRequestIdRef,
			emojiAutoSpacing,
			getSelection: getTextSelection,
			getLatestText: () => latestStateRef.current.text,
			setText,
			setTextAreaReadOnly,
			focusTextEditor,
		});
	}, [emojiAutoSpacing, focusTextEditor, getTextSelection]);

	const handleInsertMfmFunction = useCallback((ev: ReactMouseEvent<HTMLButtonElement>) => {
		showPostFormMfmMenu({
			target: ev.currentTarget,
			mfmFunctions,
			getSelection: getTextSelection,
			getLatestText: () => latestStateRef.current.text,
			setText,
			focusTextEditor,
		});
	}, [focusTextEditor, getTextSelection, mfmFunctions]);

	const handleShowActions = useCallback((ev: ReactMouseEvent<HTMLButtonElement>) => {
		showPostFormPluginActionsMenu({
			target: ev.currentTarget,
			actions: postFormActions,
			getLatestState: () => latestStateRef.current,
			setText,
			setUseCw,
			setCw,
		});
	}, [postFormActions]);

	const handleEditorKeyDown = useCallback((ev: ReactKeyboardEvent<HTMLElement>) => {
		const nativeEv = ev.nativeEvent as globalThis.KeyboardEvent;
		const isComposing = nativeEv.isComposing || ev.key === 'Process' || nativeEv.keyCode === 229;

		if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey) && latestStateRef.current.canPost) {
			ev.preventDefault();
			void post();
			return;
		}

		if (
			enableUndoClearPostForm
			&& !ev.ctrlKey
			&& !ev.metaKey
			&& !ev.altKey
			&& !justEndedCompositionRef.current
			&& !isComposing
			&& !['Shift', 'Alt', 'Control', 'Meta', 'CapsLock', 'Tab'].includes(ev.key)
		) {
			saveToHistory();
		}

		if (ev.key === 'Escape' && !justEndedCompositionRef.current && !isComposing) {
			onEsc?.();
		}
	}, [enableUndoClearPostForm, onEsc, post, saveToHistory]);

	const handleEditorKeyUp = useCallback(() => {
		justEndedCompositionRef.current = false;
	}, []);

	const handleCompositionUpdate = useCallback((ev: ReactCompositionEvent<HTMLElement>) => {
		const compData = ev.data ?? (ev.nativeEvent as { data?: string } | undefined)?.data ?? '';
		setImeTextLength(compData.length);
	}, []);

	const handleCompositionEnd = useCallback(() => {
		setImeTextLength(0);
		justEndedCompositionRef.current = true;
	}, []);

	const handlePaste = useCallback(async (ev: ReactClipboardEvent<HTMLElement>) => {
		await handlePostFormPasteEvent(ev, {
			mock,
			updateMode,
			localUrl,
			hasRenoteOrQuote: Boolean(renoteTargetNote || quoteId),
			uploader,
			insertIntoTextEditor,
			setQuoteId,
		});
	}, [insertIntoTextEditor, localUrl, mock, quoteId, renoteTargetNote, updateMode, uploader]);

	const recordPendingFileComment = useCallback((fileId: string, comment: string | null) => {
		if (updateMode) pendingFileCommentsRef.current.set(fileId, comment);
	}, [updateMode]);

	const recordPendingFileSensitive = useCallback((fileId: string, isSensitive: boolean) => {
		if (updateMode) pendingFileSensitivesRef.current.set(fileId, isSensitive);
	}, [updateMode]);

	const forgetPendingFileMeta = useCallback((fileId: string) => {
		pendingFileCommentsRef.current.delete(fileId);
		pendingFileSensitivesRef.current.delete(fileId);
	}, []);

	const handleDragOver = useCallback((ev: ReactDragEvent<HTMLDivElement>) => {
		handlePostFormDragOverEvent(ev, setDragHover);
	}, []);

	const handleDrop = useCallback((ev: ReactDragEvent<HTMLDivElement>) => {
		handlePostFormDropEvent(ev, {
			onDragHover: setDragHover,
			uploader,
			onAddDriveFiles: (dropped) => setFiles((prev) => [...prev, ...dropped]),
		});
	}, [uploader]);

	const activeUser = postAccount ?? currentUser;
	const showTextManageButton = enableUndoClearPostForm && (text !== '' || currentHistoryIndex >= 0);

	return {
		runtime,
		hashtagsListId,
		maxTextLength,
		maxCwTextLength,
		renderEmojiInPostForm,
		showAddMfmFunction,
		postFormActions,
		replyTargetNote,
		renoteTargetNote,
		setRenoteTargetNote,
		targetChannel,
		text,
		setText,
		cw,
		setCw,
		useCw,
		setUseCw,
		visibility,
		localOnly,
		files,
		setFiles,
		poll,
		setPoll,
		visibleUsers,
		setVisibleUsers,
		scheduledAt,
		setScheduledAt,
		quoteId,
		setQuoteId,
		withHashtags,
		setWithHashtags,
		hashtags,
		setHashtags,
		recentHashtags,
		posting,
		posted,
		dragHover,
		setDragHover,
		setImeTextLength,
		textAreaReadOnly,
		currentHistoryIndex,
		textareaElRef,
		emojiEditorRef,
		cwInputElRef,
		hashtagsInputElRef,
		visibilityButtonRef,
		otherSettingsButtonRef,
		accountMenuElRef,
		footerElRef,
		submitButtonElRef,
		fileInputRef,
		uploader,
		placeholder,
		textLength,
		cwTextLength,
		canPost,
		hasNotSpecifiedMentions,
		addMissingMention,
		post,
		openVisibilityMenu,
		showOtherSettings,
		openAccountMenu,
		handleAddVisibleUser,
		handleChooseFileFromPc,
		handleChooseFileFromDrive,
		handleInsertMention,
		handleInsertEmoji,
		handleInsertMfmFunction,
		handleShowActions,
		handleEditorKeyDown,
		handleEditorKeyUp,
		handleCompositionUpdate,
		handleCompositionEnd,
		handlePaste,
		handleDragOver,
		handleDrop,
		activeUser,
		canChangeVisibility,
		showTextManageButton,
		handleTextManageClick,
		recordPendingFileComment,
		recordPendingFileSensitive,
		forgetPendingFileMeta,
	};
}
