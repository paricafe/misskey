/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { pakkiI18n } from '../core/runtime.js';
import { usePakkiMfmContext } from '../mfm/mfm-context.js';
import { pakkiContextMenu, pakkiPopupMenu } from '../overlays/PakkiOverlayHost.js';
import { PakkiSystemIcon } from '../overlays/PakkiSystemIcon.js';
import { cx, h } from '../shell/h.js';
import { PakkiImgWithBlurhash } from './PakkiBlurhash.js';
import {
	canRevealPakkiFile,
	formatPakkiBytes,
	shouldHidePakkiFileByDefault,
	usePakkiNoteContext,
} from './note-context.js';
import styles from './pakki-media-list.module.scss';
import type { PakkiMenuItemInput } from '../overlays/PakkiMenu.js';
import type * as Misskey from 'misskey-js';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';

const AUDIO_WAVE_PATHS = [
	'm2852.4 363.63h-21.65v8.17h21.65zm29.53 0h-21.65v8.17h21.65zm29.53 0h-21.65v8.17h21.65z',
	'm1966.5 371.8h-21.65v-8.17h21.65zm29.53-45.33h-21.65v82.48h21.65zm29.53-51.19h-21.65v184.86h21.65z',
	'm2468.6 363.63h-21.65v8.17h21.65zm-29.53-158.13h-21.65v324.42h21.65zm-29.53-85.62h-21.65v495.67h21.65z',
	'm2320.9 52.6h-21.65v630.22h21.65zm59.06 0h-21.65v630.22h21.65zm-29.53-52.6h-21.65v735.42h21.65v-735.41z',
	'm2498.1 320.48h-21.65v94.47h21.65zm59.06-200.6h-21.65v495.67h21.65zm-29.53 114.98h-21.65v265.71h21.65z',
	'm2084.7 234.86h-21.65v265.71h21.65zm29.53-89.29h-21.65v444.3h21.65zm-59.06 71.31h-21.65v301.67h21.65z',
	'm2202.8 363.63h-21.65v8.17h21.65zm-59.06-139.94h-21.65v288.05h21.65zm29.53 87.58h-21.65v112.9h21.65z',
	'm2645.7 262.99h-21.65v209.44h21.65zm-59.06-117.43h-21.65v444.3h21.65v-444.29zm29.53 149.23h-21.65v145.84h21.65z',
	'm2704.8 262.99h-21.65v209.44h21.65zm-29.53-28.13h-21.65v265.71h21.65zm59.06 59.94h-21.65v145.84h21.65z',
	'm2822.9 349.18h-21.65v37.07h21.65zm-29.53-28.7h-21.65v94.47h21.65zm-29.53-25.69h-21.65v145.84h21.65z',
	'm2261.8 171.25h-21.65v392.92h21.65zm29.53-51.37h-21.65v495.67h21.65zm-59.06 174.92h-21.65v145.84h21.65z',
	'm297.93 374.56h-22.45v-8.48h22.45zm30.61-8.48h-22.45v8.48h22.45zm30.61 0h-22.45v8.48h22.45z',
	'm940.74 366.09h-22.45v8.48h22.45zm30.61 0h-22.45v8.48h22.45zm30.61 0h-22.45v8.48h22.45z',
	'm512.2 366.09h-22.45v8.48h22.45zm30.61 0h-22.45v8.48h22.45zm-61.22-62.42h-22.44v133.32h22.44z',
	'm573.42 366.09h-22.45v8.48h22.45zm30.61 0h-22.45v8.48h22.45zm30.61-62.42h-22.44v133.32h22.44z',
	'm114.27 222.53h-22.44v295.59h22.44zm61.22 0h-22.44v295.59h22.44zm-30.61-39.7h-22.44v375h22.44v-375.01z',
	'm818.29 222.53h-22.44v295.59h22.44zm-61.22-129.47h-22.44v554.53h22.44zm30.61-36.25h-22.44v627.03h22.44z',
	'm22.44 20.55h-22.44v699.54h22.44zm30.61 36.25h-22.44v627.04h22.44v-627.03zm30.61 210.61h-22.44v205.82h22.44z',
	'm267.31 303.66h-22.44v133.32h22.44zm-61.22-36.25h-22.44v205.82h22.44zm30.61 0h-22.44v205.82h22.44z',
	'm389.75 303.66h-22.44v133.32h22.44zm30.61 0h-22.44v133.32h22.44zm30.61-36.25h-22.44v205.82h22.44z',
	'm726.46 141.39h-22.44v457.86h22.44zm-30.61 41.43h-22.44v375h22.44zm-30.61 84.59h-22.44v205.82h22.44z',
	'm910.12 222.53h-22.44v295.59h22.44zm-61.22-39.7h-22.44v375h22.44v-375.01zm30.61 84.59h-22.44v205.82h22.44z',
	'm1286.3 524.19h-19.72v-307.49h19.72zm-30.59-388.64h-19.72v469.79h19.72zm-30.59-63.76h-19.72v597.32h19.72z',
	'm1133.4 605.34h-19.72v-469.79h19.72zm30.59-533.55h-19.72v597.32h19.72zm30.59-49.85h-19.72v697.02h19.72z',
	'm1500.5 469.7h-19.72v-198.51h19.72zm61.18-198.51h-19.72v198.51h19.72zm-30.59-26.66h-19.72v251.84h19.72z',
	'm1408.7 605.34h-19.72v-469.79h19.72zm30.59-445.45h-19.72v421.1h19.72v-421.09zm30.59 141.44h-19.72v138.23h19.72z',
	'm1653.4 415.21h-19.72v-89.53h19.72zm-61.18-113.88h-19.72v138.23h19.72zm30.59 0h-19.72v138.23h19.72z',
	'm1775.8 415.21h-19.72v-89.53h19.72zm30.59-89.53h-19.72v89.53h19.72zm30.59-24.35h-19.72v138.23h19.72z',
	'm1102.8 556.65h-19.72v-372.41h19.72zm-30.59-255.32h-19.72v138.23h19.72zm-30.59 64.89h-19.72v8.45h19.72z',
	'm1347.5 415.21h-19.72v-89.53h19.72zm30.59-170.69h-19.72v251.84h19.72v-251.83zm-61.18 121.7h-19.72v8.45h19.72z',
	'm1684 374.67h-19.72v-8.45h19.72zm30.59-8.45h-19.72v8.45h19.72zm30.59 0h-19.72v8.45h19.72z',
	'm1867.6 415.21h-19.72v-89.53h19.72zm61.18-48.99h-19.72v8.45h19.72zm-30.59 0h-19.72v8.45h19.72z',
];

