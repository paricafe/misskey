/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useState } from 'react';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { isPakkiLockedPrefKey } from '@/core/pakki-locks.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { Button, CodeEditor, SectionCard, Switch } from '@/ui/index.js';
import { InfoBanner, downloadTextFile, prefLockCaption } from '@/views/settings/helpers.js';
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
			showToast(tr(i18n.ts.saved, 'Custom CSS applied'), 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('保存自定义 CSS 失败', 'Failed to save Custom CSS', 'カスタムCSSの保存に失敗しました'), 'error');
		}
	};

	const resetCustomCss = async () => {
		const ok = await confirmDialog(
			pk('确定清除所有自定义 CSS 规则吗？', 'Clear all custom CSS rules?', 'すべてのカスタムCSSルールを消去しますか？'),
			tr(i18n.ts.reset, 'Reset Custom CSS'),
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
				{pk('自定义 CSS 会直接作用于界面。无效或范围过大的选择器可能会隐藏操作控件。', 'Custom CSS runs directly on the UI. Invalid or aggressive selectors can hide controls.', 'カスタムCSSはUIに直接適用されます。無効または範囲の広いセレクタは操作ボタンを隠してしまう場合があります。')}
			</InfoBanner>

			<SectionCard
				title={tr(i18n.ts.customCss, 'Custom CSS')}
				icon="code"
				actions={(
					<Button
						size="sm"
						icon="download"
						disabled={!css.trim()}
						onClick={() => downloadTextFile('pakki-custom.css', css, 'text/css')}
					>
						{tr(i18n.ts.export, 'Export CSS')}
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
							{tr(i18n.ts.apply, 'Apply & Save')}
						</Button>
						<Button variant="danger" icon="trash" onClick={() => void resetCustomCss()}>
							{tr(i18n.ts.reset, 'Reset')}
						</Button>
					</div>
				</div>
			</SectionCard>
		</div>
	);
});

export const DataSaverSection = memo(() => {
	const dataSaver = usePref('dataSaver');
	const loadRawImages = usePref('loadRawImages');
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
			<InfoBanner icon="antenna-bars-3">
				{pk('通过延迟加载大尺寸图片、动态头像与链接预览，减少移动端流量与 CPU 占用。', 'Reduce mobile bandwidth and CPU usage by deferring heavy images, animated avatars, and link preview fetches.', '重い画像、アニメーションアイコン、リンクプレビューの読み込みを抑制し、通信量とCPU負荷を削減します。')}
			</InfoBanner>

			<SectionCard
				title={tr(i18n.ts.dataSaver, 'Data Saver Controls')}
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
						caption={i18n.ts._dataSaver._media.description}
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
					<Switch
						label={tr(i18n.ts.loadRawImages, 'Always load original uncompressed images')}
						caption={prefLockCaption('loadRawImages')}
						disabled={isPakkiLockedPrefKey('loadRawImages')}
						checked={loadRawImages}
						onChange={(next) => commitPref('loadRawImages', next)}
					/>
				</div>
			</SectionCard>
		</div>
	);
});
