/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { pakkiI18n } from '../core/runtime.js';
import { cx, h } from '../shell/h.js';
import { formatPakkiHms } from './overlay-position.js';
import styles from './pakki-lightbox.module.scss';
import type { PakkiMenuItemInput } from './PakkiMenu.js';
import type { ChangeEvent } from 'react';

export function PakkiMediaRange({
	value,
	buffer,
	ariaLabel,
	onChange,
	onDragEnded,
}: {
	value: number;
	buffer?: number;
	ariaLabel?: string;
	onChange: (next: number) => void;
	onDragEnded?: (next: number) => void;
}) {
	const safeValue = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
	return h('div', { className: styles.seekbarRoot },
		buffer !== undefined && h('progress', {
			className: styles.seekbarBuffer,
			value: Number.isNaN(buffer) ? 0 : Math.min(1, Math.max(0, buffer)),
			max: 1,
		}, pakkiI18n.tsx._pakki.mediaBuffered({ percent: Math.round((Number.isNaN(buffer) ? 0 : buffer) * 100) })),
		h('input', {
			type: 'range',
			min: 0,
			max: 1,
			step: 'any',
			value: safeValue,
			'aria-label': ariaLabel,
			className: styles.seekbarRange,
			style: { '--value': `${safeValue * 100}%` },
			onChange: (ev: ChangeEvent<HTMLInputElement>) => {
				const parsed = Number.parseFloat(ev.target.value);
				const next = Number.isFinite(parsed) ? parsed : 0;
				onChange(next);
				onDragEnded?.(next);
			},
		}),
	);
}