function buildDefaultFileMenu(onHide: () => void): PakkiMenuItemInput[] {
	return [{
		text: pakkiI18n.ts.hide,
		icon: 'ti ti-eye-off',
		action: onHide,
	}];
}

export type PakkiMediaImageProps = {
	image: Misskey.entities.DriveFile;
	raw?: boolean;
	cover?: boolean;
	disableImageLink?: boolean;
	controls?: boolean;
	marker?: string;
	className?: string;
	onMediaClick?: (ev: ReactMouseEvent<HTMLElement>) => void;
	onRevealedChange?: (fileId: string, revealed: boolean) => void;
};

export function PakkiMediaImage({
	image,
	raw = false,
	cover = false,
	disableImageLink = false,
	controls = true,
	marker,
	className,
	onMediaClick,
	onRevealedChange,
}: PakkiMediaImageProps) {
	const noteCtx = usePakkiNoteContext();
	const mfmCtx = usePakkiMfmContext();
	const defaultHide = shouldHidePakkiFileByDefault(image, noteCtx);
	const [hide, setHideState] = useState(defaultHide);
	const onRevealedChangeRef = useRef(onRevealedChange);
	onRevealedChangeRef.current = onRevealedChange;

	useLayoutEffect(() => {
		setHideState(defaultHide);
		onRevealedChangeRef.current?.(image.id, !defaultHide);
	}, [defaultHide, image.id]);

	const setHide = useCallback((value: boolean) => {
		setHideState(value);
		onRevealedChange?.(image.id, !value);
	}, [image.id, onRevealedChange]);

	const dataSaverMedia = noteCtx?.dataSaverMedia ?? false;
	const highlightSensitive = noteCtx?.highlightSensitiveMedia ?? false;
	const enableHqPlaceholder = noteCtx?.enableHighQualityImagePlaceholders ?? true;
	const disableAnim = Boolean(noteCtx?.disableShowingAnimatedImages ?? mfmCtx?.disableShowingAnimatedImages);

	const url = (raw || noteCtx?.loadRawImages)
		? image.url
		: disableAnim && mfmCtx?.getStaticImageUrl
			? mfmCtx.getStaticImageUrl(image.url)
			: (image.thumbnailUrl ?? image.url);

	const handleClick = useCallback(async (ev: ReactMouseEvent<HTMLDivElement>) => {
		if (!controls) {
			onMediaClick?.(ev);
			return;
		}
		if (hide) {
			ev.preventDefault();
			ev.stopPropagation();
			if (!(await canRevealPakkiFile(image, noteCtx))) {
				return;
			}
			setHide(false);
		} else {
			onMediaClick?.(ev);
		}
	}, [controls, hide, image, noteCtx, onMediaClick, setHide]);

	const resolveMenu = useCallback((): PakkiMenuItemInput[] => {
		if (noteCtx?.getFileMenu) {
			return noteCtx.getFileMenu(image, (nextHide) => setHide(nextHide));
		}
		return buildDefaultFileMenu(() => setHide(true));
	}, [image, noteCtx, setHide]);

	const handleShowMenu = useCallback((ev: ReactMouseEvent<HTMLButtonElement>) => {
		ev.stopPropagation();
		void pakkiPopupMenu(resolveMenu(), ev.currentTarget);
	}, [resolveMenu]);

	const handleContextMenu = useCallback((ev: ReactMouseEvent<HTMLDivElement>) => {
		ev.stopPropagation();
		ev.preventDefault();
		void pakkiContextMenu(resolveMenu(), ev);
	}, [resolveMenu]);

	let innerImage;
	if (enableHqPlaceholder || image.isSensitive) {
		innerImage = h(PakkiImgWithBlurhash, {
			hash: image.blurhash,
			src: hide && (dataSaverMedia || !enableHqPlaceholder) ? null : url,
			forceBlurhash: hide,
			sensitive: image.isSensitive,
			solidPlaceholder: !enableHqPlaceholder,
			cover: hide || cover,
			alt: image.comment || image.name,
			title: image.comment || image.name,
			width: image.properties.width,
			height: image.properties.height,
			style: hide && !image.isSensitive ? { filter: 'brightness(0.7)' } : undefined,
			className: styles.imageEl,
			marker,
		});
	} else if (hide) {
		const intrinsicRatio = image.properties.width && image.properties.height
			? `${image.properties.width} / ${image.properties.height}`
			: undefined;
		innerImage = h('div', {
			title: image.comment || image.name,
			style: {
				...(intrinsicRatio ? { aspectRatio: intrinsicRatio } : {}),
				...(hide ? { background: '#888' } : {}),
			},
			className: styles.imageEl,
		});
	} else {
		innerImage = h('img', {
			src: url,
			alt: image.comment || image.name,
			title: image.comment || image.name,
			width: image.properties.width,
			height: image.properties.height,
			loading: 'lazy',
			decoding: 'async',
			className: styles.imageEl,
			'data-marker': marker,
		});
	}

	return h('div', {
		'data-pakki-lightbox-source': !hide && marker ? image.id : undefined,
		'data-no-note-prefetch': 'true',
		className: cx(
			hide ? styles.imageHidden : styles.imageVisible,
			image.isSensitive && highlightSensitive && styles.sensitiveBorder,
			className,
		),
		onClick: (ev: ReactMouseEvent<HTMLDivElement>) => { void handleClick(ev); },
		onContextMenu: handleContextMenu,
	},
	disableImageLink
		? h('div', { title: image.name, className: styles.imageContainer }, innerImage)
		: h('a', {
			title: image.name,
			className: styles.imageContainer,
			href: image.url,
			style: { cursor: 'zoom-in' },
		}, innerImage),
	hide
		? h('div', { className: styles.hiddenText },
			h('div', { className: styles.hiddenTextWrapper },
				image.isSensitive
					? h('b', { style: { display: 'block' } },
						h('i', { className: 'ti ti-eye-exclamation' }),
						' ',
						`${pakkiI18n.ts.sensitive}${dataSaverMedia ? ` (${pakkiI18n.ts.image}${image.size ? ` ${formatPakkiBytes(image.size)}` : ''})` : ''}`,
					)
					: h('b', { style: { display: 'block' } },
						h('i', { className: 'ti ti-photo' }),
						' ',
						dataSaverMedia && image.size ? formatPakkiBytes(image.size) : pakkiI18n.ts.image,
					),
				controls && h('span', { style: { display: 'block' } }, pakkiI18n.ts.clickToShow),
			),
		)
		: controls
			? [
				h('div', { key: 'ind', className: styles.indicators },
					(image.type === 'image/gif' || image.type === 'image/apng') && h('div', { className: styles.indicator }, 'GIF'),
					image.comment && h('div', { className: styles.indicator }, 'ALT'),
					image.isSensitive && h('div', {
						className: styles.indicator,
						style: { color: 'var(--MI_THEME-warn)' },
						title: pakkiI18n.ts.sensitive,
					}, h('i', { className: 'ti ti-eye-exclamation' })),
				),
				h('button', {
					key: 'menu-bottom',
					type: 'button',
					className: cx('_button', styles.overlayMenu, styles.menuBottom),
					'aria-label': pakkiI18n.ts.options,
					onClick: handleShowMenu,
				}, h('i', { className: 'ti ti-dots', style: { verticalAlign: 'middle' }, 'aria-hidden': true })),
				h('button', {
					key: 'menu-top',
					type: 'button',
					className: cx('_button', styles.overlayMenu, styles.menuTop),
					'aria-label': pakkiI18n.ts.hide,
					onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
						ev.stopPropagation();
						setHide(true);
					},
				}, h('i', { className: 'ti ti-eye-off', style: { verticalAlign: 'middle' }, 'aria-hidden': true })),
			]
			: null,
	);
}

