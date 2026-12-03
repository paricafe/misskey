/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useState } from 'react';
import styles from './mfm.module.scss';
import type { ReactNode } from 'react';

export function MfmBlurSpan(props: { children: ReactNode }) {
	const [revealed, setRevealed] = useState(false);
	return (
		<span
			role="button"
			tabIndex={0}
			aria-pressed={revealed}
			className={`mfm-blur ${revealed ? 'mfm-blur-revealed' : ''}`}
			onClick={(ev) => {
				ev.stopPropagation();
				setRevealed((v) => !v);
			}}
			onKeyDown={(ev) => {
				if (ev.key === 'Enter' || ev.key === ' ') {
					ev.preventDefault();
					ev.stopPropagation();
					setRevealed((v) => !v);
				}
			}}
		>
			{props.children}
		</span>
	);
}

export function MfmClickableSpan(props: { children: ReactNode }) {
	const [active, setActive] = useState(false);
	return (
		<span
			role="button"
			tabIndex={0}
			aria-pressed={active}
			className={`${styles.fnClickable} ${active ? styles.fnClickableActive : ''}`}
			onClick={(ev) => {
				ev.stopPropagation();
				setActive((v) => !v);
			}}
			onKeyDown={(ev) => {
				if (ev.key === 'Enter' || ev.key === ' ') {
					ev.preventDefault();
					ev.stopPropagation();
					setActive((v) => !v);
				}
			}}
		>
			{props.children}
		</span>
	);
}

export function MfmSearchBlock(props: { query: string; label: string; onSearch: (path: string) => void }) {
	const [query, setQuery] = useState(props.query);
	return (
		<div className={styles.searchBox} onClick={(ev) => ev.stopPropagation()}>
			<input
				type="search"
				className={styles.searchInput}
				value={query}
				onChange={(ev) => setQuery(ev.target.value)}
				onKeyDown={(ev) => {
					if (ev.key === 'Enter') {
						ev.preventDefault();
						props.onSearch(`/search?q=${encodeURIComponent(query)}`);
					}
				}}
			/>
			<button
				type="button"
				className={styles.searchBtn}
				onClick={() => props.onSearch(`/search?q=${encodeURIComponent(query)}`)}
			>
				<i className="ti ti-search" aria-hidden="true" /> {props.label}
			</button>
		</div>
	);
}