export function PakkiMediaControls({
	mediaEl,
	isVideo,
	volume,
	onVolumeChange,
	onOpenMenu,
}: {
	mediaEl: HTMLMediaElement | null;
	isVideo: boolean;
	volume: number;
	onVolumeChange: (next: number) => void;
	onOpenMenu: (items: PakkiMenuItemInput[], anchorEl: HTMLElement | null) => void;
}) {
	const [isPlaying, setIsPlaying] = useState(false);
	const [isReady, setIsReady] = useState(false);
	const [elapsedMs, setElapsedMs] = useState(0);
	const [durationMs, setDurationMs] = useState(0);
	const [bufferedRatio, setBufferedRatio] = useState(0);
	const [speed, setSpeed] = useState(1);
	const [loop, setLoop] = useState(false);
	const volumeBeforeMuteRef = useRef(0.25);

	useEffect(() => {
		if (!mediaEl) {
			setIsReady(false);
			setIsPlaying(false);
			return undefined;
		}
		mediaEl.volume = volume;
		mediaEl.muted = volume === 0;
		mediaEl.playbackRate = speed;
		mediaEl.loop = loop;

		const syncProgress = () => {
			const dur = Number.isFinite(mediaEl.duration) ? mediaEl.duration * 1000 : 0;
			const cur = Number.isFinite(mediaEl.currentTime) ? mediaEl.currentTime * 1000 : 0;
			setDurationMs(dur);
			setElapsedMs(cur);
			if (mediaEl.buffered.length > 0 && mediaEl.duration > 0) {
				const end = mediaEl.buffered.end(mediaEl.buffered.length - 1);
				setBufferedRatio(end / mediaEl.duration);
			}
		};

		const onCanPlay = () => {
			setIsReady(true);
			syncProgress();
		};
		const onPlay = () => setIsPlaying(true);
		const onPause = () => setIsPlaying(false);
		const onEnded = () => {
			if (!mediaEl.loop) setIsPlaying(false);
		};

		if (mediaEl.readyState >= 2) {
			setIsReady(true);
		}
		setIsPlaying(!mediaEl.paused);
		syncProgress();

		mediaEl.addEventListener('canplay', onCanPlay);
		mediaEl.addEventListener('loadedmetadata', syncProgress);
		mediaEl.addEventListener('timeupdate', syncProgress);
		mediaEl.addEventListener('progress', syncProgress);
		mediaEl.addEventListener('play', onPlay);
		mediaEl.addEventListener('pause', onPause);
		mediaEl.addEventListener('ended', onEnded);

		return () => {
			mediaEl.removeEventListener('canplay', onCanPlay);
			mediaEl.removeEventListener('loadedmetadata', syncProgress);
			mediaEl.removeEventListener('timeupdate', syncProgress);
			mediaEl.removeEventListener('progress', syncProgress);
			mediaEl.removeEventListener('play', onPlay);
			mediaEl.removeEventListener('pause', onPause);
			mediaEl.removeEventListener('ended', onEnded);
		};
	}, [loop, mediaEl, speed, volume]);

	const togglePlay = useCallback(() => {
		if (!mediaEl || !isReady) return;
		if (mediaEl.paused) {
			void mediaEl.play().catch(() => {});
		} else {
			mediaEl.pause();
		}
	}, [isReady, mediaEl]);

	const toggleMute = useCallback(() => {
		if (volume === 0) {
			onVolumeChange(volumeBeforeMuteRef.current || 0.25);
		} else {
			volumeBeforeMuteRef.current = volume;
			onVolumeChange(0);
		}
	}, [onVolumeChange, volume]);

	const openSettings = useCallback((anchorEl: HTMLElement | null) => {
		const speeds = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
		const menu: PakkiMenuItemInput[] = [
			{
				type: 'switch',
				text: pakkiI18n.ts._mediaControls.loop,
				icon: 'ti ti-repeat',
				checked: loop,
				onChange: (next) => setLoop(next),
			},
			{
				type: 'radio',
				text: pakkiI18n.ts._mediaControls.playbackRate,
				icon: 'ti ti-clock-play',
				value: speed,
				options: speeds.map((s) => ({
					label: `${s.toFixed(s === 1 || s === 2 ? 1 : 2).replace(/\.00$/, '.0')}x`,
					value: s,
				})),
				onChange: (next) => {
					if (typeof next === 'number') setSpeed(next);
				},
			},
		];
		if (
			typeof window !== 'undefined'
			&& window.document.pictureInPictureEnabled
			&& isVideo
			&& mediaEl instanceof HTMLVideoElement
		) {
			menu.push({
				text: pakkiI18n.ts._mediaControls.pip,
				icon: 'ti ti-picture-in-picture',
				action: () => {
					void mediaEl.requestPictureInPicture?.().catch(() => {});
				},
			});
		}
		onOpenMenu(menu, anchorEl);
	}, [isVideo, loop, mediaEl, onOpenMenu, speed]);

	const progressRatio = durationMs > 0 ? elapsedMs / durationMs : 0;

	return h('div', { className: styles.controlsRoot },
		h('div', { className: styles.controlsSeekbarWrap },
			h(PakkiMediaRange, {
				value: progressRatio,
				buffer: bufferedRatio,
				ariaLabel: pakkiI18n.ts._pakki.mediaSeek,
				onChange: (next) => {
					if (!mediaEl || durationMs <= 0) return;
					mediaEl.currentTime = (next * durationMs) / 1000;
					setElapsedMs(next * durationMs);
				},
			}),
		),
		h('div', { className: cx(styles.controlsChild, styles.controlsLeft) },
			h('button', {
				type: 'button',
				className: cx('_button', styles.controlsButton),
				disabled: !isReady,
				'aria-label': isPlaying ? pakkiI18n.ts._pakki.mediaPause : pakkiI18n.ts._pakki.mediaPlay,
				onClick: togglePlay,
			}, h('i', { className: isPlaying ? 'ti ti-player-pause' : 'ti ti-player-play' })),
			h('span', { className: styles.controlsTime }, `${formatPakkiHms(elapsedMs)} / ${formatPakkiHms(durationMs)}`),
		),
		h('div', { className: cx(styles.controlsChild, styles.controlsCenter) }),
		h('div', { className: cx(styles.controlsChild, styles.controlsRight) },
			h('button', {
				type: 'button',
				className: cx('_button', styles.controlsButton),
				'aria-label': volume === 0 ? pakkiI18n.ts._pakki.mediaUnmute : pakkiI18n.ts._pakki.mediaMute,
				onClick: toggleMute,
			}, h('i', { className: volume === 0 ? 'ti ti-volume-3' : 'ti ti-volume' })),
			h('div', { style: { width: '72px' } },
				h(PakkiMediaRange, {
					value: volume,
					ariaLabel: pakkiI18n.ts.volume,
					onChange: (next) => onVolumeChange(next),
				}),
			),
			h('button', {
				type: 'button',
				className: cx('_button', styles.controlsButton),
				'aria-label': pakkiI18n.ts.options,
				onClick: (ev) => openSettings(ev.currentTarget),
			}, h('i', { className: 'ti ti-settings' })),
		),
	);
}
