/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createElement } from 'react';
import { toUnicode } from 'punycode.js';
import { host as instanceHost, url as instanceUrl } from '@@/js/config.js';
import type * as Misskey from 'misskey-js';
import type { PakkiMenuItemInput } from '@/overlays/pakki-menu-types.js';
import type { PakkiNoteVisibility, PakkiTimelineSrc } from '@/runtime/types.js';
import { getPakkiNote, markPakkiNoteDeleted } from '@/core/entity-store.js';
import { copyPakkiClipboardText } from '@/core/runtime.js';
import { pakkiPost } from '@/composer/post-form-controller.js';
import { openExternalLinkMenu } from '@/overlays/PakkiExternalLink.js';
import {
	mountPakkiOverlay,
	pakkiAlert,
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiInputText,
	pakkiPopupMenu,
	pakkiSelectDialog,
	pakkiToast,
	pakkiWaiting,
	showPakkiApiError,
} from '@/overlays/PakkiOverlayHost.js';
import {
	runLazyPakkiOverlayExclusive,
	withLazyPakkiLoadingFeedback,
} from '@/overlays/lazy-overlay.js';
import { PakkiRippleEffect } from '@/emoji/PakkiRippleEffect.js';
import { claimAchievement } from '@/runtime/achievements.js';
import { pakkiApi } from '@/runtime/api.js';
import { emitGlobalEvent } from '@/runtime/global-events.js';
import { i18n } from '@/runtime/i18n.js';
import { getPref, getStoreVal } from '@/runtime/preferences.js';
import { navigateTo } from '@/runtime/router.js';
import { sanitizeSameOriginPath } from '@/runtime/safe-url.js';
import { getAccount, getInstance, patchAccount, switchUiMode } from '@/runtime/session.js';
import {
	antennasCache,
	clipsCache,
	followedChannelsCache,
	rolesCache,
	togglePakkiPinnedSource,
	userListsCache,
} from '@/host/timeline-sources.js';

function isPureRenoteNote(note: Misskey.entities.Note): boolean {
	return (note.renoteId != null || note.renote != null)
		&& note.text == null
		&& (note.files?.length ?? 0) === 0
		&& note.poll == null;
}

function getAppearNote(note: Misskey.entities.Note): Misskey.entities.Note {
	return note.renote && isPureRenoteNote(note)
		? note.renote
		: note;
}

function smallerVisibility(a: PakkiNoteVisibility, b: PakkiNoteVisibility): PakkiNoteVisibility {
	if (a === 'specified' || b === 'specified') return 'specified';
	if (a === 'followers' || b === 'followers') return 'followers';
	if (a === 'home' || b === 'home') return 'home';
	return 'public';
}

function playButtonRipple(anchorEl: HTMLElement | null): void {
	if (!anchorEl || !getPref('animation')) return;
	const rect = anchorEl.getBoundingClientRect();
	const x = rect.left + (anchorEl.offsetWidth / 2);
	const y = rect.top + (anchorEl.offsetHeight / 2);
	mountPakkiOverlay((dispose) => createElement(PakkiRippleEffect, { x, y, onEnd: dispose }));
}

export async function openListsMenu(
	anchorEl: HTMLElement | null,
	setTimelineSrc: (src: PakkiTimelineSrc) => void,
): Promise<void> {
	const account = getAccount();
	if (!anchorEl || !account) return;
	const lists = await userListsCache.load(setTimelineSrc);
	if (!lists || getAccount()?.id !== account.id || getAccount()?.token !== account.token) return;
	const pinned = getPref('pinnedUserLists');
	const items: PakkiMenuItemInput[] = lists.length > 0
		? lists.map((list) => ({
			type: 'switch',
			text: list.name,
			checked: pinned.some((item) => item.id === list.id),
			onChange: () => {
				if (getAccount()?.id !== account.id || getAccount()?.token !== account.token) return;
				void togglePakkiPinnedSource({ prefix: 'list', targetId: list.id, setTimelineSrc });
			},
		}))
		: [{ type: 'label', text: i18n.ts.noLists }];
	await pakkiPopupMenu(items, anchorEl);
}

