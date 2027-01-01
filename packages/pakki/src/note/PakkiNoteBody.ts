/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo } from 'react';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiMfm } from '../mfm/PakkiMfm.js';
import { cx, Fragment, h } from '../shell/h.js';
import { PakkiAvatar } from '../ui/PakkiAvatar.js';
import { PakkiLoading } from '../ui/PakkiLoading.js';
import { capturePakkiNote } from '../ui/pakki-note-motion.js';
import { PakkiCwButton } from './PakkiCwButton.js';
import { PakkiNoteDisclosure, renderPakkiCwBody } from './PakkiNoteDisclosure.js';
import { PakkiMediaList } from './PakkiMediaList.js';
import { PakkiNoteActionDrawer } from './PakkiNoteActionDrawer.js';
import { PakkiNoteFooter } from './PakkiNoteFooter.js';
import { PakkiNoteHeader } from './PakkiNoteHeader.js';
import { PakkiNoteCollapsedRow, PakkiNoteMutedView, PakkiNoteRenoteHeader } from './PakkiNoteParts.js';
import { PakkiNoteSimple } from './PakkiNoteSimple.js';
import { PakkiNoteSub } from './PakkiNoteSub.js';
import { PakkiPoll } from './PakkiPoll.js';
import { PakkiReactionsViewer } from './PakkiReactionsViewer.js';
import { PakkiThreadFold } from './PakkiThreadFold.js';
import { PakkiUrlPreview } from './PakkiUrlPreview.js';
import { PAKKI_DEFAULT_REACTION } from './pakki-note-actions.js';
import { usePakkiNoteController } from './usePakkiNoteController.js';
import styles from './pakki-note.module.scss';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export type PakkiNoteBodyProps = {
	note: Misskey.entities.Note;
	pinned?: boolean;
	mock?: boolean;
	withHardMute?: boolean;
	embeddedInThread?: boolean;
	threadContinue?: boolean;
	threadLineScale?: number;
	className?: string;
	onReaction?: (emoji: string) => void;
	onRemoveReaction?: (emoji: string) => void;
};

