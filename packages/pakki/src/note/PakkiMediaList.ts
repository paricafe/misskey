/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useId, useMemo, useRef } from 'react';
import { pakkiOpenLightbox } from '../overlays/PakkiOverlayHost.js';
import { cx, h } from '../shell/h.js';
import {
	PakkiMediaAudio,
	PakkiMediaBanner,
	PakkiMediaImage,
	PakkiMediaVideo,
} from './PakkiMediaItems.js';
import {
	getPakkiMediaType,
	isPakkiPreviewableMime,
	usePakkiNoteContext,
} from './note-context.js';
import styles from './pakki-media-list.module.scss';
import type { PakkiLightboxContent } from '../overlays/PakkiMediaLightbox.js';
import type * as Misskey from 'misskey-js';
import type { CSSProperties, MouseEvent as ReactMouseEvent, MutableRefObject } from 'react';

export type PakkiMediaListProps = {
	mediaList: Misskey.entities.DriveFile[];
	user?: Misskey.entities.UserLite | null;
	raw?: boolean;
	className?: string;
	openGalleryRef?: MutableRefObject<(() => void) | null>;
	onClick?: (ev: ReactMouseEvent<HTMLDivElement>) => void;
};

export function PakkiMediaList({
	mediaList,
	raw = false,
	className,
	openGalleryRef,
	onClick,
}: PakkiMediaListProps) {
	const noteCtx = usePakkiNoteContext();
	const galleryRef = useRef<HTMLDivElement | null>(null);
	const revealedMapRef = useRef<Map<string, boolean>>(new Map());
	const markerId = useId();

	const { previewable, nonPreviewable } = useMemo(() => {
		const nextPreviewable: Misskey.entities.DriveFile[] = [];
		const nextNonPreviewable: Misskey.entities.DriveFile[] = [];
		for (const file of mediaList) {
			if (isPakkiPreviewableMime(file.type)) {
				nextPreviewable.push(file);
			} else {
				nextNonPreviewable.push(file);
			}
		}
		return {
			previewable: nextPreviewable,
			nonPreviewable: nextNonPreviewable,
		};
	}, [mediaList]);

	const count = previewable.length;
	const oneAppearance = noteCtx?.mediaListLayout ?? 'default';

	const galleryStyle = useMemo<CSSProperties | undefined>(() => {
		const img = previewable[0];
		if (count !== 1 || !img || (!img.type.startsWith('image') && !img.type.startsWith('video'))) {
			return undefined;
		}
		const w = img.properties.width;
		const hVal = img.properties.height;
		const hasDimensions = typeof w === 'number' && typeof hVal === 'number' && w > 0 && hVal > 0;
		const rawRatio = hasDimensions ? (w / hVal) : (16 / 9);
		const ratioMax = (ratio: number) => `${Math.max(ratio, rawRatio)} / 1`;
		switch (oneAppearance) {
			case '16_9':
				return { aspectRatio: ratioMax(16 / 9) };
			case '1_1':
				return { aspectRatio: ratioMax(1) };
			case '2_3':
				return { aspectRatio: ratioMax(2 / 3) };
			default:
				return { aspectRatio: hasDimensions ? `${w} / ${hVal}` : '16 / 9' };
		}
	}, [count, oneAppearance, previewable]);

	const handleRevealedChange = useCallback((fileId: string, revealed: boolean) => {
		revealedMapRef.current.set(fileId, revealed);
	}, []);

	const openGallery = useCallback((targetId?: string) => {
		const id = targetId ?? previewable[0]?.id;
		if (!id) return;

		const sourceElements = new Map<string, HTMLElement>();
		const contents: PakkiLightboxContent[] = previewable.map((media) => {
			const marker = `${markerId}:${media.id}`;
			const sourceEl = galleryRef.current?.querySelector(`[data-marker="${marker}"]`) as HTMLElement | null;
			if (sourceEl) sourceElements.set(media.id, sourceEl);
			const mediaType = getPakkiMediaType(media);
			return {
				id: media.id,
				type: mediaType === 'unknown' ? 'image' : mediaType,
				url: media.url,
				thumbnailUrl: media.thumbnailUrl,
				width: media.properties.width,
				height: media.properties.height,
				filename: media.name,
				isSensitive: media.isSensitive,
				blurhash: media.blurhash,
				comment: media.comment,
				sourceElement: sourceEl,
			};
		});

		const initiallyRevealedIds = previewable
			.filter((item) => revealedMapRef.current.get(item.id) === true)
			.map((item) => item.id);

		const defaultIndex = Math.max(0, contents.findIndex((c) => c.id === id));

		if (noteCtx?.onOpenLightbox) {
			noteCtx.onOpenLightbox(previewable, defaultIndex, {
				initiallyRevealedIds,
				sourceElements,
			});
			return;
		}

		pakkiOpenLightbox(contents, {
			defaultIndex,
			initiallyRevealedContentIds: initiallyRevealedIds,
			highlightSensitiveMedia: noteCtx?.highlightSensitiveMedia,
			forceHideNsfw: noteCtx?.nsfw === 'force',
			ignoreNsfw: noteCtx?.nsfw === 'ignore',
			useNativeVideoAudioControls: noteCtx?.useNativeVideoAudioControls,
			confirmSensitiveReveal: Boolean(noteCtx?.confirmWhenRevealingSensitiveMedia),
		});
	}, [markerId, noteCtx, previewable]);

	const onMediaClick = useCallback((file: Misskey.entities.DriveFile) => {
		if (noteCtx?.imageNewTab) {
			if (typeof window !== 'undefined') {
				window.open(file.url, '_blank');
			}
			return;
		}
		openGallery(file.id);
	}, [noteCtx?.imageNewTab, openGallery]);

	useEffect(() => {
		if (!openGalleryRef) return undefined;
		openGalleryRef.current = () => openGallery();
		return () => {
			openGalleryRef.current = null;
		};
	}, [openGallery, openGalleryRef]);

	const countClass = count === 1
		? cx(
			styles.n1,
			oneAppearance === '16_9' && styles.n116_9,
			oneAppearance === '1_1' && styles.n11_1,
			oneAppearance === '2_3' && styles.n12_3,
		)
		: count === 2
			? styles.n2
			: count === 3
				? styles.n3
				: count === 4
					? styles.n4
					: styles.nMany;

	return h('div', {
		className: cx(styles.root, className),
		'data-telemetry-region': 'media',
		onClick,
	},
	nonPreviewable.map((media) => h(PakkiMediaBanner, { key: media.id, media })),
	count > 0 && h('div', { className: styles.container },
		h('div', {
			ref: galleryRef,
			style: galleryStyle,
			className: cx(
				styles.medias,
				noteCtx?.showMediaListByGridInWideArea && styles.gridInWideArea,
				countClass,
			),
		},
		previewable.map((media) => {
			if (media.type.startsWith('audio')) {
				return h(PakkiMediaAudio, {
					key: `audio:${media.id}`,
					className: styles.media,
					audio: media,
					onMediaClick: () => onMediaClick(media),
				});
			}
			if (media.type.startsWith('video')) {
				return h(PakkiMediaVideo, {
					key: `video:${media.id}`,
					className: styles.media,
					marker: `${markerId}:${media.id}`,
					video: media,
					onMediaClick: () => onMediaClick(media),
					onRevealedChange: handleRevealedChange,
				});
			}
			if (media.type.startsWith('image')) {
				return h(PakkiMediaImage, {
					key: `image:${media.id}`,
					className: styles.media,
					marker: `${markerId}:${media.id}`,
					disableImageLink: true,
					image: media,
					raw,
					onMediaClick: () => onMediaClick(media),
					onRevealedChange: handleRevealedChange,
				});
			}
			return null;
		}),
		),
	),
	);
}
