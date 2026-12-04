/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useState } from 'react';
import { i18n } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { Button, CodeEditor, SectionCard, Switch } from '@/ui/index.js';
import { InfoBanner, downloadTextFile } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';

const CUSTOM_CSS_KEY = 'pakkiCustomCss';
const CUSTOM_CSS_STYLE_ID = 'pakki-custom-css';

function readSavedCustomCss(): string {
	if (typeof window === 'undefined') return '';
	try {
		return window.localStorage.getItem(CUSTOM_CSS_KEY) ?? '';
	} catch {
		return '';
	}
}

function syncCustomCssElement(css: string): void {
	if (typeof window === 'undefined') return;
	const existing = window.document.getElementById(CUSTOM_CSS_STYLE_ID);
	if (!css.trim()) {
		existing?.remove();
		return;
	}
	if (existing) {
		existing.textContent = css;
		return;
	}
	const styleEl = window.document.createElement('style');
	styleEl.id = CUSTOM_CSS_STYLE_ID;
	styleEl.textContent = css;
	window.document.head.appendChild(styleEl);
}

export function initPakkiCustomCss(): void {
	syncCustomCssElement(readSavedCustomCss());
}

export const CustomCssSection = memo(() => {
	const [css, setCss] = useState(readSavedCustomCss);

	const applyCustomCss = () => {
		try {
			window.localStorage.setItem(CUSTOM_CSS_KEY, css);
			syncCustomCssElement(css);
			showToast(i18n.ts.saved, 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('保存自定义 CSS 失败', 'Failed to save Custom CSS', 'カスタムCSSの保存に失敗しました'), 'error');
		}
	};

	const resetCustomCss = async () => {
		const ok = await confirmDialog(
			pk('确定清除所有自定义 CSS 规则吗？', 'Clear all custom CSS rules?', 'すべてのカスタムCSSルールを消去しますか？'),
			i18n.ts.reset,
		);
		if (!ok) return;
		setCss('');
		try {
			window.localStorage.removeItem(CUSTOM_CSS_KEY);
		} catch {
		}
		syncCustomCssElement('');
		showToast(pk('已清除自定义 CSS', 'Custom CSS cleared', 'カスタムCSSを消去しました'), 'info');
	};

	return (
		<div className={styles.stack}>
			<InfoBanner tone="warn" icon="code">
				{i18n.ts.customCssWarn}
			</InfoBanner>

			<SectionCard
				title={i18n.ts.customCss}
				icon="code"
				actions={(
					<Button
						size="sm"
						icon="download"
						disabled={!css.trim()}
						onClick={() => downloadTextFile('pakki-custom.css', css, 'text/css')}
					>
						{i18n.ts.export}
					</Button>
				)}
			>
				<div className={styles.stack}>
					<CodeEditor
						language="css"
						value={css}
						onChange={setCss}
						minHeight={260}
						placeholder=":root { --pakki-radius-lg: 14px; }"
					/>
					<div className={styles.row}>
						<Button variant="primary" icon="check" onClick={applyCustomCss}>
							{i18n.ts.apply}
						</Button>
						<Button variant="danger" icon="trash" onClick={() => void resetCustomCss()}>
							{i18n.ts.reset}
						</Button>
					</div>
				</div>
			</SectionCard>
		</div>
	);
});

export const DataSaverSection = memo(() => {
	const dataSaver = usePref('dataSaver');
	const disableAnimatedImages = usePref('disableShowingAnimatedImages');

	const updateField = (key: keyof typeof dataSaver, value: boolean) => {
		commitPref('dataSaver', {
			...dataSaver,
			[key]: value,
		});
	};

	const setAll = (enabled: boolean) => {
		commitPref('dataSaver', {
			media: enabled,
			avatar: enabled,
			urlPreviewThumbnail: enabled,
			disableUrlPreview: enabled,
			code: enabled,
		});
		showToast(
			enabled
				? pk('已为所有媒体启用省流量模式', 'Data Saver enabled for all media', 'すべてのメディアでデータセーバーを有効にしました')
				: pk('已关闭省流量模式', 'Data Saver disabled', 'データセーバーを無効にしました'),
			'info',
		);
	};

	return (
		<div className={styles.stack}>
			<SectionCard
				title={i18n.ts.dataSaver}
				icon="antenna-bars-3"
				actions={(
					<div className={styles.row}>
						<Button size="sm" variant="tonal" onClick={() => setAll(true)}>
							{i18n.ts.enableAll}
						</Button>
						<Button size="sm" onClick={() => setAll(false)}>
							{i18n.ts.disableAll}
						</Button>
					</div>
				)}
			>
				<div className={styles.stackSm}>
					<Switch
						label={i18n.ts._dataSaver._media.title}
						checked={Boolean(dataSaver.media)}
						onChange={(next) => updateField('media', next)}
					/>
					<Switch
						label={i18n.ts._dataSaver._avatar.title}
						checked={Boolean(dataSaver.avatar)}
						onChange={(next) => updateField('avatar', next)}
					/>
					<Switch
						label={i18n.ts._dataSaver._urlPreviewThumbnail.title}
						checked={Boolean(dataSaver.urlPreviewThumbnail)}
						onChange={(next) => updateField('urlPreviewThumbnail', next)}
					/>
					<Switch
						label={i18n.ts._dataSaver._disableUrlPreview.title}
						checked={Boolean(dataSaver.disableUrlPreview)}
						onChange={(next) => updateField('disableUrlPreview', next)}
					/>
					<Switch
						label={i18n.ts._dataSaver._code.title}
						checked={Boolean(dataSaver.code)}
						onChange={(next) => updateField('code', next)}
					/>
					<Switch
						label={i18n.ts.disableShowingAnimatedImages}
						checked={disableAnimatedImages}
						onChange={(next) => commitPref('disableShowingAnimatedImages', next)}
					/>
				</div>
			</SectionCard>
		</div>
	);
});
