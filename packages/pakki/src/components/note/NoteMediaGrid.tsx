/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo, useState } from 'react';
import { usePakkiCopy, usePakkiOverlay, usePakkiPreferences } from '../../core/context.js';
import { appendStaticFlag } from '../../core/emojis.js';
import { decodeBlurHashToDataUrl } from './blurhash.js';
import { formatFileSize } from './note-format.js';
import styles from './note-widgets.module.scss';
import type { PakkiLightboxMediaItem } from '../../core/overlay.js';
import type { entities } from 'misskey-js';
import type { MouseEvent } from 'react';

function classifyMediaKind(file: entities.DriveFile): 'image' | 'video' | 'audio' | 'other' {
	if (file.type.startsWith('image/')) return 'image';
	if (file.type.startsWith('video/')) return 'video';
	if (file.type.startsWith('audio/')) return 'audio';
	return 'other';
}

export function NoteMediaGrid(props: {
	files: readonly entities.DriveFile[];
}) {
	const { state: prefs } = usePakkiPreferences();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();
	const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());

	const visualFiles = useMemo(
		() => props.files.filter((file) => classifyMediaKind(file) === 'image' || classifyMediaKind(file) === 'video' || classifyMediaKind(file) === 'audio'),
		[props.files],
	);

	const otherFiles = useMemo(
		() => props.files.filter((file) => classifyMediaKind(file) === 'other'),
		[props.files],
	);

	const imageOrVideoFiles = useMemo(
		() => visualFiles.filter((file) => classifyMediaKind(file) === 'image' || classifyMediaKind(file) === 'video'),
		[visualFiles],
	);

	const audioFiles = useMemo(
		() => visualFiles.filter((file) => classifyMediaKind(file) === 'audio'),
		[visualFiles],
	);

	if (props.files.length === 0) return null;

	const visibleGridFiles = imageOrVideoFiles.slice(0, 4);
	const overflowCount = Math.max(0, imageOrVideoFiles.length - 4);
	const gridClass = visibleGridFiles.length === 1
		? styles.mediaGrid1
		: visibleGridFiles.length === 2
			? styles.mediaGrid2
			: visibleGridFiles.length === 3
				? styles.mediaGrid3
				: styles.mediaGrid4;

	const openAt = (index: number, ev: MouseEvent<HTMLElement>) => {
		ev.stopPropagation();
		const targetEl = ev.currentTarget;
		const rect = targetEl.getBoundingClientRect();
		const items: PakkiLightboxMediaItem[] = imageOrVideoFiles.map((file, idx) => ({
			id: file.id,
			src: file.url,
			type: classifyMediaKind(file) === 'video' ? 'video' : 'image',
			alt: file.comment ?? file.name,
			width: file.properties.width,
			height: file.properties.height,
			sensitive: file.isSensitive,
			blurhash: file.blurhash,
			sourceRect: idx === index
				? { top: rect.top, left: rect.left, width: rect.width, height: rect.height }
				: null,
		}));
		overlay.openLightbox(items, index);
	};

	const revealSensitive = (id: string, ev: MouseEvent<HTMLButtonElement>) => {
		ev.stopPropagation();
		setRevealedIds((prev) => {
			const next = new Set(prev);
			next.add(id);
			return next;
		});
	};

	return (
		<>
			{visibleGridFiles.length > 0 ? (
				<div className={`${styles.mediaGrid} ${gridClass}`}>
					{visibleGridFiles.map((file, idx) => {
						const kind = classifyMediaKind(file);
						const hidden = file.isSensitive && !prefs.showNsfw && !revealedIds.has(file.id);
						const blurUrl = file.blurhash ? decodeBlurHashToDataUrl(file.blurhash) : null;
						const imgSrc = appendStaticFlag(file.thumbnailUrl ?? file.url, prefs.disableAnimatedImages);

						return (
							<div
								key={file.id}
								className={styles.mediaCell}
								style={blurUrl ? { backgroundImage: `url("${blurUrl}")`, backgroundSize: 'cover' } : undefined}
								onClick={(ev) => {
									if (!hidden && kind === 'image') openAt(idx, ev);
								}}
							>
								{kind === 'video' ? (
									<video
										src={file.url}
										poster={file.thumbnailUrl ?? undefined}
										controls={!hidden}
										preload="metadata"
										className={styles.mediaVideo}
										onClick={(ev) => ev.stopPropagation()}
									/>
								) : (
									<img
										src={imgSrc}
										alt={file.comment ?? file.name}
										title={file.comment ?? undefined}
										loading="lazy"
										decoding="async"
										className={styles.mediaImg}
									/>
								)}

								{hidden ? (
									<button
										type="button"
										className={styles.sensitiveVeil}
										onClick={(ev) => revealSensitive(file.id, ev)}
									>
										<i className="ti ti-eye-off" aria-hidden="true" />
										<span>{t('sensitiveReveal')}</span>
									</button>
								) : null}

								{!hidden && file.comment ? (
									<span className={styles.altBadge}>ALT</span>
								) : null}

								{idx === 3 && overflowCount > 0 ? (
									<span className={styles.moreCountBadge}>+{overflowCount}</span>
								) : null}
							</div>
						);
					})}
				</div>
			) : null}

			{audioFiles.map((file) => (
				<audio
					key={file.id}
					src={file.url}
					controls
					preload="metadata"
					className={styles.mediaAudio}
					onClick={(ev) => ev.stopPropagation()}
				/>
			))}

			{otherFiles.map((file) => (
				<a
					key={file.id}
					href={file.url}
					target="_blank"
					rel="noopener noreferrer"
					className={styles.mediaFileCard}
					onClick={(ev) => ev.stopPropagation()}
				>
					<i className="ti ti-file" aria-hidden="true" />
					<span>{file.name}</span>
					{file.size ? <span>({formatFileSize(file.size)})</span> : null}
				</a>
			))}
		</>
	);
}