export type PakkiMediaVideoProps = {
	video: Misskey.entities.DriveFile;
	marker?: string;
	className?: string;
	onMediaClick?: (ev: ReactMouseEvent<HTMLElement>) => void;
	onRevealedChange?: (fileId: string, revealed: boolean) => void;
};

export function PakkiMediaVideo({
	video,
	marker,
	className,
	onMediaClick,
	onRevealedChange,
}: PakkiMediaVideoProps) {
	const noteCtx = usePakkiNoteContext();
	const defaultHide = shouldHidePakkiFileByDefault(video, noteCtx);
	const [hide, setHideState] = useState(defaultHide);
	const dataSaverMedia = noteCtx?.dataSaverMedia ?? false;
	const highlightSensitive = noteCtx?.highlightSensitiveMedia ?? false;

	useEffect(() => {
		setHideState(defaultHide);
	}, [defaultHide, video.id]);

	const setHide = useCallback((value: boolean) => {
		setHideState(value);
		onRevealedChange?.(video.id, !value);
	}, [onRevealedChange, video.id]);

	const reveal = useCallback(async (ev: ReactMouseEvent<HTMLButtonElement>) => {
		ev.stopPropagation();
		if (!(await canRevealPakkiFile(video, noteCtx))) return;
		setHide(false);
	}, [noteCtx, setHide, video]);

	const resolveMenu = useCallback((): PakkiMenuItemInput[] => {
		if (noteCtx?.getFileMenu) {
			return noteCtx.getFileMenu(video, (nextHide) => setHide(nextHide));
		}
		return buildDefaultFileMenu(() => setHide(true));
	}, [noteCtx, setHide, video]);

	return h('div', {
		tabIndex: 0,
		className: cx(
			styles.itemBox,
			video.isSensitive && highlightSensitive && styles.sensitiveBorder,
			className,
		),
		onContextMenu: (ev: ReactMouseEvent<HTMLDivElement>) => {
			ev.stopPropagation();
			ev.preventDefault();
			void pakkiContextMenu(resolveMenu(), ev);
		},
	},
	hide
		? h('button', {
			type: 'button',
			className: styles.mediaHiddenBtn,
			onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => { void reveal(ev); },
		},
		h('div', { className: styles.mediaHiddenLabel },
			video.isSensitive
				? h('b', { style: { display: 'block' } },
					h('i', { className: 'ti ti-eye-exclamation' }),
					' ',
					`${pakkiI18n.ts.sensitive}${dataSaverMedia ? ` (${pakkiI18n.ts.video}${video.size ? ` ${formatPakkiBytes(video.size)}` : ''})` : ''}`,
				)
				: h('b', { style: { display: 'block' } },
					h('i', { className: 'ti ti-movie' }),
					' ',
					dataSaverMedia && video.size ? formatPakkiBytes(video.size) : pakkiI18n.ts.video,
				),
			h('span', { style: { display: 'block' } }, pakkiI18n.ts.clickToShow),
		),
		)
		: h('div', {
			className: styles.videoRoot,
			'data-no-note-prefetch': 'true',
			onClick: (ev: ReactMouseEvent<HTMLDivElement>) => onMediaClick?.(ev),
		},
		video.thumbnailUrl
			? h('img', {
				className: styles.videoEl,
				src: video.thumbnailUrl,
				alt: video.comment ?? undefined,
				loading: 'lazy',
				decoding: 'async',
				'data-marker': marker,
			})
			: h('video', {
				className: styles.videoEl,
				width: video.properties.width || 640,
				height: video.properties.height || 360,
				preload: 'metadata',
				'data-marker': marker,
				...({ loading: 'lazy' } as Record<string, unknown>),
			}, h('source', { src: video.url })),
		h('div', { className: styles.playIconWrapper },
			h('div', { className: styles.playIcon }, h('i', { className: 'ti ti-player-play' })),
		),
		h('button', {
			type: 'button',
			className: cx('_button', styles.overlayMenu, styles.menuBottom),
			'aria-label': pakkiI18n.ts.options,
			onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
				ev.stopPropagation();
				void pakkiPopupMenu(resolveMenu(), ev.currentTarget);
			},
		}, h('i', { className: 'ti ti-dots', style: { verticalAlign: 'middle' }, 'aria-hidden': true })),
		h('button', {
			type: 'button',
			className: cx('_button', styles.overlayMenu, styles.menuTop),
			'aria-label': pakkiI18n.ts.hide,
			onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
				ev.stopPropagation();
				setHide(true);
			},
		}, h('i', { className: 'ti ti-eye-off', style: { verticalAlign: 'middle' }, 'aria-hidden': true })),
		),
	);
}

