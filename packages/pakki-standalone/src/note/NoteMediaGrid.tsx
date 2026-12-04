/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useMemo, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { i18n, tr } from '@/core/i18n.js';
import { openContextMenu, openLightbox } from '@/core/overlay.js';
import { copyToClipboard } from '@/core/pakki-copy.js';
import { usePref } from '@/core/preferences.js';
import { getStaticImageUrl } from '@/note/media-proxy.js';
import { Icon } from '@/ui/index.js';
import styles from '@/note/note-media.module.scss';
import { cx } from '@/shell/h.js';

function isPreviewable(mime: string): boolean {
	return mime.startsWith('image/') || mime.startsWith('video/') || mime.startsWith('audio/');
}

function shouldHideByDefault(file: Misskey.entities.DriveFile, nsfwPref: string): boolean {
	if (nsfwPref === 'ignore') return false;
	if (nsfwPref === 'force') return true;
	return file.isSensitive;
}

const MediaTile = memo(({
	file,
	raw,
	fillCover = false,
	onOpen,
}: {
	file: Misskey.entities.DriveFile;
	raw?: boolean;
	fillCover?: boolean;
	onOpen: (id: string) => void;
}) => {
	const nsfwMode = usePref('nsfw');
	const dataSaverMedia = usePref('dataSaver').media;
	const loadRaw = usePref('loadRawImages');
	const disableAnim = usePref('disableShowingAnimatedImages');
	const highlightSensitive = usePref('highlightSensitiveMedia');

	const [hide, setHide] = useState(() => shouldHideByDefault(file, nsfwMode));
	const [showAlt, setShowAlt] = useState(false);
	const isVideo = file.type.startsWith('video/');
	const isAudio = file.type.startsWith('audio/');

	const url = useMemo(() => (
		raw || loadRaw
			? file.url
			: disableAnim
				? getStaticImageUrl(file.url)
				: (file.thumbnailUrl ?? file.url)
	), [disableAnim, file.thumbnailUrl, file.url, loadRaw, raw]);

	const openMenu = useCallback((x: number, y: number) => {
		openContextMenu([
			{
				text: hide ? i18n.ts.show : i18n.ts.hide,
				icon: hide ? 'ti ti-eye' : 'ti ti-eye-off',
				action: () => {
					setShowAlt(false);
					setHide((v) => !v);
				},
			},
			{
				text: i18n.ts.copyUrl,
				icon: 'ti ti-copy',
				action: () => copyToClipboard(file.url),
			},
			{
				text: i18n.ts.openInNewTab,
				icon: 'ti ti-external-link',
				action: () => { window.open(file.url, '_blank', 'noopener'); },
			},
		], x, y);
	}, [file.url, hide]);

	const altButton = file.comment ? (
		<button
			type="button"
			className={cx(styles.indicator, styles.indicatorButton)}
			aria-label={tr(i18n.ts.caption, 'ALT')}
			aria-expanded={showAlt}
			onClick={(ev) => {
				ev.stopPropagation();
				setShowAlt((v) => !v);
			}}
		>
			ALT
		</button>
	) : null;

	const altOverlay = file.comment && showAlt ? (
		<div
			className={styles.altSheet}
			role="region"
			aria-label={tr(i18n.ts.caption, 'ALT')}
			data-pakki-alt-caption="true"
			onClick={(ev) => ev.stopPropagation()}
		>
			<div className={styles.altSheetBody}>{file.comment}</div>
			<button
				type="button"
				className={styles.altSheetClose}
				aria-label={tr(i18n.ts.close, 'Close')}
				onClick={(ev) => {
					ev.stopPropagation();
					setShowAlt(false);
				}}
			>
				<Icon name="x" size={14} />
			</button>
		</div>
	) : null;

	if (hide) {
		const hiddenIcon = file.isSensitive
			? 'eye-exclamation'
			: isVideo
				? 'video'
				: isAudio
					? 'music'
					: 'photo';
		const hiddenLabel = file.isSensitive
			? i18n.ts.sensitive
			: isVideo
				? tr(i18n.ts.video, 'Video')
				: isAudio
					? tr(i18n.ts.audio, 'Audio')
					: i18n.ts.image;
		const previewThumb = isVideo ? file.thumbnailUrl : isAudio ? null : url;

		return (
			<div
				role="button"
				tabIndex={0}
				className={cx(
					styles.media,
					fillCover && styles.fillCoverMedia,
					styles.hidden,
					file.isSensitive && highlightSensitive && styles.sensitive,
				)}
				onClick={(ev) => {
					ev.stopPropagation();
					setHide(false);
				}}
				onKeyDown={(ev) => {
					if (ev.key === 'Enter' || ev.key === ' ') {
						ev.preventDefault();
						ev.stopPropagation();
						setHide(false);
					}
				}}
				onContextMenu={(ev) => {
					ev.preventDefault();
					ev.stopPropagation();
					openMenu(ev.clientX, ev.clientY);
				}}
			>
				<div className={styles.imageContainer} title={file.name}>
					{dataSaverMedia || !previewThumb ? (
						<div className={styles.image} style={{ background: '#333' }} />
					) : (
						<img
							src={previewThumb}
							alt={file.comment || file.name}
							title={file.comment || file.name}
							className={styles.image}
							style={{ filter: 'blur(24px) brightness(0.65)', transform: 'scale(1.08)' }}
							loading="eager"
							decoding="async"
						/>
					)}
				</div>
				<div className={styles.hiddenText}>
					<div className={styles.hiddenTextWrapper}>
						<b style={{ display: 'block' }}>
							<Icon name={hiddenIcon} />{' '}
							{hiddenLabel}
						</b>
						<span style={{ display: 'block' }}>{i18n.ts.clickToShow}</span>
					</div>
				</div>
			</div>
		);
	}

	if (isVideo) {
		return (
			<div
				className={cx(
					styles.media,
					styles.mediaInteractive,
					fillCover && styles.fillCoverMedia,
					styles.visible,
					file.isSensitive && highlightSensitive && styles.sensitive,
				)}
				onClick={(ev) => ev.stopPropagation()}
				onContextMenu={(ev) => {
					ev.preventDefault();
					ev.stopPropagation();
					openMenu(ev.clientX, ev.clientY);
				}}
			>
				<video
					className={styles.image}
					src={file.url}
					poster={file.thumbnailUrl ?? undefined}
					controls
					preload="metadata"
				/>
				{(file.comment || file.isSensitive) && (
					<div className={styles.indicators}>
						{altButton}
						{file.isSensitive && (
							<div className={styles.indicator} style={{ color: 'var(--MI_THEME-warn)' }} title={i18n.ts.sensitive}>
								<Icon name="eye-exclamation" />
							</div>
						)}
					</div>
				)}
				<div className={styles.videoActions}>
					<button
						type="button"
						aria-label={tr(i18n.ts.windowMaximize, 'Expand')}
						title={tr(i18n.ts.windowMaximize, 'Expand')}
						className={cx('_button', styles.videoActionBtn)}
						onClick={(ev) => {
							ev.stopPropagation();
							onOpen(file.id);
						}}
					>
						<Icon name="arrows-maximize" size={14} />
					</button>
					<button
						type="button"
						aria-label={i18n.ts.hide}
						title={i18n.ts.hide}
						className={cx('_button', styles.videoActionBtn)}
						onClick={(ev) => {
							ev.stopPropagation();
							setShowAlt(false);
							setHide(true);
						}}
					>
						<Icon name="eye-off" size={14} />
					</button>
				</div>
				{altOverlay}
			</div>
		);
	}

	if (isAudio) {
		return (
			<div
				className={cx(
					styles.media,
					styles.mediaInteractive,
					styles.audioTile,
					styles.visible,
					file.isSensitive && highlightSensitive && styles.sensitive,
				)}
				onClick={(ev) => ev.stopPropagation()}
				onContextMenu={(ev) => {
					ev.preventDefault();
					ev.stopPropagation();
					openMenu(ev.clientX, ev.clientY);
				}}
			>
				<div className={styles.audioRow}>
					<audio src={file.url} controls className={styles.audioPlayer} />
					<div className={styles.audioActions}>
						{altButton}
						<button
							type="button"
							aria-label={i18n.ts.hide}
							title={i18n.ts.hide}
							className={cx('_button', styles.videoActionBtn)}
							onClick={(ev) => {
								ev.stopPropagation();
								setShowAlt(false);
								setHide(true);
							}}
						>
							<Icon name="eye-off" size={14} />
						</button>
					</div>
				</div>
				{file.comment && showAlt && (
					<div
						className={styles.audioAltBox}
						role="region"
						aria-label={tr(i18n.ts.caption, 'ALT')}
						data-pakki-alt-caption="true"
						onClick={(ev) => ev.stopPropagation()}
					>
						{file.comment}
					</div>
				)}
			</div>
		);
	}

	return (
		<div
			className={cx(
				styles.media,
				fillCover && styles.fillCoverMedia,
				styles.visible,
				file.isSensitive && highlightSensitive && styles.sensitive,
			)}
			onClick={(ev) => {
				ev.stopPropagation();
				onOpen(file.id);
			}}
			onContextMenu={(ev) => {
				ev.preventDefault();
				ev.stopPropagation();
				openMenu(ev.clientX, ev.clientY);
			}}
		>
			<div className={styles.imageContainer} title={file.name}>
				<img
					src={url}
					alt={file.comment || file.name}
					title={file.comment || file.name}
					className={styles.image}
					loading="eager"
					decoding="async"
				/>
			</div>
			<div className={styles.indicators}>
				{['image/gif', 'image/apng'].includes(file.type) && <div className={styles.indicator}>GIF</div>}
				{altButton}
				{file.isSensitive && (
					<div className={styles.indicator} style={{ color: 'var(--MI_THEME-warn)' }} title={i18n.ts.sensitive}>
						<Icon name="eye-exclamation" />
					</div>
				)}
			</div>
			<button
				type="button"
				aria-label={i18n.ts.more}
				aria-haspopup="menu"
				className={cx('_button', styles.menu, styles.menuBottom)}
				onClick={(ev) => {
					ev.stopPropagation();
					const r = ev.currentTarget.getBoundingClientRect();
					openMenu(r.left, r.bottom);
				}}
			>
				<Icon name="dots" style={{ verticalAlign: 'middle' }} />
			</button>
			<button
				type="button"
				aria-label={i18n.ts.hide}
				className={cx('_button', styles.menu, styles.menuTop)}
				onClick={(ev) => {
					ev.stopPropagation();
					setShowAlt(false);
					setHide(true);
				}}
			>
				<Icon name="eye-off" style={{ verticalAlign: 'middle' }} />
			</button>
			{altOverlay}
		</div>
	);
});