export async function openAntennasMenu(
	anchorEl: HTMLElement | null,
	setTimelineSrc: (src: PakkiTimelineSrc) => void,
): Promise<void> {
	const account = getAccount();
	if (!anchorEl || !account) return;
	const antennas = await antennasCache.load(setTimelineSrc);
	if (!antennas || getAccount()?.id !== account.id || getAccount()?.token !== account.token) return;
	const pinned = getPref('pinnedAntennas');
	const items: PakkiMenuItemInput[] = antennas.length > 0
		? antennas.map((antenna) => ({
			type: 'switch',
			text: antenna.name,
			checked: pinned.some((item) => item.id === antenna.id),
			onChange: () => {
				if (getAccount()?.id !== account.id || getAccount()?.token !== account.token) return;
				void togglePakkiPinnedSource({ prefix: 'antenna', targetId: antenna.id, setTimelineSrc });
			},
		}))
		: [{ type: 'label', text: i18n.ts.nothing }];
	await pakkiPopupMenu(items, anchorEl);
}

export function openInstanceMenu(anchorEl: HTMLElement | null): void {
	if (!anchorEl) return;
	const inst = getInstance();
	const account = getAccount();
	const isMod = Boolean(account?.isAdmin || account?.isModerator);

	const toolsItems: PakkiMenuItemInput[] = [
		{ type: 'link', to: '/scratchpad', text: i18n.ts.scratchpad, icon: 'ti ti-terminal-2' },
		{ type: 'link', to: '/api-console', text: i18n.ts._pakki.apiConsole, icon: 'ti ti-terminal-2' },
		{ type: 'link', to: '/clicker', text: '🍪👈', icon: 'ti ti-cookie' },
		{ type: 'link', to: '/games', text: i18n.ts._pakki.games, icon: 'ti ti-device-gamepad-2' },
	];
	if (account && (account.isAdmin || account.policies?.canManageCustomEmojis)) {
		toolsItems.push({
			type: 'link',
			to: '/custom-emojis-manager',
			text: i18n.ts.manageCustomEmojis,
			icon: 'ti ti-icons',
		});
	}
	if (account && (account.isAdmin || account.policies?.canManageAvatarDecorations)) {
		toolsItems.push({
			type: 'link',
			to: '/avatar-decorations',
			text: i18n.ts.manageAvatarDecorations,
			icon: 'ti ti-sparkles',
		});
	}

	const items: PakkiMenuItemInput[] = [
		{ type: 'label', text: inst.name ?? instanceHost },
		{ type: 'link', to: '/about', text: i18n.ts.instanceInfo, icon: 'ti ti-info-circle' },
		{ type: 'link', to: '/about#emojis', text: i18n.ts.customEmojis, icon: 'ti ti-icons' },
	];

	if (inst.federation !== 'none') {
		items.push({ type: 'link', to: '/about#federation', text: i18n.ts.federation, icon: 'ti ti-whirl' });
	}
	items.push({ type: 'link', to: '/about#charts', text: i18n.ts.charts, icon: 'ti ti-chart-line' });
	items.push({ type: 'divider' });

	if (account && (isMod || account.policies?.canInvite) && inst.disableRegistration) {
		items.push({ type: 'link', to: '/invite', text: i18n.ts.invite, icon: 'ti ti-user-plus' });
	}

	items.push({
		type: 'parent',
		text: i18n.ts.tools,
		icon: 'ti ti-tool',
		children: toolsItems,
	});

	items.push({
		type: 'parent',
		text: i18n.ts.switchUi,
		icon: 'ti ti-arrows-exchange',
		children: [
			{ type: 'radioOption', text: i18n.ts.default, active: false, action: () => switchUiMode('default') },
			{ type: 'radioOption', text: i18n.ts.deck, active: false, action: () => switchUiMode('deck') },
			{ type: 'radioOption', text: i18n.ts.pakki, active: true, action: () => switchUiMode('pakki') },
		],
	});

	items.push({ type: 'divider' });
	items.push({ type: 'link', to: '/contact', text: i18n.ts.inquiry, icon: 'ti ti-help-circle' });

	if (inst.impressumUrl) {
		items.push({ type: 'a', text: i18n.ts.impressum, icon: 'ti ti-file-invoice', href: inst.impressumUrl, target: '_blank' });
	}
	if (inst.tosUrl) {
		items.push({ type: 'a', text: i18n.ts.termsOfService, icon: 'ti ti-notebook', href: inst.tosUrl, target: '_blank' });
	}
	if (inst.privacyPolicyUrl) {
		items.push({ type: 'a', text: i18n.ts.privacyPolicy, icon: 'ti ti-shield-lock', href: inst.privacyPolicyUrl, target: '_blank' });
	}

	items.push({ type: 'divider' });
	items.push({ type: 'a', text: i18n.ts.document, icon: 'ti ti-bulb', href: 'https://misskey-hub.net/docs/for-users/', target: '_blank' });
	items.push({ type: 'link', to: '/about-misskey', text: i18n.ts.aboutMisskey });

	void pakkiPopupMenu(items, anchorEl, { align: 'left' });
}

