/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef, useState } from 'react';
import { usePakkiPreferences, usePakkiSession } from '../../core/context.js';
import styles from './note-widgets.module.scss';

type PreviewSummary = {
	title?: string | null;
	description?: string | null;
	thumbnail?: string | null;
	sitename?: string | null;
};

const previewCache = new Map<string, PreviewSummary | null>();
const MAX_CACHE = 80;

export function UrlPreviewCard(props: { url: string }) {
	const { store: session } = usePakkiSession();
	const { state: prefs } = usePakkiPreferences();
	const hostRef = useRef<HTMLDivElement | null>(null);
	const [summary, setSummary] = useState<PreviewSummary | null>(() => previewCache.get(props.url) ?? null);
	const [settled, setSettled] = useState(() => previewCache.has(props.url));

	useEffect(() => {
		if (previewCache.has(props.url)) {
			setSummary(previewCache.get(props.url) ?? null);
			setSettled(true);
			return;
		}
		const el = hostRef.current;
		if (!el || typeof IntersectionObserver === 'undefined') return;

		let aborted = false;
		const controller = new AbortController();

		const load = () => {
			void session.getClient().fetchUrlPreview(props.url, prefs.lang, controller.signal)
				.then((res) => {
					if (aborted) return;
					const valid = res && (res.title || res.description || res.thumbnail) ? res : null;
					if (previewCache.size >= MAX_CACHE) {
						const oldest = previewCache.keys().next().value;
						if (oldest) previewCache.delete(oldest);
					}
					previewCache.set(props.url, valid);
					setSummary(valid);
					setSettled(true);
				})
				.catch(() => {
					if (!aborted) setSettled(true);
				});
		};

		const io = new IntersectionObserver((entries) => {
			if (entries.some((entry) => entry.isIntersecting)) {
				io.disconnect();
				load();
			}
		}, { rootMargin: '180px' });

		io.observe(el);
		return () => {
			aborted = true;
			controller.abort();
			io.disconnect();
		};
	}, [prefs.lang, props.url, session]);

	if (!settled) {
		return <div ref={hostRef} aria-hidden="true" style={{ height: '1px' }} />;
	}

	if (!summary) return null;

	let hostname = '';
	try {
		hostname = new URL(props.url).hostname;
	} catch {
		hostname = '';
	}

	return (
		<a
			href={props.url}
			target="_blank"
			rel="nofollow noopener noreferrer"
			className={styles.urlPreviewCard}
			onClick={(ev) => ev.stopPropagation()}
		>
			{summary.thumbnail ? (
				<img src={summary.thumbnail} alt="" loading="lazy" className={styles.urlPreviewThumb} />
			) : null}
			<div className={styles.urlPreviewText}>
				<span className={styles.urlPreviewSite}>{summary.sitename || hostname}</span>
				{summary.title ? <span className={styles.urlPreviewTitle}>{summary.title}</span> : null}
				{summary.description ? <span className={styles.urlPreviewDesc}>{summary.description}</span> : null}
			</div>
		</a>
	);
}
