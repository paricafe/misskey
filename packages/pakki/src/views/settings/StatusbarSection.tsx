/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useState } from 'react';
import { i18n, tr } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import type { PakkiStatusBarItem } from '@/core/pref-defaults.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { getInstance, getNotesCount } from '@/core/session.js';
import { Button, Input, SectionCard, Select, Switch } from '@/ui/index.js';
import { InfoBanner, StatusBadge } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';

export const StatusbarSection = memo(() => {
	const items = usePref('pakkiStatusBars');
	const instance = getInstance();
	const notesCount = getNotesCount();

	const [newType, setNewType] = useState<PakkiStatusBarItem['type']>('ticker');
	const [newName, setNewName] = useState('');
	const [newUrl, setNewUrl] = useState('');

	const addBar = () => {
		const trimmedName = newName.trim() || (
			newType === 'ticker' ? 'Instance Ticker' : newType === 'rss' ? 'RSS Ticker' : 'Note Counter'
		);
		if (newType === 'rss' && !newUrl.trim()) {
			showToast('Enter an RSS feed URL', 'info');
			return;
		}
		const item: PakkiStatusBarItem = {
			id: `sb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
			type: newType,
			name: trimmedName,
			enabled: true,
			url: newType === 'rss' ? newUrl.trim() : undefined,
			refreshIntervalSec: newType === 'rss' ? 300 : 60,
			size: 'medium',
		};
		commitPref('pakkiStatusBars', [...items, item]);
		setNewName('');
		setNewUrl('');
		showToast('Status bar added', 'success');
	};

	const updateBar = (id: string, patch: Partial<PakkiStatusBarItem>) => {
		commitPref('pakkiStatusBars', items.map((it) => (it.id === id ? { ...it, ...patch } : it)));
	};

	const moveBar = (idx: number, delta: -1 | 1) => {
		const target = idx + delta;
		if (target < 0 || target >= items.length) return;
		const next = [...items];
		[next[idx], next[target]] = [next[target], next[idx]];
		commitPref('pakkiStatusBars', next);
	};

	const renderPreviewText = (item: PakkiStatusBarItem) => {
		if (item.type === 'ticker') {
			return `${instance.name ?? 'Misskey'} · Online`;
		}
		if (item.type === 'noteCount') {
			return `Session Notes: ${notesCount}`;
		}
		return item.url ? `RSS: ${item.url}` : 'RSS Feed';
	};

	return (
		<div className={styles.stack}>
			<InfoBanner icon="layout-bottombar">
				Configure floating or compact status bars for live instance tickers, RSS headlines, or session note counters.
			</InfoBanner>

			<SectionCard title="Add Status Bar" icon="plus">
				<div className={styles.stack}>
					<div className={styles.splitGrid}>
						<Select<PakkiStatusBarItem['type']>
							label={tr(i18n.ts.type, 'Widget Type')}
							value={newType}
							onChange={setNewType}
							options={[
								{ value: 'ticker', label: 'Instance Ticker' },
								{ value: 'rss', label: 'RSS Feed Ticker' },
								{ value: 'noteCount', label: 'Live Note Count' },
							]}
						/>
						<Input
							label={tr(i18n.ts.name, 'Label')}
							value={newName}
							onChange={setNewName}
							placeholder="Optional display title..."
						/>
					</div>
					{newType === 'rss' && (
						<Input
							label="Feed URL"
							type="url"
							value={newUrl}
							onChange={setNewUrl}
							placeholder="https://example.com/feed.xml"
						/>
					)}
					<div className={styles.row}>
						<Button variant="primary" icon="plus" onClick={addBar}>
							{tr(i18n.ts.add, 'Add Status Bar')}
						</Button>
					</div>
				</div>
			</SectionCard>

			<SectionCard title={`${tr(i18n.ts.statusbar, 'Configured Status Bars')} (${items.length})`} icon="list">
				{items.length === 0 ? (
					<span className={styles.mutedText}>No status bars configured yet.</span>
				) : (
					<div className={styles.stack}>
						{items.map((item, idx) => (
							<div key={item.id} className={styles.listCard}>
								<div className={styles.rowBetween}>
									<div className={styles.row}>
										<strong>{item.name}</strong>
										<StatusBadge tone={item.enabled ? 'success' : 'neutral'}>{item.type}</StatusBadge>
									</div>
									<div className={styles.row}>
										<Button size="sm" icon="arrow-up" iconOnly disabled={idx === 0} onClick={() => moveBar(idx, -1)} />
										<Button size="sm" icon="arrow-down" iconOnly disabled={idx === items.length - 1} onClick={() => moveBar(idx, 1)} />
										<Button
											size="sm"
											variant="danger"
											icon="trash"
											iconOnly
											onClick={() => commitPref('pakkiStatusBars', items.filter((it) => it.id !== item.id))}
										/>
									</div>
								</div>
								<span className={styles.mutedText}>{renderPreviewText(item)}</span>
								<div className={styles.splitGrid}>
									<Select<'small' | 'medium' | 'large'>
										label="Size"
										value={item.size ?? 'medium'}
										onChange={(next) => updateBar(item.id, { size: next })}
										options={[
											{ value: 'small', label: 'Small' },
											{ value: 'medium', label: 'Medium' },
											{ value: 'large', label: 'Large' },
										]}
									/>
									{item.type === 'rss' && (
										<Input
											label="RSS URL"
											value={item.url ?? ''}
											onChange={(next) => updateBar(item.id, { url: next })}
										/>
									)}
								</div>
								<Switch
									label={tr(i18n.ts.enable, 'Enabled')}
									checked={item.enabled}
									onChange={(next) => updateBar(item.id, { enabled: next })}
								/>
							</div>
						))}
					</div>
				)}
			</SectionCard>
		</div>
	);
});