export async function getNoteClipMenuItems(
	note: Misskey.entities.Note,
	currentClip?: Misskey.entities.Clip | null,
): Promise<PakkiMenuItemInput[]> {
	const account = getAccount();
	const appearNote = getAppearNote(note);
	const clips = await clipsCache.fetch();
	const items: PakkiMenuItemInput[] = clips.map((clip) => ({
		text: account && clip.userId === account.id && clip.notesCount != null
			? `${clip.name} (${clip.notesCount}/${account.policies?.noteEachClipsLimit ?? '-'})`
			: clip.name,
		action: () => {
			void claimAchievement('noteClipped1');
			void pakkiApi('clips/add-note', { clipId: clip.id, noteId: appearNote.id }).then(() => {
				clipsCache.set(clips.map((c) => (c.id === clip.id ? { ...c, notesCount: (c.notesCount ?? 0) + 1 } : c)));
				pakkiToast(i18n.ts.done);
			}).catch(async (err: { id?: string; message?: string }) => {
				if (err?.id === '734806c4-542c-463a-9311-15c512803965') {
					const { canceled } = await pakkiConfirm({
						type: 'warning',
						text: i18n.tsx.confirmToUnclipAlreadyClippedNote({ name: clip.name }),
					});
					if (!canceled) {
						await pakkiApiWithDialog('clips/remove-note', { clipId: clip.id, noteId: appearNote.id });
						clipsCache.set(clips.map((c) => (c.id === clip.id ? { ...c, notesCount: Math.max(0, (c.notesCount ?? 0) - 1) } : c)));
					}
				} else if (err?.id === 'f0dba960-ff73-4615-8df4-d6ac5d9dc118') {
					await pakkiAlert({ type: 'error', text: i18n.ts.clipNoteLimitExceeded });
				} else {
					await pakkiAlert({ type: 'error', text: `${err?.message ?? 'Error'}\n${err?.id ?? ''}` });
				}
			});
		},
	}));

	if (currentClip && account && currentClip.userId === account.id) {
		if (items.length > 0) items.push({ type: 'divider' });
		items.push({
			text: i18n.ts.unclip,
			icon: 'ti ti-backspace',
			danger: true,
			action: async () => {
				await pakkiApiWithDialog('clips/remove-note', { clipId: currentClip.id, noteId: appearNote.id });
			},
		});
	}

	if (items.length === 0) {
		return [{ type: 'label', text: i18n.ts.nothing }];
	}
	return items;
}

function openRemoteLink(url: string, anchor: HTMLElement): void {
	if (openExternalLinkMenu(url, anchor)) return;
	const path = sanitizeSameOriginPath(url);
	if (path) navigateTo(path);
}

function reportDialogLoadError(err: unknown): void {
	void pakkiAlert({
		type: 'error',
		text: err instanceof Error ? err.message : i18n.ts.somethingHappened,
	});
}