export function PakkiNoteBody({
	note,
	pinned = false,
	mock = false,
	withHardMute = false,
	embeddedInThread = false,
	threadContinue = false,
	threadLineScale = 1,
	className,
	onReaction,
	onRemoveReaction,
}: PakkiNoteBodyProps) {
	const ctrl = usePakkiNoteController({
		note,
		pinned,
		mock,
		withHardMute,
		embeddedInThread,
		onReaction,
		onRemoveReaction,
	});

	const floatingFooterRefs = useMemo(() => ({
		renote: { current: null as HTMLButtonElement | null },
		renoteTime: { current: null as HTMLButtonElement | null },
		react: { current: null as HTMLButtonElement | null },
		picker: { current: null as HTMLButtonElement | null },
		like: { current: null as HTMLButtonElement | null },
		clip: { current: null as HTMLButtonElement | null },
		menu: { current: null as HTMLButtonElement | null },
	}), []);

	if (ctrl.hardMuted || ctrl.isDeleted) {
		return h('div', { className });
	}

	if (ctrl.muted !== false) {
		return h(PakkiNoteMutedView, {
			appearNote: ctrl.appearNote,
			muted: ctrl.muted,
			noteCtx: ctrl.noteCtx,
			className,
			onUnmute: () => ctrl.setMuted(false),
			onNavigatePath: ctrl.navigatePath,
		});
	}

	const parentNote = ctrl.appearNote.reply ?? null;
	const hasAncestorAboveParent = ctrl.isPakkiThreadMode && Boolean(parentNote?.replyId);
	const rootNote = hasAncestorAboveParent
		&& ctrl.appearNote.threadRoot
		&& ctrl.appearNote.threadRoot.id !== parentNote?.id
		&& ctrl.appearNote.threadRoot.id !== ctrl.appearNote.id
		? ctrl.appearNote.threadRoot
		: null;
	const hasCollapsedMiddle = hasAncestorAboveParent && (!rootNote || parentNote?.replyId !== rootNote.id);
	const standaloneFoldExcludeIds = [ctrl.appearNote.id];

	const clampedEmbeddedScale = Math.max(0, Math.min(1, threadLineScale));
	const embeddedThreadLineStyle = clampedEmbeddedScale < 0.999
		? {
			transform: `scaleY(${clampedEmbeddedScale.toFixed(4)})`,
			opacity: clampedEmbeddedScale <= 0.005 ? '0' : Math.min(1, clampedEmbeddedScale / 0.35).toFixed(3),
		}
		: undefined;

	const renderArticleNode = (floating: boolean) => h('article', {
		ref: floating ? undefined : ctrl.articleElRef,
		'data-pakki-reaction-origin': !floating && embeddedInThread ? 'true' : undefined,
		'data-pakki-profile-note': ctrl.rawNote.id,
		'data-scroll-anchor': !floating && embeddedInThread ? ctrl.rawNote.id : undefined,
		onClickCapture: floating || mock || !ctrl.isPakkiUi ? undefined : (ev: ReactMouseEvent<HTMLElement>) =>
			capturePakkiNote(ev, ctrl.appearNote, Boolean(ctrl.noteCtx?.noteClickToOpen)),
		'data-pakki-drawer-live-root': floating && embeddedInThread ? 'true' : undefined,
		className: cx(
			styles.article,
			embeddedInThread && styles.embeddedArticle,
			(embeddedInThread || ctrl.isPakkiThreadMode) && styles.connected,
			ctrl.isPakkiThreadMode && styles.articleInThread,
		),
		onContextMenu: floating ? undefined : ctrl.handleContextMenu,
	},
	ctrl.appearNote.channel && h('div', {
		className: styles.colorBar,
		style: { background: ctrl.appearNote.channel.color },
	}),
	embeddedInThread
		? h('div', { className: styles.embeddedAvatarCol },
			h(PakkiAvatar, {
				className: cx(styles.avatar, styles.embeddedAvatar),
				dataPakkiThreadAvatar: ctrl.isPakkiUi ? 'true' : undefined,
				user: ctrl.appearNote.user,
				link: !mock,
				preview: !mock,
				onNavigate: (p) => ctrl.navigatePath(p),
				onPreviewEnter: ctrl.noteCtx?.onUserPreviewEnter,
				onPreviewLeave: ctrl.noteCtx?.onUserPreviewLeave,
			}),
			threadContinue && h('div', {
				'data-pakki-thread-line': 'true',
				className: styles.embeddedThreadLine,
				style: embeddedThreadLineStyle,
			}),
		)
		: h(PakkiAvatar, {
			className: styles.avatar,
			user: ctrl.appearNote.user,
			link: !mock,
			preview: !mock,
			onNavigate: (p) => ctrl.navigatePath(p),
			onPreviewEnter: ctrl.noteCtx?.onUserPreviewEnter,
			onPreviewLeave: ctrl.noteCtx?.onUserPreviewLeave,
		}),
	h(PakkiNoteHeader, { note: ctrl.appearNote, mini: true, mock }),
	h('div', { className: styles.main },
		h('div', {
			className: cx(!mock && ctrl.noteCtx?.noteClickToOpen && styles.noteClickToOpen),
			'data-pakki-note-body': '',
			'data-pakki-note-open-id': !mock && ctrl.noteCtx?.noteClickToOpen ? ctrl.appearNote.id : undefined,
			'data-telemetry-region': 'timeline-item',
			onClick: ctrl.handleNoteClickToOpen,
		},
		h('div', { style: { containerType: 'inline-size' } },
			ctrl.appearNote.cw != null && h('p', { className: styles.cw },
				ctrl.appearNote.cw !== '' && h(PakkiMfm, {
					text: ctrl.appearNote.cw,
					author: ctrl.appearNote.user,
					nyaize: 'respect',
					emojiUrls: ctrl.appearNote.emojis,
					enableEmojiMenu: true,
					getEmojiReactionAction: ctrl.getEmojiReactionAction,
					highlightKeywords: ctrl.antennaHighlightKeywords,
					highlightCaseSensitive: ctrl.antennaHighlightCaseSensitive,
					className: '_textAutoSpacing',
				}),
				h(PakkiCwButton, {
					modelValue: ctrl.showContent,
					onUpdateModelValue: ctrl.setShowContent,
					text: ctrl.appearNote.text,
					renote: ctrl.appearNote.renote,
					files: ctrl.appearNote.files,
					poll: ctrl.appearNote.poll,
					style: { margin: '4px 0' },
				}),
			),
			renderPakkiCwBody(ctrl.appearNote.cw, ctrl.showContent, () => h('div', {
				ref: floating ? undefined : ctrl.longContentRef,
				'data-pakki-long-note-wrap': 'true',
				className: cx(ctrl.isLong && ctrl.collapsed && styles.contentCollapsed),
			},
			h('div', { className: styles.text },
				ctrl.appearNote.isHidden && h('span', { style: { opacity: 0.5 } }, `(${pakkiI18n.ts.private})`),
				ctrl.appearNote.replyId && !(ctrl.isPakkiUi && !ctrl.renoteCollapsed && !ctrl.inReplyToCollapsed && !ctrl.isRenote && !pinned) && h('a', {
					className: styles.replyIcon,
					href: `/notes/${ctrl.appearNote.replyId}`,
					onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => ctrl.navigatePath(`/notes/${ctrl.appearNote.replyId}`, ev),
				}, h('i', { className: 'ti ti-arrow-back-up' })),
				ctrl.appearNote.text && h(PakkiMfm, {
					parsedNodes: ctrl.parsedMfm,
					text: ctrl.appearNote.text,
					author: ctrl.appearNote.user,
					nyaize: 'respect',
					emojiUrls: ctrl.appearNote.emojis,
					enableEmojiMenu: true,
					getEmojiReactionAction: ctrl.getEmojiReactionAction,
					highlightKeywords: ctrl.antennaHighlightKeywords,
					highlightCaseSensitive: ctrl.antennaHighlightCaseSensitive,
					className: '_selectable _textAutoSpacing',
				}),
				ctrl.enableTranslateButton && ctrl.canTranslate && ctrl.appearNote.text && h('div', {
					style: { paddingTop: '5px', color: 'var(--MI_THEME-accent)' },
				},
				!(ctrl.translating || ctrl.translation)
					? h('button', {
						type: 'button',
						className: '_button',
						onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
							ev.stopPropagation();
							void ctrl.handleTranslate();
						},
					}, h('i', { className: 'ti ti-language-hiragana' }), pakkiI18n.ts.translate)
					: h('button', {
						type: 'button',
						className: '_button',
						onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
							ev.stopPropagation();
							ctrl.setTranslation(null);
						},
					}, pakkiI18n.ts.close),
				),
				(ctrl.translating || ctrl.translation) && h('div', { className: styles.translation },
					ctrl.translating
						? h(PakkiLoading, { mini: true })
						: ctrl.translation && h('div', null,
							h('b', null, `${pakkiI18n.tsx.translatedFrom({ x: ctrl.translation.sourceLang })}: `),
							h(PakkiMfm, {
								text: ctrl.translation.text,
								author: ctrl.appearNote.user,
								nyaize: 'respect',
								emojiUrls: ctrl.appearNote.emojis,
								className: '_selectable _textAutoSpacing',
							}),
						),
				),
			),
			ctrl.appearNote.files && ctrl.appearNote.files.length > 0 && h('div', { style: { marginTop: '8px' } },
				h(PakkiMediaList, {
					mediaList: ctrl.appearNote.files,
					user: ctrl.appearNote.user,
					openGalleryRef: floating ? undefined : ctrl.openGalleryRef,
					onClick: (ev) => ev.stopPropagation(),
				}),
			),
			ctrl.appearNote.poll && h('div', { className: styles.poll },
				h(PakkiPoll, {
					noteId: ctrl.appearNote.id,
					multiple: ctrl.appearNote.poll.multiple,
					expiresAt: ctrl.appearNote.poll.expiresAt,
					choices: ctrl.appearNote.poll.choices,
					author: ctrl.appearNote.user,
					emojiUrls: ctrl.appearNote.emojis,
					mock,
					onVote: mock && !ctrl.noteCtx?.onVotePoll ? (() => {}) : undefined,
				}),
			),
			ctrl.isEnabledUrlPreview && ctrl.urls.length > 0 && h('div', null,
				ctrl.urls.map((url) => h('div', { key: url, className: styles.urlPreview },
					h(PakkiUrlPreview, { url, compact: true, detail: false }),
				)),
			),
			ctrl.appearNote.renoteId && h('div', { className: styles.quote },
				h(PakkiNoteSimple, {
					note: ctrl.appearNote.renote ?? null,
					mock,
					className: styles.quoteNote,
				}),
			),
			ctrl.isLong && ctrl.collapsed && h('button', {
				type: 'button',
				className: cx('_button', styles.collapsed),
				'data-pakki-long-toggle': 'more',
				onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
					ev.stopPropagation();
					ctrl.setCollapsed(false);
				},
			}, h('span', { className: styles.collapsedLabel }, pakkiI18n.ts.showMore)),
			ctrl.isLong && !ctrl.collapsed && h('button', {
				type: 'button',
				className: cx('_button', styles.showLess),
				'data-pakki-long-toggle': 'less',
				onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
					ev.stopPropagation();
					ctrl.setCollapsed(true);
				},
			}, h('span', { className: styles.showLessLabel }, pakkiI18n.ts.showLess)),
			)),
			ctrl.appearNote.channel && h('a', {
				className: styles.channel,
				style: { ['--pakki-channel-color' as string]: ctrl.appearNote.channel.color },
				href: `/channels/${ctrl.appearNote.channel.id}`,
				onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => ctrl.navigatePath(`/channels/${ctrl.appearNote.channel!.id}`, ev),
			}, h('i', { className: 'ti ti-device-tv', 'aria-hidden': true }), ' ', ctrl.appearNote.channel.name),
		),
		),
		ctrl.appearNote.reactionAcceptance !== 'likeOnly' && !ctrl.disableReactionsViewer && h(PakkiReactionsViewer, {
			className: styles.reactionsViewer,
			noteId: ctrl.appearNote.id,
			reactions: ctrl.reactions,
			reactionEmojis: ctrl.reactionEmojis,
			myReaction: ctrl.myReaction,
			maxNumber: 16,
			mock,
			onReactionToggled: ctrl.handleViewerReactionToggled,
			more: h('a', {
				className: styles.reactionOmitted,
				href: `/notes/${ctrl.appearNote.id}/reactions`,
				onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => ctrl.navigatePath(`/notes/${ctrl.appearNote.id}/reactions`, ev),
			}, pakkiI18n.ts.more),
		}),
		h(PakkiNoteFooter, {
			appearNote: ctrl.appearNote,
			isPakkiUi: ctrl.isPakkiUi,
			mock,
			disableReactionsViewer: ctrl.disableReactionsViewer,
			canRenote: ctrl.canRenote,
			canPakkiRenote: ctrl.canPakkiRenote,
			isRenoted: ctrl.pakkiRenote.isRenoted,
			renoteBusy: ctrl.pakkiRenote.busy,
			myReaction: ctrl.myReaction,
			reactionEmojis: ctrl.reactionEmojis,
			repliesCount: ctrl.repliesCount,
			renoteCount: ctrl.renoteCount,
			reactionCount: ctrl.reactionCount,
			showReactionsCount: Boolean(ctrl.noteCtx?.showReactionsCount),
			enableFallbackReactButton: Boolean(ctrl.noteCtx?.enableFallbackReactButton),
			showClipButtonInNoteFooter: Boolean(ctrl.noteCtx?.showClipButtonInNoteFooter),
			renoteButtonRef: floating ? floatingFooterRefs.renote : ctrl.renoteButtonRef,
			reactButtonRef: floating ? floatingFooterRefs.react : ctrl.reactButtonRef,
			reactionPickerButtonRef: floating ? floatingFooterRefs.picker : ctrl.reactionPickerButtonRef,
			likeButtonRef: floating ? floatingFooterRefs.like : ctrl.likeButtonRef,
			clipButtonRef: floating ? floatingFooterRefs.clip : ctrl.clipButtonRef,
			menuButtonRef: floating ? floatingFooterRefs.menu : ctrl.menuButtonRef,
			onReply: floating ? () => {
				ctrl.closeNoteDrawer();
				ctrl.handleReply();
			} : ctrl.handleReply,
			onTogglePakkiRenote: () => { void ctrl.pakkiRenote.toggle(); },
			onOpenFallbackRenoteMenu: ctrl.handleShowMenu,
			onQuote: floating ? () => {
				ctrl.closeNoteDrawer();
				ctrl.handleQuote();
			} : ctrl.handleQuote,
			onLike: () => { void ctrl.submitReaction(ctrl.noteCtx?.defaultLike ?? PAKKI_DEFAULT_REACTION); },
			onToggleReact: ctrl.handleToggleReact,
			onOpenReactionPicker: ctrl.handleOpenReactionPickerFromFooter,
			reactBtnHandlers: ctrl.reactBtnHandlers,
			onClip: ctrl.handleClip,
			onShowMenu: ctrl.handleShowMenu,
		}),
	),
	);

	const renderCardRoot = (floating: boolean) => {
		if (floating && embeddedInThread) {
			return h('div', {
				className: cx(styles.root, styles.embeddedRoot),
			}, renderArticleNode(true));
		}

		return h('div', {
			ref: floating ? undefined : ctrl.rootElRef,
			'data-pakki-reaction-origin': !floating && !embeddedInThread ? 'true' : undefined,
			'data-telemetry-region': !floating && !embeddedInThread ? 'timeline-item' : undefined,
			tabIndex: floating ? undefined : 0,
			'data-pakki-drawer-live-root': floating ? 'true' : undefined,
			className: cx(
				styles.root,
				embeddedInThread && styles.embeddedRoot,
				ctrl.noteCtx?.showNoteActionsOnlyHover && styles.showActionsOnlyHover,
				!floating && ctrl.noteCtx?.skipNoteRender && styles.skipRender,
				className,
			),
			onKeyDown: floating ? undefined : ctrl.handleKeyDown,
		},
		!embeddedInThread && ctrl.appearNote.reply && ctrl.inReplyToCollapsed && !ctrl.isRenote && h(PakkiNoteCollapsedRow, {
			targetNote: ctrl.appearNote.reply,
			kind: 'inReplyTo',
			mock,
			noteCtx: ctrl.noteCtx,
			onNavigatePath: ctrl.navigatePath,
			onExpand: () => ctrl.setInReplyToCollapsed(false),
		}),
		!embeddedInThread && ctrl.isPakkiThreadMode
			? h(Fragment, null,
				hasAncestorAboveParent && rootNote && h(PakkiNoteSub, {
					note: rootNote,
					className: styles.replyTo,
					threadContinue: !hasCollapsedMiddle || ctrl.standaloneRootLine.connected,
					threadLineScale: hasCollapsedMiddle ? ctrl.standaloneRootLine.scale : 1,
					hasFoldBelow: hasCollapsedMiddle,
					hideReplyIcon: true,
					mock,
					threadLineRef: floating ? undefined : ctrl.standaloneRootLineRef,
					dataPakkiThreadRoot: 'true',
				}),
				hasCollapsedMiddle && parentNote && h(PakkiThreadFold, {
					fetchNoteId: ctrl.appearNote.id,
					upperBoundId: rootNote?.id ?? null,
					lowerBoundId: parentNote.id,
					excludeIds: standaloneFoldExcludeIds,
					mock,
					onLineProgress: ctrl.onStandaloneFoldLine,
				}),
				h(PakkiNoteSub, {
					note: parentNote,
					className: cx(styles.replyTo, hasAncestorAboveParent && styles.replyToNested),
					threadContinue: true,
					hideReplyIcon: hasAncestorAboveParent,
					mock,
					dataPakkiThreadParent: 'true',
				}),
			)
			: !embeddedInThread && ctrl.appearNote.replyId && !ctrl.renoteCollapsed && !ctrl.inReplyToCollapsed && h(PakkiNoteSub, {
				note: ctrl.appearNote.reply ?? null,
				className: styles.replyTo,
				threadContinue: ctrl.isPakkiUi && !ctrl.isRenote && !pinned,
				mock,
			}),
		pinned && h('div', { className: styles.tip },
			h('i', { className: 'ti ti-pin' }),
			' ',
			pakkiI18n.ts.pinnedNote,
		),
		ctrl.isRenote && h(PakkiNoteRenoteHeader, {
			rawNote: ctrl.rawNote,
			isPakkiUi: ctrl.isPakkiUi,
			mock,
			noteCtx: ctrl.noteCtx,
			renoteTimeRef: floating ? floatingFooterRefs.renoteTime : ctrl.renoteTimeRef,
			onNavigatePath: ctrl.navigatePath,
			onShowRenoteMenu: ctrl.handleShowRenoteMenu,
			expanded: ctrl.canFoldRenote ? !ctrl.renoteCollapsed : undefined,
			onToggle: () => {
				ctrl.setRenoteCollapsed(!ctrl.renoteCollapsed);
				ctrl.setInReplyToCollapsed(false);
			},
		}),
		ctrl.isRenote && ctrl.rawNote.renote == null
			? h('div', { className: styles.deleted }, pakkiI18n.ts.deletedNote)
			: ctrl.canFoldRenote
				? h(PakkiNoteDisclosure, {
					open: !ctrl.renoteCollapsed,
					body: () => renderArticleNode(floating),
					summary: () => h(PakkiNoteCollapsedRow, {
						targetNote: ctrl.appearNote,
						kind: 'renoteTarget',
						mock,
						noteCtx: ctrl.noteCtx,
						onNavigatePath: ctrl.navigatePath,
						onExpand: () => {
							ctrl.setRenoteCollapsed(false);
							ctrl.setInReplyToCollapsed(false);
						},
					}),
				})
				: renderArticleNode(floating),
		!floating && ctrl.drawerOpen && ctrl.drawerOriginEl && ctrl.drawerItems && h(PakkiNoteActionDrawer, {
			originEl: ctrl.drawerOriginEl,
			items: ctrl.drawerItems,
			anchorX: ctrl.drawerAnchorX,
			renderFloatingCard: () => renderCardRoot(true),
			onClose: ctrl.closeNoteDrawer,
			onNavigate: ctrl.navigatePath,
		}),
		);
	};

	return renderCardRoot(false);
}