export const NoteMediaGrid = memo(({
	mediaList,
	raw = false,
	fillCover = false,
}: {
	mediaList: Misskey.entities.DriveFile[];
	raw?: boolean;
	fillCover?: boolean;
}) => {
	const gridInWideArea = usePref('showMediaListByGridInWideArea');
	const oneAppearance = usePref('mediaListWithOneImageAppearance');
	const imageNewTab = usePref('imageNewTab');

	const { previewable, nonPreviewable } = useMemo(() => {
		const prev: Misskey.entities.DriveFile[] = [];
		const nonPrev: Misskey.entities.DriveFile[] = [];
		for (const file of mediaList) {
			if (isPreviewable(file.type)) prev.push(file);
			else nonPrev.push(file);
		}
		return { previewable: prev, nonPreviewable: nonPrev };
	}, [mediaList]);

	const count = previewable.length;

	const galleryStyle = useMemo<CSSProperties | undefined>(() => {
		const first = mediaList[0];
		if (mediaList.length !== 1 || !first?.properties?.width || !first?.properties?.height) return undefined;
		const ratioMax = (r: number) => `${Math.max(r, first.properties.width! / first.properties.height!)} / 1`;
		switch (oneAppearance) {
			case '16_9': return { aspectRatio: ratioMax(16 / 9) };
			case '1_1': return { aspectRatio: ratioMax(1) };
			case '2_3': return { aspectRatio: ratioMax(2 / 3) };
			default: return undefined;
		}
	}, [mediaList, oneAppearance]);

	const onOpen = useCallback((id: string) => {
		const target = previewable.find((f) => f.id === id);
		if (target && imageNewTab) {
			window.open(target.url, '_blank');
			return;
		}
		const idx = Math.max(0, previewable.findIndex((f) => f.id === id));
		openLightbox(previewable, idx);
	}, [imageNewTab, previewable]);

	return (
		<div className={cx(styles.root, fillCover && styles.fillCoverRoot)} onClick={(ev) => ev.stopPropagation()}>
			{nonPreviewable.map((media) => (
				<a key={media.id} href={media.url} target="_blank" rel="noopener noreferrer" className={styles.banner}>
					<Icon name="file" />
					<span>{media.name}</span>
				</a>
			))}
			{count > 0 && (
				<div className={styles.container}>
					<div
						style={galleryStyle}
						className={cx(
							styles.medias,
							fillCover && styles.fillCoverMedias,
							gridInWideArea && styles.gridInWideArea,
							count === 1 ? cx(
								styles.n1,
								oneAppearance === '16_9' && styles.n116_9,
								oneAppearance === '1_1' && styles.n11_1,
								oneAppearance === '2_3' && styles.n12_3,
							) : count === 2 ? styles.n2 : count === 3 ? styles.n3 : count === 4 ? styles.n4 : styles.nMany,
						)}
					>
						{previewable.map((file) => (
							<MediaTile key={file.id} file={file} raw={raw} fillCover={fillCover} onOpen={onOpen} />
						))}
					</div>
				</div>
			)}
		</div>
	);
});