export function buildUserMenuItems(
	user: Misskey.entities.UserDetailed,
	onMutated?: (patch: Partial<Misskey.entities.UserDetailed>) => void,
	headerAction?: 'editProfile' | 'chat',
): PakkiMenuItemInput[] {
	const account = getAccount();
	const meId = account?.id ?? null;
	const inst = getInstance();
	const isMod = Boolean(account?.isModerator || account?.isAdmin);
	const items: PakkiMenuItemInput[] = [];

	if (isMod) {
		items.push({
			icon: 'ti ti-user-exclamation',
			text: i18n.ts.moderation,
			action: () => navigateTo(`/admin/user/${user.id}`),
		}, { type: 'divider' });
	}

	items.push({
		icon: 'ti ti-at',
		text: i18n.ts.copyUsername,
		action: () => void copyPakkiClipboardText(`@${user.username}@${user.host ?? instanceHost}`),
	});

	items.push({
		icon: 'ti ti-share',
		text: i18n.ts.copyProfileUrl,
		action: () => {
			const canonical = user.host === null ? `@${user.username}` : `@${user.username}@${toUnicode(user.host)}`;
			void copyPakkiClipboardText(`${instanceUrl}/${canonical}`);
		},
	});

	items.push({
		icon: 'ti ti-rss',
		text: i18n.ts.copyRSS,
		action: () => void copyPakkiClipboardText(`${user.host ?? instanceHost}/@${user.username}.atom`),
	});

	const remoteHref = user.url ?? user.uri;
	if (user.host != null && remoteHref) {
		items.push({
			icon: 'ti ti-external-link',
			text: i18n.ts.showOnRemote,
			action: (ev) => openRemoteLink(remoteHref, ev.currentTarget),
		});
	} else {
		items.push({
			icon: 'ti ti-code',
			text: i18n.ts.embed,
			type: 'parent',
			children: [{
				text: i18n.ts.noteOfThisUser,
				action: () => void runLazyPakkiOverlayExclusive('bridge:openEmbedCode', async () => {
					try {
						const m = await withLazyPakkiLoadingFeedback(() => import('@/overlays/PakkiEmbedCodeDialog.js'));
						await m.pakkiOpenEmbedCodeDialog('user-timeline', user.id);
					} catch (err) {
						reportDialogLoadError(err);
					}
				}),
			}],
		});
	}

	if (account && meId === user.id) {
		items.push({
			icon: 'ti ti-qrcode',
			text: i18n.ts.qr,
			action: () => navigateTo('/qr'),
		});
	}

	if (account) {
		items.push({ type: 'divider' }, {
			icon: 'ti ti-pencil',
			text: i18n.ts.editMemo,
			action: async () => {
				const res = await pakkiInputText({
					title: i18n.ts.memo,
					default: user.memo ?? '',
				});
				if (res.canceled) return;
				await pakkiApiWithDialog('users/update-memo', { memo: res.result, userId: user.id });
				onMutated?.({ memo: res.result });
			},
		}, {
			type: 'parent',
			icon: 'ti ti-list',
			text: i18n.ts.addToList,
			children: async () => {
				const lists = await userListsCache.fetch();
				return lists.map((list) => ({
					type: 'switch' as const,
					text: list.name,
					checked: list.userIds?.includes(user.id) ?? false,
					onChange: (checked: boolean) => {
						if (checked) {
							void pakkiApiWithDialog('users/lists/push', { listId: list.id, userId: user.id }).then(() => {
								list.userIds?.push(user.id);
							});
						} else {
							void pakkiApiWithDialog('users/lists/pull', { listId: list.id, userId: user.id }).then(() => {
								const idx = list.userIds?.indexOf(user.id) ?? -1;
								if (idx >= 0) list.userIds?.splice(idx, 1);
							});
						}
					},
				}));
			},
		}, {
			type: 'parent',
			icon: 'ti ti-antenna',
			text: i18n.ts.addToAntenna,
			children: async () => {
				const antennas = await antennasCache.fetch();
				const canonical = user.host === null ? `@${user.username}` : `@${user.username}@${toUnicode(user.host)}`;
				return antennas.filter((a) => a.src === 'users').map((antenna) => ({
					text: antenna.name,
					action: async () => {
						await pakkiApiWithDialog('antennas/update', {
							antennaId: antenna.id,
							name: antenna.name,
							keywords: antenna.keywords,
							excludeKeywords: antenna.excludeKeywords,
							src: antenna.src,
							userListId: antenna.userListId,
							users: [...antenna.users, canonical],
							caseSensitive: antenna.caseSensitive,
							withReplies: antenna.withReplies,
							withFile: antenna.withFile,
						});
						antennasCache.delete();
					},
				}));
			},
		});
	}

	if (account && meId !== user.id) {
		if (isMod) {
			items.push({
				type: 'parent',
				icon: 'ti ti-badges',
				text: i18n.ts.roles,
				children: async () => {
					const roles = await rolesCache.fetch();
					return roles.filter((r) => r.target === 'manual').map((r) => ({
						text: r.name,
						action: async () => {
							const { canceled, result: period } = await pakkiSelectDialog<'indefinitely' | 'oneHour' | 'oneDay' | 'oneWeek' | 'oneMonth'>({
								title: `${i18n.ts.period}: ${r.name}`,
								items: [
									{ value: 'indefinitely', label: i18n.ts.indefinitely },
									{ value: 'oneHour', label: i18n.ts.oneHour },
									{ value: 'oneDay', label: i18n.ts.oneDay },
									{ value: 'oneWeek', label: i18n.ts.oneWeek },
									{ value: 'oneMonth', label: i18n.ts.oneMonth },
								],
								default: 'indefinitely',
							});
							if (canceled || !period) return;
							const expiresAt = period === 'indefinitely' ? null
								: period === 'oneHour' ? Date.now() + 3_600_000
								: period === 'oneDay' ? Date.now() + 86_400_000
								: period === 'oneWeek' ? Date.now() + 604_800_000
								: Date.now() + 2_592_000_000;
							await pakkiApiWithDialog('admin/roles/assign', { roleId: r.id, userId: user.id, expiresAt });
						},
					}));
				},
			});
		}

		items.push({
			type: 'switch',
			icon: 'ti ti-messages',
			text: i18n.ts.showRepliesToOthersInTimeline,
			checked: user.withReplies ?? false,
			onChange: (withReplies) => {
				void pakkiApi('following/update', { userId: user.id, withReplies }).then(() => {
					onMutated?.({ withReplies });
				});
			},
		}, {
			icon: user.notify === 'none' ? 'ti ti-bell' : 'ti ti-bell-off',
			text: user.notify === 'none' ? i18n.ts.notifyNotes : i18n.ts.unnotifyNotes,
			action: async () => {
				const notify = user.notify === 'normal' ? 'none' : 'normal';
				await pakkiApiWithDialog('following/update', { userId: user.id, notify });
				onMutated?.({ notify });
			},
		});

		if (headerAction !== 'chat' && (user.host == null || inst.federation !== 'none')) {
			items.push({ type: 'divider' }, {
				type: 'link',
				icon: 'ti ti-messages',
				text: i18n.ts._chat.chatWithThisUser,
				to: `/chat/user/${user.id}`,
			});
		}

		items.push({ type: 'divider' }, {
			icon: user.isMuted ? 'ti ti-eye' : 'ti ti-eye-off',
			text: user.isMuted ? i18n.ts.unmute : i18n.ts.mute,
			action: async () => {
				if (user.isMuted) {
					await pakkiApiWithDialog('mute/delete', { userId: user.id });
					onMutated?.({ isMuted: false });
				} else {
					const { canceled, result: period } = await pakkiSelectDialog<'indefinitely' | 'tenMinutes' | 'oneHour' | 'oneDay' | 'oneWeek'>({
						title: i18n.ts.mutePeriod,
						items: [
							{ value: 'indefinitely', label: i18n.ts.indefinitely },
							{ value: 'tenMinutes', label: i18n.ts.tenMinutes },
							{ value: 'oneHour', label: i18n.ts.oneHour },
							{ value: 'oneDay', label: i18n.ts.oneDay },
							{ value: 'oneWeek', label: i18n.ts.oneWeek },
						],
						default: 'indefinitely',
					});
					if (canceled || !period) return;
					const expiresAt = period === 'indefinitely' ? null
						: period === 'tenMinutes' ? Date.now() + 600_000
						: period === 'oneHour' ? Date.now() + 3_600_000
						: period === 'oneDay' ? Date.now() + 86_400_000
						: Date.now() + 604_800_000;
					await pakkiApiWithDialog('mute/create', { userId: user.id, expiresAt });
					onMutated?.({ isMuted: true });
				}
			},
		}, {
			icon: user.isRenoteMuted ? 'ti ti-repeat' : 'ti ti-repeat-off',
			text: user.isRenoteMuted ? i18n.ts.renoteUnmute : i18n.ts.renoteMute,
			action: async () => {
				await pakkiApiWithDialog(user.isRenoteMuted ? 'renote-mute/delete' : 'renote-mute/create', { userId: user.id });
				onMutated?.({ isRenoteMuted: !user.isRenoteMuted });
			},
		}, {
			icon: 'ti ti-ban',
			text: user.isBlocking ? i18n.ts.unblock : i18n.ts.block,
			action: async () => {
				const { canceled } = await pakkiConfirm({
					type: 'warning',
					text: user.isBlocking ? i18n.ts.unblockConfirm : i18n.ts.blockConfirm,
				});
				if (canceled) return;
				await pakkiApiWithDialog(user.isBlocking ? 'blocking/delete' : 'blocking/create', { userId: user.id });
				onMutated?.({ isBlocking: !user.isBlocking });
			},
		});

		if (user.isFollowed) {
			items.push({
				icon: 'ti ti-link-off',
				text: i18n.ts.breakFollow,
				action: async () => {
					const { canceled } = await pakkiConfirm({ type: 'warning', text: i18n.ts.breakFollowConfirm });
					if (canceled) return;
					await pakkiApiWithDialog('followers/invalidate', { userId: user.id });
					onMutated?.({ isFollowed: false });
				},
			});
		}

		items.push({ type: 'divider' }, {
			icon: 'ti ti-exclamation-circle',
			text: i18n.ts.reportAbuse,
			action: () => void runLazyPakkiOverlayExclusive('bridge:openAbuseReport', async () => {
				try {
					const m = await withLazyPakkiLoadingFeedback(() => import('@/overlays/PakkiAbuseReportDialog.js'));
					await m.pakkiOpenAbuseReportDialog(user);
				} catch (err) {
					reportDialogLoadError(err);
				}
			}),
		});
	}

	if (account && user.host !== null) {
		items.push({ type: 'divider' }, {
			icon: 'ti ti-refresh',
			text: i18n.ts.updateRemoteUser,
			action: async () => {
				const updated = await pakkiApiWithDialog<Misskey.entities.UserDetailed>('federation/update-remote-user', { userId: user.id });
				if (updated) onMutated?.(updated);
			},
		});
	}

	if (getPref('devMode')) {
		items.push({ type: 'divider' }, {
			icon: 'ti ti-hash',
			text: i18n.ts.copyUserId,
			action: () => void copyPakkiClipboardText(user.id),
		});
	}

	if (account && meId === user.id && headerAction !== 'editProfile') {
		items.push({ type: 'divider' }, {
			icon: 'ti ti-pencil',
			text: i18n.ts.editProfile,
			action: () => navigateTo('/settings/profile'),
		});
	}

	return items;
}