export type PakkiMediaAudioProps = {
	audio: Misskey.entities.DriveFile;
	className?: string;
	onMediaClick?: (ev: ReactMouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>) => void;
};

export function PakkiMediaAudio({
	audio,
	className,
	onMediaClick,
}: PakkiMediaAudioProps) {
	const noteCtx = usePakkiNoteContext();
	const [hide, setHide] = useState(() => shouldHidePakkiFileByDefault(audio, noteCtx));
	const dataSaverMedia = noteCtx?.dataSaverMedia ?? false;
	const highlightSensitive = noteCtx?.highlightSensitiveMedia ?? false;

	const reveal = useCallback(async (ev: ReactMouseEvent<HTMLButtonElement>) => {
		ev.stopPropagation();
		if (!(await canRevealPakkiFile(audio, noteCtx))) return;
		setHide(false);
	}, [audio, noteCtx]);

	const resolveMenu = useCallback((): PakkiMenuItemInput[] => {
		if (noteCtx?.getFileMenu) {
			return noteCtx.getFileMenu(audio, (nextHide) => setHide(nextHide));
		}
		return buildDefaultFileMenu(() => setHide(true));
	}, [audio, noteCtx]);

	return h('div', {
		className: cx(
			styles.itemBox,
			audio.isSensitive && highlightSensitive && styles.sensitiveBorder,
			className,
		),
		onContextMenu: (ev: ReactMouseEvent<HTMLDivElement>) => {
			ev.stopPropagation();
			ev.preventDefault();
			void pakkiContextMenu(resolveMenu(), ev);
		},
	},
	hide
		? h('button', {
			type: 'button',
			className: styles.mediaHiddenBtn,
			onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => { void reveal(ev); },
		},
		h('div', { className: styles.mediaHiddenLabel },
			audio.isSensitive
				? h('b', { style: { display: 'block' } },
					h('i', { className: 'ti ti-eye-exclamation' }),
					' ',
					`${pakkiI18n.ts.sensitive}${dataSaverMedia ? ` (${pakkiI18n.ts.audio}${audio.size ? ` ${formatPakkiBytes(audio.size)}` : ''})` : ''}`,
				)
				: h('b', { style: { display: 'block' } },
					h('i', { className: 'ti ti-music' }),
					' ',
					dataSaverMedia && audio.size ? formatPakkiBytes(audio.size) : pakkiI18n.ts.audio,
				),
			h('span', { style: { display: 'block' } }, pakkiI18n.ts.clickToShow),
		),
		)
		: h('div', {
			role: 'button',
			tabIndex: 0,
			className: cx('_panel', styles.audioRoot),
			onClick: (ev: ReactMouseEvent<HTMLDivElement>) => onMediaClick?.(ev),
			onKeyDown: (ev: ReactKeyboardEvent<HTMLDivElement>) => {
				if (ev.key === 'Enter' || ev.key === ' ') {
					ev.preventDefault();
					onMediaClick?.(ev);
				}
			},
		},
		h('div', { className: styles.audioRootSkelton }),
		h('svg', {
			viewBox: '0 0 2911.5 735.42',
			xmlns: 'http://www.w3.org/2000/svg',
			className: styles.audioWave,
		}, AUDIO_WAVE_PATHS.map((d, idx) => h('path', { key: idx, d }))),
		h('div', { className: styles.audioText },
			h('i', { className: 'ti ti-music' }),
			' ',
			pakkiI18n.ts.audio,
		),
		h('div', { className: styles.playIconWrapper },
			h('div', { className: styles.playIcon }, h('i', { className: 'ti ti-player-play' })),
		),
		h('button', {
			type: 'button',
			className: cx('_button', styles.overlayMenu, styles.menuBottom),
			'aria-label': pakkiI18n.ts.options,
			onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
				ev.stopPropagation();
				void pakkiPopupMenu(resolveMenu(), ev.currentTarget);
			},
			onKeyDown: (ev: ReactKeyboardEvent<HTMLButtonElement>) => ev.stopPropagation(),
		}, h('i', { className: 'ti ti-dots', style: { verticalAlign: 'middle' }, 'aria-hidden': true })),
		h('button', {
			type: 'button',
			className: cx('_button', styles.overlayMenu, styles.menuTop),
			'aria-label': pakkiI18n.ts.hide,
			onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
				ev.stopPropagation();
				setHide(true);
			},
			onKeyDown: (ev: ReactKeyboardEvent<HTMLButtonElement>) => ev.stopPropagation(),
		}, h('i', { className: 'ti ti-eye-off', style: { verticalAlign: 'middle' }, 'aria-hidden': true })),
		),
	);
}

