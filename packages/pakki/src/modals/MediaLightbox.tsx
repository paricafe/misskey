/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { closeLightbox, useOverlaySnapshot } from '@/core/overlay.js';
import styles from '@/modals/modals.module.scss';

export const MediaLightbox = memo(() => {
	const { modals } = useOverlaySnapshot();
	const lightbox = modals.lightbox;
	const [index, setIndex] = useState(0);

	useEffect(() => {
		if (lightbox) setIndex(lightbox.index);
	}, [lightbox]);

	useEffect(() => {
		if (!lightbox) return;
		const onKey = (ev: KeyboardEvent) => {
			if (ev.key === 'Escape') closeLightbox();
			if (ev.key === 'ArrowRight') setIndex((i) => (i + 1) % lightbox.files.length);
			if (ev.key === 'ArrowLeft') setIndex((i) => (i - 1 + lightbox.files.length) % lightbox.files.length);
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [lightbox]);

	if (!lightbox || lightbox.files.length === 0) return null;
	const file = lightbox.files[index] ?? lightbox.files[0];

	return createPortal(
		<div className={styles.lightboxRoot} onClick={closeLightbox}>
			{file.type.startsWith('video/') ? (
				<video
					className={styles.lightboxMedia}
					src={file.url}
					controls
					autoPlay
					onClick={(ev) => ev.stopPropagation()}
				/>
			) : (
				<img
					className={styles.lightboxMedia}
					src={file.url}
					alt={file.comment || file.name}
					onClick={(ev) => ev.stopPropagation()}
				/>
			)}
			<button type="button" className={styles.lightboxClose} onClick={closeLightbox}>
				<i className="ti ti-x" />
			</button>
			{lightbox.files.length > 1 && (
				<>
					<button
						type="button"
						className={styles.lightboxNav}
						style={{ left: '16px' }}
						onClick={(ev) => {
							ev.stopPropagation();
							setIndex((i) => (i - 1 + lightbox.files.length) % lightbox.files.length);
						}}
					>
						<i className="ti ti-chevron-left" />
					</button>
					<button
						type="button"
						className={styles.lightboxNav}
						style={{ right: '16px' }}
						onClick={(ev) => {
							ev.stopPropagation();
							setIndex((i) => (i + 1) % lightbox.files.length);
						}}
					>
						<i className="ti ti-chevron-right" />
					</button>
				</>
			)}
		</div>,
		window.document.body,
	);
});