async function deleteNote(noteId: string): Promise<boolean> {
	let closeWaiting: ReturnType<typeof pakkiWaiting> | undefined;
	const timer = window.setTimeout(() => { closeWaiting = pakkiWaiting(); }, 300);
	try {
		await pakkiApi('notes/delete', { noteId });
	} catch (err) {
		void showPakkiApiError('notes/delete', err);
		return false;
	} finally {
		window.clearTimeout(timer);
		closeWaiting?.();
	}
	markPakkiNoteDeleted(noteId);
	emitGlobalEvent('noteDeleted', noteId);
	return true;
}

export function buildNoteMenuItems(
	rawNote: Misskey.entities.Note,
	helpers: { translate?: () => void; currentClip?: Misskey.entities.Clip | null },
): PakkiMenuItemInput[] {
	const account = getAccount();
	const inst = getInstance();
	const rawAppear = getAppearNote(rawNote);
	const cachedAppear = getPakkiNote(rawAppear.id);
	const appearNote = cachedAppear && cachedAppear.updatedAt != null
		&& (rawAppear.updatedAt == null || cachedAppear.updatedAt >= rawAppear.updatedAt)
		? { ...rawAppear, ...cachedAppear }
		: rawAppear;
	const noteUrl = appearNote.url ?? appearNote.uri;
	const isInBrowserTranslationAvailable = typeof window !== 'undefined' && 'LanguageDetector' in window && 'Translator' in window;
	const items: PakkiMenuItemInput[] = [];

	if (helpers.currentClip && account && helpers.currentClip.userId === account.id) {
		items.push({
			icon: 'ti ti-backspace',
			text: i18n.ts.unclip,
			danger: true,
			action: async () => {
				await pakkiApiWithDialog('clips/remove-note', { clipId: helpers.currentClip!.id, noteId: appearNote.id });
			},
		}, { type: 'divider' });
	}

	items.push({
		icon: 'ti ti-info-circle',
		text: i18n.ts.details,
		action: () => navigateTo(`/notes/${appearNote.id}`),
	});
	if (appearNote.updatedAt != null) {
		items.push({
			icon: 'ti ti-history',
			text: i18n.ts.editHistory,
			action: () => void runLazyPakkiOverlayExclusive('bridge:openNoteEditHistory', async () => {
				try {
					const m = await withLazyPakkiLoadingFeedback(() => import('@/overlays/PakkiNoteEditHistoryDialog.js'));
					await m.pakkiOpenNoteEditHistoryDialog(appearNote);
				} catch (err) {
					reportDialogLoadError(err);
				}
			}),
		});
	}
	const text = appearNote.text;
	if (text) {
		items.push({
			icon: 'ti ti-copy',
			text: i18n.ts.copyContent,
			action: () => void copyPakkiClipboardText(text),
		});
	}
	items.push({
		icon: 'ti ti-link',
		text: i18n.ts.copyLink,
		action: () => void copyPakkiClipboardText(`${instanceUrl}/notes/${appearNote.id}`),
	});

	if (noteUrl) {
		items.push({
			icon: 'ti ti-link',
			text: i18n.ts.copyRemoteLink,
			action: () => void copyPakkiClipboardText(noteUrl),
		}, {
			icon: 'ti ti-external-link',
			text: i18n.ts.showOnRemote,
			action: (ev) => openRemoteLink(noteUrl, ev.currentTarget),
		});
	} else {
		items.push({
			icon: 'ti ti-code',
			text: i18n.ts.embed,
			action: () => void runLazyPakkiOverlayExclusive('bridge:openEmbedCode', async () => {
				try {
					const m = await withLazyPakkiLoadingFeedback(() => import('@/overlays/PakkiEmbedCodeDialog.js'));
					await m.pakkiOpenEmbedCodeDialog('notes', appearNote.id);
				} catch (err) {
					reportDialogLoadError(err);
				}
			}),
		});
	}

	if (account) {
		if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
			items.push({
				icon: 'ti ti-share',
				text: i18n.ts.share,
				action: () => {
					void navigator.share({
						title: `${appearNote.user.name ?? appearNote.user.username} (${instanceHost})`,
						text: appearNote.text ?? undefined,
						url: `${instanceUrl}/notes/${appearNote.id}`,
					}).catch(() => {});
				},
			});
		}
		const canServerTranslate = Boolean(account.policies?.canUseTranslator && inst.translatorAvailable);
		if ((helpers.translate && ((getPref('experimental.enableWebTranslatorApi') && isInBrowserTranslationAvailable) || canServerTranslate))) {
			items.push({
				icon: 'ti ti-language-hiragana',
				text: i18n.ts.translate,
				action: () => helpers.translate?.(),
			});
		}

		const statePromise = pakkiApi<{ isFavorited?: boolean; isMutedThread?: boolean }>('notes/state', { noteId: appearNote.id }).catch(() => ({} as { isFavorited?: boolean; isMutedThread?: boolean }));

		items.push({ type: 'divider' });
		items.push(statePromise.then((st) => st.isFavorited ? {
			icon: 'ti ti-star-off',
			text: i18n.ts.unfavorite,
			action: async () => {
				await pakkiApiWithDialog('notes/favorites/delete', { noteId: appearNote.id });
			},
		} : {
			icon: 'ti ti-star',
			text: i18n.ts.favorite,
			action: async () => {
				await pakkiApiWithDialog('notes/favorites/create', { noteId: appearNote.id });
			},
		}));

		items.push({
			type: 'parent',
			icon: 'ti ti-paperclip',
			text: i18n.ts.clip,
			children: () => getNoteClipMenuItems(rawNote, helpers.currentClip),
		});

		items.push(statePromise.then((st) => st.isMutedThread ? {
			icon: 'ti ti-message-off',
			text: i18n.ts.unmuteThread,
			action: async () => {
				await pakkiApiWithDialog('notes/thread-muting/delete', { noteId: appearNote.id });
			},
		} : {
			icon: 'ti ti-message-off',
			text: i18n.ts.muteThread,
			action: async () => {
				await pakkiApiWithDialog('notes/thread-muting/create', { noteId: appearNote.id });
			},
		}));

		if (appearNote.userId === account.id) {
			const isPinned = (account.pinnedNoteIds ?? []).includes(appearNote.id);
			items.push({
				icon: isPinned ? 'ti ti-pinned-off' : 'ti ti-pin',
				text: isPinned ? i18n.ts.unpin : i18n.ts.pin,
				action: async () => {
					const endpoint = isPinned ? 'i/unpin' : 'i/pin';
					const me = await pakkiApiWithDialog<Misskey.entities.MeDetailed>(endpoint, { noteId: appearNote.id });
					if (me) patchAccount({ pinnedNoteIds: me.pinnedNoteIds });
				},
			});
		}

		items.push({
			type: 'parent',
			icon: 'ti ti-user',
			text: i18n.ts.user,
			children: async () => {
				const u = appearNote.userId === account.id
					? account
					: await pakkiApi<Misskey.entities.UserDetailed>('users/show', { userId: appearNote.userId });
				return buildUserMenuItems(u);
			},
		});

		if (appearNote.userId !== account.id) {
			items.push({ type: 'divider' }, {
				icon: 'ti ti-exclamation-circle',
				text: i18n.ts.reportAbuse,
				danger: true,
				action: () => void runLazyPakkiOverlayExclusive('bridge:openAbuseReport', async () => {
					try {
						const m = await withLazyPakkiLoadingFeedback(() => import('@/overlays/PakkiAbuseReportDialog.js'));
						await m.pakkiOpenAbuseReportDialog(appearNote.user, `Note: ${instanceUrl}/notes/${appearNote.id}\n\n-----\n${appearNote.text ?? ''}\n-----`);
					} catch (err) {
						reportDialogLoadError(err);
					}
				}),
			});
		}

		if (appearNote.userId === account.id || account.isModerator || account.isAdmin) {
			items.push({ type: 'divider' });
			const isEditableTarget = !isPureRenoteNote(appearNote);
			if (account.policies?.canEditNote && appearNote.userId === account.id && isEditableTarget) {
				items.push({
					icon: 'ti ti-edit',
					text: i18n.ts.edit,
					action: () => void pakkiPost({
						initialNote: appearNote,
						reply: appearNote.reply ?? undefined,
						renote: appearNote.renote ?? undefined,
						channel: appearNote.channel ?? undefined,
						updateMode: true,
					}),
				});
			}
			if (appearNote.userId === account.id && isEditableTarget) {
				items.push({
					icon: 'ti ti-edit',
					text: i18n.ts.deleteAndEdit,
					action: async () => {
						const { canceled } = await pakkiConfirm({ type: 'warning', text: i18n.ts.deleteAndEditConfirm });
						if (canceled) return;
						if (!await deleteNote(appearNote.id)) return;
						void pakkiPost({
							initialText: appearNote.text ?? '',
							initialCw: appearNote.cw ?? undefined,
							initialVisibility: appearNote.visibility as PakkiNoteVisibility,
							initialLocalOnly: appearNote.localOnly,
							initialFiles: appearNote.files,
							reply: appearNote.reply ?? undefined,
							renote: appearNote.renote ?? undefined,
							channel: appearNote.channel ?? undefined,
						});
					},
				});
			}
			items.push({
				icon: 'ti ti-trash',
				text: i18n.ts.delete,
				danger: true,
				action: async () => {
					const { canceled } = await pakkiConfirm({ type: 'warning', text: i18n.ts.noteDeleteConfirm });
					if (canceled) return;
					await deleteNote(appearNote.id);
				},
			});
		}
	}

	if (getPref('devMode')) {
		items.push({ type: 'divider' }, {
			icon: 'ti ti-hash',
			text: i18n.ts.copyNoteId,
			action: () => void copyPakkiClipboardText(appearNote.id),
		});
	}

	return items;
}

