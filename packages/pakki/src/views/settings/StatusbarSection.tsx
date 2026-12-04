/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useState } from 'react';
import { i18n, tr } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import type { PakkiStatusBarItem } from '@/core/pref-defaults.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { getInstance, getNotesCount } from '@/core/session.js';
import { Button, Input, SectionCard, Select, Switch } from '@/ui/index.js';
import { InfoBanner, StatusBadge } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';

function getStatusbarTypeLabel(type: PakkiStatusBarItem['type']): string {
	switch (type) {
		case 'ticker': return pk('站点信息条', 'Instance Ticker', 'インスタンスティッカー');
		case 'rss': return pk('RSS 订阅条', 'RSS Feed Ticker', 'RSS フィードティッカー');
		case 'noteCount': return pk('实时帖文计数', 'Live Note Count', 'リアルタイムノート数');
	}
}

export const StatusbarSection = memo(() => {
	const items = usePref('pakkiStatusBars');
	const instance = getInstance();
	const notesCount = getNotesCount();

	const [newType, setNewType] = useState<PakkiStatusBarItem['type']>('ticker');
	const [newName, setNewName] = useState('');
	const [newUrl, setNewUrl] = useState('');

	const addBar = () => {
		const trimmedName = newName.trim() || getStatusbarTypeLabel(newType);
		if (newType === 'rss' && !newUrl.trim()) {
			showToast(pk('请输入 RSS 订阅地址', 'Enter an RSS feed URL', 'RSS フィードのURLを入力してください'), 'info');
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
		showToast(pk('已添加状态栏', 'Status bar added', 'ステータスバーを追加しました'), 'success');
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
			return pk(`${instance.name ?? 'Misskey'} · 在线`, `${instance.name ?? 'Misskey'} · Online`, `${instance.name ?? 'Misskey'} · オンライン`);
		}
		if (item.type === 'noteCount') {
			return pk(`本次会话帖文数：${notesCount}`, `Session Notes: ${notesCount}`, `セッションノート数: ${notesCount}`);
		}
		return item.url ? `RSS: ${item.url}` : pk('RSS 订阅源', 'RSS Feed', 'RSS フィード');
	};

	return (
		<div className={styles.stack}>
			<InfoBanner icon="layout-bottombar">
				{pk('配置悬浮或紧凑状态栏，用于显示站点动态、RSS 标题或会话帖文计数。', 'Configure floating or compact status bars for live instance tickers, RSS headlines, or session note counters.', 'インスタンス情報、RSS見出し、セッションノート数を表示するステータスバーを設定します。')}
			</InfoBanner>

			<SectionCard title={pk('添加状态栏', 'Add Status Bar', 'ステータスバーを追加')} icon="plus">
				<div className={styles.stack}>
					<div className={styles.splitGrid}>
						<Select<PakkiStatusBarItem['type']>
							label={tr(i18n.ts.type, 'Widget Type')}
							value={newType}
							onChange={setNewType}
							options={[
								{ value: 'ticker', label: getStatusbarTypeLabel('ticker') },
								{ value: 'rss', label: getStatusbarTypeLabel('rss') },
								{ value: 'noteCount', label: getStatusbarTypeLabel('noteCount') },
							]}
						/>
						<Input
							label={tr(i18n.ts.name, 'Label')}
							value={newName}
							onChange={setNewName}
							placeholder={pk('可选显示标题...', 'Optional display title...', '表示タイトル（任意）...')}
						/>
					</div>
					{newType === 'rss' && (
						<Input
							label={pk('订阅地址', 'Feed URL', 'フィードURL')}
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
					<span className={styles.mutedText}>
						{pk('尚未配置任何状态栏。', 'No status bars configured yet.', 'ステータスバーはまだ設定されていません。')}
					</span>
				) : (
					<div className={styles.stack}>
						{items.map((item, idx) => (
							<div key={item.id} className={styles.listCard}>
								<div className={styles.rowBetween}>
									<div className={styles.row}>
										<strong>{item.name}</strong>
										<StatusBadge tone={item.enabled ? 'success' : 'neutral'}>{getStatusbarTypeLabel(item.type)}</StatusBadge>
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
										label={i18n.ts.size}
										value={item.size ?? 'medium'}
										onChange={(next) => updateBar(item.id, { size: next })}
										options={[
											{ value: 'small', label: i18n.ts.small },
											{ value: 'medium', label: i18n.ts.medium },
											{ value: 'large', label: i18n.ts.large },
										]}
									/>
									{item.type === 'rss' && (
										<Input
											label={pk('RSS 地址', 'RSS URL', 'RSS URL')}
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