export type PakkiMediaBannerProps = {
	media: Misskey.entities.DriveFile;
};

export function PakkiMediaBanner({ media }: PakkiMediaBannerProps) {
	const noteCtx = usePakkiNoteContext();
	const [hide, setHide] = useState(() => shouldHidePakkiFileByDefault(media, noteCtx));

	const reveal = useCallback(async (ev: ReactMouseEvent<HTMLDivElement>) => {
		ev.stopPropagation();
		if (!(await canRevealPakkiFile(media, noteCtx))) return;
		setHide(false);
	}, [media, noteCtx]);

	return h('div', { className: styles.bannerRoot },
		hide
			? h('div', {
				className: styles.bannerSensitive,
				onClick: (ev: ReactMouseEvent<HTMLDivElement>) => { void reveal(ev); },
			},
			h('span', { style: { fontSize: '1.6em' } }, h(PakkiSystemIcon, { type: 'warn', inline: true })),
			h('b', null, pakkiI18n.ts.sensitive),
			h('span', null, pakkiI18n.ts.clickToShow),
			)
			: h('a', {
				className: styles.bannerDownload,
				href: media.url,
				title: media.name,
				download: media.name,
				onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => ev.stopPropagation(),
			},
			h('span', { style: { fontSize: '1.6em' } }, h('i', { className: 'ti ti-download' })),
			h('b', null, media.name),
			),
	);
}