export function buildRenoteMenuItems(
	anchorEl: HTMLElement | null,
	rawNote: Misskey.entities.Note,
	appearNote: Misskey.entities.Note,
): PakkiMenuItemInput[] {
	const target = getAppearNote(appearNote);
	const items: PakkiMenuItemInput[] = [];
	const remember = getPref('rememberNoteVisibility');
	const configuredVis = remember ? getStoreVal('visibility') : getPref('defaultNoteVisibility');
	const configuredLocalOnly = remember ? getStoreVal('localOnly') : getPref('defaultNoteLocalOnly');
	let visibility = smallerVisibility(target.visibility as PakkiNoteVisibility, configuredVis);
	if (target.channel?.isSensitive) {
		visibility = smallerVisibility(visibility, 'home');
	}

	if (rawNote.userId === getAccount()?.id && rawNote.renoteId === target.id && rawNote.text == null && (rawNote.files?.length ?? 0) === 0) {
		items.push({
			text: i18n.ts.unrenote,
			icon: 'ti ti-repeat-off',
			danger: true,
			action: async () => {
				await deleteNote(rawNote.id);
			},
		});
	}

	if (!target.channel || target.channel.allowRenoteToExternal) {
		items.push({
			text: i18n.ts.renote,
			icon: 'ti ti-repeat',
			action: async () => {
				playButtonRipple(anchorEl);
				const res = await pakkiApi<{ createdNote: Misskey.entities.Note }>('notes/create', {
					localOnly: configuredLocalOnly,
					visibility,
					renoteId: target.id,
				});
				pakkiToast(i18n.ts.renoted);
				emitGlobalEvent('notePosted', res.createdNote);
			},
		}, {
			text: i18n.ts.quote,
			icon: 'ti ti-quote',
			action: () => void pakkiPost({
				renote: target,
			}),
		}, {
			type: 'parent',
			icon: 'ti ti-repeat',
			text: target.channel ? i18n.ts.renoteToOtherChannel : i18n.ts.renoteToChannel,
			children: async () => {
				const channels = await followedChannelsCache.fetch();
				return channels
					.filter((c) => !target.channelId || c.id !== target.channelId)
					.map((channel) => ({
						text: channel.name,
						action: async () => {
							playButtonRipple(anchorEl);
							const res = await pakkiApi<{ createdNote: Misskey.entities.Note }>('notes/create', {
								renoteId: target.id,
								channelId: channel.id,
							});
							pakkiToast(i18n.tsx.renotedToX({ name: channel.name }));
							emitGlobalEvent('notePosted', res.createdNote);
						},
					}));
			},
		});
	}

	return items;
}
