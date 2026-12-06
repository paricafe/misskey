/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../../core/host-context.js';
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
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../../ui/PakkiTextarea.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { decodePathSegment, usePakkiPageMetadata } from '../../shared/route-url.js';
import { normalizeHexColor } from '../community-utils.js';
import styles from '../pakki-channels.module.scss';

export type PakkiChannelEditorPageProps = {
	channelId?: string;
};

export function PakkiChannelEditorPage({
	channelId,
}: PakkiChannelEditorPageProps) {
	const decodedId = useMemo(() => (channelId ? decodePathSegment(channelId) : undefined), [channelId]);
	const bridge = useOptionalPakkiBridge();

	const [loading, setLoading] = useState(Boolean(decodedId));
	const [loadError, setLoadError] = useState(false);
	const [channelLoaded, setChannelLoaded] = useState(decodedId == null);

	const [name, setName] = useState('');
	const [description, setDescription] = useState<string>('');
	const [bannerId, setBannerId] = useState<string | null>(null);
	const [bannerUrl, setBannerUrl] = useState<string | null>(null);
	const [color, setColor] = useState('#000000');
	const [isSensitive, setIsSensitive] = useState(false);
	const [allowRenoteToExternal, setAllowRenoteToExternal] = useState(true);
	const [pinnedNoteIds, setPinnedNoteIds] = useState<string[]>([]);

	const metadata = useMemo(() => ({
		title: decodedId ? pakkiI18n.ts._channel.edit : pakkiI18n.ts._channel.create,
		icon: 'ti ti-device-tv',
	}), [decodedId]);
	usePakkiPageMetadata(metadata, [decodedId]);

	useEffect(() => {
		if (!decodedId) {
			setLoading(false);
			setLoadError(false);
			setChannelLoaded(true);
			return;
		}
		let cancelled = false;
		setLoading(true);
		setLoadError(false);
		setChannelLoaded(false);

		void pakkiApi<Misskey.entities.Channel>('channels/show', { channelId: decodedId })
			.then((res) => {
				if (cancelled) return;
				setName(res.name);
				setDescription(res.description ?? '');
				setBannerId(res.bannerId);
				setBannerUrl(res.bannerUrl);
				setColor(normalizeHexColor(res.color));
				setIsSensitive(res.isSensitive);
				setAllowRenoteToExternal(res.allowRenoteToExternal);
				setPinnedNoteIds(res.pinnedNoteIds ?? []);
				setChannelLoaded(true);
				setLoading(false);
			})
			.catch(() => {
				if (cancelled) return;
				setLoadError(true);
				setLoading(false);
			});

		return () => {
			cancelled = true;
		};
	}, [decodedId]);

	useEffect(() => {
		if (!bannerId) {
			setBannerUrl(null);
			return;
		}
		let cancelled = false;
		void pakkiApi<Misskey.entities.DriveFile>('drive/files/show', { fileId: bannerId })
			.then((file) => {
				if (!cancelled && file?.url) {
					setBannerUrl(file.url);
				}
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [bannerId]);

	const handleSetBanner = useCallback(async (ev: ReactMouseEvent<HTMLElement>) => {
		const file = await selectFile({
			anchorElement: ev.currentTarget,
			multiple: false,
		});
		if (file?.id) {
			setBannerId(file.id);
			if (file.url) {
				setBannerUrl(file.url);
			}
		}
	}, []);

	const handleRemoveBanner = useCallback(() => {
		setBannerId(null);
		setBannerUrl(null);
	}, []);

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

	const handleSave = useCallback(async () => {
		const params = {
			name,
			description: description.length > 0 ? description : null,
			bannerId,
			color: normalizeHexColor(color),
			isSensitive,
			allowRenoteToExternal,
		};

		if (decodedId) {
			await pakkiApiWithDialog('channels/update', {
				...params,
				channelId: decodedId,
				pinnedNoteIds,
			});
			return;
		}

		const created = await pakkiApiWithDialog<Misskey.entities.Channel>('channels/create', params);
		if (created?.id) {
			bridge?.actions.navigate(`/channels/${created.id}`);
		}
	}, [allowRenoteToExternal, bannerId, bridge, color, decodedId, description, isSensitive, name, pinnedNoteIds]);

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
		await pakkiSuccess();
	}, [decodedId, name]);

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
					onChange: setAllowRenoteToExternal,
				}),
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
