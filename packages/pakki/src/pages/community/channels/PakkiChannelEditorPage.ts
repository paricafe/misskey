/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { host } from '@@/js/config.js';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { selectFile } from '../../../drive/drive-launchers.js';
import { PakkiMfm } from '../../../mfm/PakkiMfm.js';
import {
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiInputText,
	pakkiSuccess,
} from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiDraggableList } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../../ui/PakkiTextarea.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { decodePathSegment, usePakkiPageMetadata } from '../../shared/route-url.js';
import { normalizeHexColor } from '../community-utils.js';
import styles from '../pakki-channels.module.scss';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export type PakkiChannelEditorPageProps = {
	channelId?: string;
};

export function PakkiChannelEditorPage({
	channelId,
}: PakkiChannelEditorPageProps) {
	const decodedId = useMemo(() => (channelId ? decodePathSegment(channelId) : undefined), [channelId]);
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const serverAllowsChannelFederation = snapshot?.federation !== 'none';

	const [loading, setLoading] = useState(Boolean(decodedId));
	const [loadError, setLoadError] = useState(false);
	const [channelLoaded, setChannelLoaded] = useState(decodedId == null);

	const [name, setName] = useState('');
	const [description, setDescription] = useState<string>('');
	const [bannerId, setBannerId] = useState<string | null>(null);
	const [bannerUrl, setBannerUrl] = useState<string | null>(null);
	const [avatarId, setAvatarId] = useState<string | null>(null);
	const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
	const [color, setColor] = useState('#000000');
	const [isSensitive, setIsSensitive] = useState(false);
	const [allowRenoteToExternal, setAllowRenoteToExternal] = useState(true);
	const [broadcastToPublicTimeline, setBroadcastToPublicTimeline] = useState(false);
	const [federationEnabled, setFederationEnabled] = useState(false);
	const [handleSlug, setHandleSlug] = useState('');
	const [postPolicy, setPostPolicy] = useState<'open' | 'followers' | 'local_only'>('followers');
	const [pinnedNoteIds, setPinnedNoteIds] = useState<string[]>([]);
	const [blocks, setBlocks] = useState<Misskey.entities.ChannelsBlocksListResponse>([]);
	const [blocksError, setBlocksError] = useState(false);
	const [newBlockHost, setNewBlockHost] = useState('');
	const bannerSelectTokenRef = useRef(0);
	const avatarSelectTokenRef = useRef(0);
	const bannerFetchTokenRef = useRef(0);
	const avatarFetchTokenRef = useRef(0);
	const blocksVersionRef = useRef(0);
	const blocksLoadedRef = useRef(false);
	const currentChannelIdRef = useRef<string | undefined>(decodedId);
	currentChannelIdRef.current = decodedId;

	const postPolicyItems = useMemo(() => [
		{ value: 'followers' as const, label: pakkiI18n.ts._channel.federationPostPolicyFollowers },
		{ value: 'open' as const, label: pakkiI18n.ts._channel.federationPostPolicyOpen },
		{ value: 'local_only' as const, label: pakkiI18n.ts._channel.federationPostPolicyLocalOnly },
	], []);

	const metadata = useMemo(() => ({
		title: decodedId ? pakkiI18n.ts._channel.edit : pakkiI18n.ts._channel.create,
		icon: 'ti ti-device-tv',
	}), [decodedId]);
	usePakkiPageMetadata(metadata, [decodedId]);

	const syncBannerPreview = useCallback((nextId: string | null, knownUrl?: string | null) => {
		const token = ++bannerFetchTokenRef.current;
		setBannerId(nextId);
		if (!nextId) {
			setBannerUrl(null);
			return;
		}
		if (knownUrl) {
			setBannerUrl(knownUrl);
			return;
		}
		setBannerUrl(null);
		void pakkiApi<Misskey.entities.DriveFile>('drive/files/show', { fileId: nextId })
			.then((file) => {
				if (bannerFetchTokenRef.current !== token) return;
				if (file?.url) setBannerUrl(file.url);
			})
			.catch(() => {});
	}, []);

	const syncAvatarPreview = useCallback((nextId: string | null, knownUrl?: string | null) => {
		const token = ++avatarFetchTokenRef.current;
		setAvatarId(nextId);
		if (!nextId) {
			setAvatarUrl(null);
			return;
		}
		if (knownUrl) {
			setAvatarUrl(knownUrl);
			return;
		}
		setAvatarUrl(null);
		void pakkiApi<Misskey.entities.DriveFile>('drive/files/show', { fileId: nextId })
			.then((file) => {
				if (avatarFetchTokenRef.current !== token) return;
				if (file?.url) setAvatarUrl(file.url);
			})
			.catch(() => {});
	}, []);

	const loadBlocks = useCallback((targetChannelId: string) => {
		const version = ++blocksVersionRef.current;
		setBlocksError(false);
		void pakkiApi<Misskey.entities.ChannelsBlocksListResponse>('channels/blocks/list', { channelId: targetChannelId })
			.then((list) => {
				if (blocksVersionRef.current !== version || currentChannelIdRef.current !== targetChannelId) return;
				blocksLoadedRef.current = true;
				if (Array.isArray(list)) setBlocks(list);
				setBlocksError(false);
			})
			.catch(() => {
				if (blocksVersionRef.current !== version || currentChannelIdRef.current !== targetChannelId) return;
				setBlocksError(true);
			});
	}, []);

	useEffect(() => {
		let cancelled = false;
		const cleanup = () => {
			cancelled = true;
			bannerSelectTokenRef.current += 1;
			avatarSelectTokenRef.current += 1;
			bannerFetchTokenRef.current += 1;
			avatarFetchTokenRef.current += 1;
			blocksVersionRef.current += 1;
		};

		bannerSelectTokenRef.current += 1;
		avatarSelectTokenRef.current += 1;
		bannerFetchTokenRef.current += 1;
		avatarFetchTokenRef.current += 1;
		blocksVersionRef.current += 1;
		blocksLoadedRef.current = false;
		setBlocks([]);
		setBlocksError(false);
		setNewBlockHost('');

		if (!decodedId) {
			setName('');
			setDescription('');
			setBannerId(null);
			setBannerUrl(null);
			setAvatarId(null);
			setAvatarUrl(null);
			setColor('#000000');
			setIsSensitive(false);
			setAllowRenoteToExternal(true);
			setBroadcastToPublicTimeline(false);
			setFederationEnabled(false);
			setHandleSlug('');
			setPostPolicy('followers');
			setPinnedNoteIds([]);
			setLoading(false);
			setLoadError(false);
			setChannelLoaded(true);
			return cleanup;
		}
		setLoading(true);
		setLoadError(false);
		setChannelLoaded(false);

		void pakkiApi<Misskey.entities.Channel>('channels/show', { channelId: decodedId })
			.then((res) => {
				if (cancelled) return;
				setName(res.name);
				setDescription(res.description ?? '');
				syncBannerPreview(res.bannerId, res.bannerUrl);
				syncAvatarPreview(res.avatarId ?? null, res.avatarUrl ?? null);
				setColor(normalizeHexColor(res.color));
				setIsSensitive(res.isSensitive);
				setAllowRenoteToExternal(res.allowRenoteToExternal);
				setBroadcastToPublicTimeline(Boolean(res.broadcastToPublicTimeline));
				setFederationEnabled(Boolean(res.federationEnabled));
				setHandleSlug(res.handle ? res.handle.replace(/^ch_/i, '') : '');
				setPostPolicy(res.postPolicy ?? 'followers');
				setPinnedNoteIds(res.pinnedNoteIds ?? []);
				setChannelLoaded(true);
				setLoading(false);
				loadBlocks(decodedId);
			})
			.catch(() => {
				if (cancelled) return;
				setLoadError(true);
				setLoading(false);
			});

		return cleanup;
	}, [decodedId, loadBlocks, syncAvatarPreview, syncBannerPreview]);

	const handleSetBanner = useCallback(async (ev: ReactMouseEvent<HTMLElement>) => {
		const token = ++bannerSelectTokenRef.current;
		try {
			const file = await selectFile({
				anchorElement: ev.currentTarget,
				multiple: false,
			});
			if (bannerSelectTokenRef.current !== token) return;
			if (file?.id) {
				syncBannerPreview(file.id, file.url);
			}
		} catch {
			// Error feedback handled by launcher.
		}
	}, [syncBannerPreview]);

	const handleRemoveBanner = useCallback(() => {
		bannerSelectTokenRef.current += 1;
		syncBannerPreview(null);
	}, [syncBannerPreview]);

	const handleSetAvatar = useCallback(async (ev: ReactMouseEvent<HTMLElement>) => {
		const token = ++avatarSelectTokenRef.current;
		try {
			const file = await selectFile({
				anchorElement: ev.currentTarget,
				multiple: false,
			});
			if (avatarSelectTokenRef.current !== token) return;
			if (file?.id) {
				syncAvatarPreview(file.id, file.url);
			}
		} catch {
			// Error feedback handled by launcher.
		}
	}, [syncAvatarPreview]);

	const handleRemoveAvatar = useCallback(() => {
		avatarSelectTokenRef.current += 1;
		syncAvatarPreview(null);
	}, [syncAvatarPreview]);

	const handleAddPinnedNote = useCallback(async () => {
		const { canceled, result: value } = await pakkiInputText({
			title: pakkiI18n.ts.noteIdOrUrl,
		});
		if (canceled || value == null) return;
		const trimmed = value.trim();
		if (!trimmed) return;
		const fromUrl = trimmed.includes('/') ? trimmed.split('/').filter(Boolean).pop() : null;
		const noteId = fromUrl ?? trimmed;
		const note = await pakkiApiWithDialog<Misskey.entities.Note>('notes/show', { noteId });
		if (note?.id) {
			setPinnedNoteIds((prev) => [note.id, ...prev.filter((id) => id !== note.id)]);
		}
	}, []);

	const handleRemovePinnedNote = useCallback((id: string) => {
		setPinnedNoteIds((prev) => prev.filter((x) => x !== id));
	}, []);

	const handleAddHostBlock = useCallback(async () => {
		if (!decodedId) return;
		const targetChannelId = decodedId;
		const targetHost = newBlockHost.trim();
		if (!targetHost) return;
		try {
			const created = await pakkiApiWithDialog<Misskey.entities.ChannelsBlocksCreateResponse>('channels/blocks/create', {
				channelId: targetChannelId,
				host: targetHost,
			});
			if (currentChannelIdRef.current !== targetChannelId) return;
			if (created?.id) {
				blocksVersionRef.current += 1;
				setBlocks((prev) => [created, ...prev.filter((b) => b.id !== created.id)]);
				setNewBlockHost('');
				if (!blocksLoadedRef.current) {
					loadBlocks(targetChannelId);
				}
			}
		} catch {
			// Error dialog already shown by pakkiApiWithDialog.
		}
	}, [decodedId, loadBlocks, newBlockHost]);

	const handleRemoveBlock = useCallback(async (blockId: string) => {
		if (!decodedId) return;
		const targetChannelId = decodedId;
		try {
			await pakkiApiWithDialog('channels/blocks/delete', {
				channelId: targetChannelId,
				blockId,
			});
			if (currentChannelIdRef.current !== targetChannelId) return;
			blocksVersionRef.current += 1;
			setBlocks((prev) => prev.filter((b) => b.id !== blockId));
			if (!blocksLoadedRef.current) {
				loadBlocks(targetChannelId);
			}
		} catch {
			// Error dialog already shown by pakkiApiWithDialog.
		}
	}, [decodedId, loadBlocks]);

	const handleRemoveNoteFromChannel = useCallback(async () => {
		if (!decodedId) return;
		const { canceled, result: value } = await pakkiInputText({
			title: pakkiI18n.ts._channel.federationRemoveNote,
			placeholder: pakkiI18n.ts.noteIdOrUrl,
		});
		if (canceled || !value?.trim()) return;
		const trimmed = value.trim();
		const noteId = trimmed.includes('/') ? (trimmed.split('/').filter(Boolean).pop() ?? trimmed) : trimmed;
		await pakkiApiWithDialog('channels/remove-note', {
			channelId: decodedId,
			noteId,
		});
		await pakkiSuccess();
	}, [decodedId]);

	const handleSave = useCallback(async () => {
		const cleanedSlug = handleSlug.trim();
		const params = {
			name,
			description: description.length > 0 ? description : null,
			bannerId,
			avatarId,
			color: normalizeHexColor(color),
			isSensitive,
			allowRenoteToExternal,
			broadcastToPublicTimeline,
			federationEnabled,
			handle: cleanedSlug ? cleanedSlug : null,
			postPolicy,
		};

		if (decodedId) {
			await pakkiApiWithDialog('channels/update', {
				...params,
				channelId: decodedId,
				pinnedNoteIds,
			});
			bridge?.actions.invalidateCache?.('followedChannels');
			return;
		}

		const created = await pakkiApiWithDialog<Misskey.entities.Channel>('channels/create', params);
		if (created?.id) {
			bridge?.actions.invalidateCache?.('followedChannels');
			bridge?.actions.navigate(`/channels/${created.id}`);
		}
	}, [allowRenoteToExternal, avatarId, bannerId, bridge, broadcastToPublicTimeline, color, decodedId, description, federationEnabled, handleSlug, isSensitive, name, pinnedNoteIds, postPolicy]);

	const handleArchive = useCallback(async () => {
		if (!decodedId) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			title: pakkiI18n.tsx.channelArchiveConfirmTitle({ name }),
			text: pakkiI18n.ts.channelArchiveConfirmDescription,
		});
		if (canceled) return;
		await pakkiApi('channels/update', {
			channelId: decodedId,
			isArchived: true,
		});
		setFederationEnabled(false);
		bridge?.actions.invalidateCache?.('followedChannels');
		await pakkiSuccess();
	}, [bridge, decodedId, name]);

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: [],
		actions: [],
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '700px' },
		'data-pakki-channel-editor': decodedId ?? 'new',
	},
	loading
		? h(PakkiLoading)
		: loadError || !channelLoaded
			? h(PakkiResult, { type: 'error' })
			: h('div', { className: '_gaps_m' },
				h(PakkiInput, {
					value: name,
					label: pakkiI18n.ts.name,
					onChange: (val) => setName(String(val)),
				}),
				h(PakkiTextarea, {
					value: description,
					label: pakkiI18n.ts.description,
					mfmPreview: true,
					renderPreview: (text) => h(PakkiMfm, { text, isNote: false }),
					onChange: (val) => setDescription(val),
				}),
				h(PakkiInput, {
					type: 'color',
					value: normalizeHexColor(color),
					label: pakkiI18n.ts.color,
					onChange: (val) => setColor(normalizeHexColor(String(val))),
				}),
				h(PakkiSwitch, {
					checked: isSensitive,
					label: pakkiI18n.ts.sensitive,
					onChange: setIsSensitive,
				}),
				h(PakkiSwitch, {
					checked: allowRenoteToExternal,
					label: pakkiI18n.ts._channel.allowRenoteToExternal,
					onChange: (next) => {
						setAllowRenoteToExternal(next);
						if (!next) setFederationEnabled(false);
					},
				}),
				h(PakkiSwitch, {
					checked: broadcastToPublicTimeline,
					label: h('span', null, h('i', { className: 'ti ti-broadcast', style: { marginRight: '4px' }, 'aria-hidden': true }), pakkiI18n.ts._channel.broadcastToPublicTimeline),
					caption: pakkiI18n.ts._channel.broadcastToPublicTimelineDescription,
					onChange: setBroadcastToPublicTimeline,
				}),
				h(PakkiSwitch, {
					checked: federationEnabled,
					disabled: !allowRenoteToExternal || !serverAllowsChannelFederation,
					label: h('span', null, h('i', { className: 'ti ti-world', style: { marginRight: '4px' }, 'aria-hidden': true }), pakkiI18n.ts._channel.federationEnabled),
					caption: pakkiI18n.ts._channel.federationDescription,
					onChange: setFederationEnabled,
				}),
				(federationEnabled || handleSlug.length > 0) && h(PakkiInput, {
					value: handleSlug,
					disabled: !federationEnabled,
					placeholder: 'coffee',
					label: pakkiI18n.ts._channel.federationHandle,
					prefix: '@ch_',
					suffix: `@${host}`,
					caption: pakkiI18n.ts._channel.federationHandleCaption,
					onChange: (val) => setHandleSlug(String(val)),
				}),
				(federationEnabled || handleSlug.length > 0) && h(PakkiSelect<'open' | 'followers' | 'local_only'>, {
					items: postPolicyItems,
					value: postPolicy,
					disabled: !federationEnabled,
					label: pakkiI18n.ts._channel.federationPostPolicy,
					onChange: setPostPolicy,
				}),
				(federationEnabled || handleSlug.length > 0) && h('div', { className: styles.editorAvatarRow },
					h('div', { className: styles.editorAvatarLabel }, pakkiI18n.ts._channel.federationAvatar),
					h('div', { className: styles.editorAvatarCaption }, pakkiI18n.ts._channel.federationAvatarDescription),
					h('div', { className: styles.editorAvatarControls },
						avatarUrl && h('img', { src: avatarUrl, alt: '', className: styles.editorAvatarPreview }),
						avatarId == null
							? h(PakkiButton, {
								disabled: !federationEnabled,
								onClick: (ev) => {
									void handleSetAvatar(ev);
								},
							}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts._channel.setAvatar)
							: h(PakkiButton, {
								disabled: !federationEnabled,
								onClick: handleRemoveAvatar,
							}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts._channel.removeAvatar),
					),
				),
				h('div', null,
					bannerId == null
						? h(PakkiButton, {
							onClick: (ev) => {
								void handleSetBanner(ev);
							},
						}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts._channel.setBanner)
						: h('div', null,
							bannerUrl && h('img', { src: bannerUrl, alt: '', className: styles.editorBannerImg }),
							h(PakkiButton, {
								onClick: handleRemoveBanner,
							}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts._channel.removeBanner),
						),
				),
				h(PakkiFolder, {
					defaultOpen: true,
					label: pakkiI18n.ts.pinnedNotes,
				},
				h('div', { className: '_gaps' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						ariaLabel: pakkiI18n.ts.add,
						onClick: () => {
							void handleAddPinnedNote();
						},
					}, h('i', { className: 'ti ti-plus', 'aria-hidden': true })),
					h(PakkiDraggableList<{ id: string }>, {
						items: pinnedNoteIds.map((id) => ({ id })),
						direction: 'vertical',
						manualDragStart: true,
						onChange: (next) => setPinnedNoteIds(next.map((item) => item.id)),
						renderItem: (item, { dragStartProps }) => h('div', { className: styles.pinnedNoteRow },
							h('button', {
								type: 'button',
								className: cx('_button', styles.pinnedNoteHandle),
								tabIndex: -1,
								'aria-label': pakkiI18n.ts.rearrange,
								...dragStartProps,
							}, h('i', { className: 'ti ti-menu', 'aria-hidden': true })),
							h('span', { className: styles.pinnedNoteId }, item.id),
							h('button', {
								type: 'button',
								className: cx('_button', styles.pinnedNoteRemove),
								'aria-label': pakkiI18n.ts.remove,
								onClick: () => handleRemovePinnedNote(item.id),
							}, h('i', { className: 'ti ti-x', 'aria-hidden': true })),
						),
					}),
				),
				),
				decodedId && h(PakkiFolder, {
					defaultOpen: false,
					icon: h('i', { className: 'ti ti-shield-lock', 'aria-hidden': true }),
					label: pakkiI18n.ts._channel.federationBlocks,
				},
				h('div', { className: '_gaps' },
					h('div', { className: styles.blockAddRow },
						h('div', { style: { flex: 1 } },
							h(PakkiInput, {
								value: newBlockHost,
								placeholder: 'example.com',
								label: pakkiI18n.ts._channel.federationBlockHost,
								onChange: (val) => setNewBlockHost(String(val)),
							}),
						),
						h(PakkiButton, {
							primary: true,
							disabled: !newBlockHost.trim(),
							onClick: () => {
								void handleAddHostBlock();
							},
						}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts._channel.federationBlockAddHost),
					),
					blocksError
						? h(PakkiResult, { type: 'error' },
							h(PakkiButton, {
								onClick: () => {
									if (decodedId) loadBlocks(decodedId);
								},
							}, pakkiI18n.ts.retry),
						)
						: blocks.length === 0
							? h('div', { className: styles.blockEmptyText }, pakkiI18n.ts._channel.federationBlockEmpty)
							: h('div', { className: '_gaps_s' },
								blocks.map((b) => h('div', { key: b.id, className: styles.blockItem },
									h('span', null,
										h('i', { className: b.host ? 'ti ti-server' : 'ti ti-user-off', style: { marginRight: '6px' }, 'aria-hidden': true }),
										b.host ?? (b.user ? `@${b.user.username}${b.user.host ? `@${b.user.host}` : ''}` : b.userId),
									),
									h('button', {
										type: 'button',
										className: cx('_button', styles.blockRemoveBtn),
										'aria-label': pakkiI18n.ts.remove,
										onClick: () => {
											void handleRemoveBlock(b.id);
										},
									}, h('i', { className: 'ti ti-x', 'aria-hidden': true })),
								)),
							),
					h('div', null,
						h(PakkiButton, {
							danger: true,
							onClick: () => {
								void handleRemoveNoteFromChannel();
							},
						}, h('i', { className: 'ti ti-note-off', 'aria-hidden': true }), ' ', pakkiI18n.ts._channel.federationRemoveNoteButton),
					),
				),
				),
				h('div', { className: '_buttons' },
					h(PakkiButton, {
						primary: true,
						onClick: () => {
							void handleSave();
						},
					}, h('i', { className: 'ti ti-device-floppy', 'aria-hidden': true }), ' ', decodedId ? pakkiI18n.ts.save : pakkiI18n.ts.create),
					decodedId && h(PakkiButton, {
						danger: true,
						onClick: () => {
							void handleArchive();
						},
					}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.archive),
				),
			),
	),
	);
}
