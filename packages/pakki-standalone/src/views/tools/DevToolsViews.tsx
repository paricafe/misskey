/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import JSON5 from 'json5';
import s from './tools.module.scss';
import type { PakkiThemeData } from '@/core/types.js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { updateDocumentTitle } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { pakkiStorage } from '@/core/storage.js';
import { setPreviewTheme } from '@/core/theme.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { Button, CodeEditor, Input, Modal, SectionCard, Select, Spinner, Textarea } from '@/ui/index.js';
import { PageWithHeader } from '@/views/PageWithHeader.js';

export { ApiConsoleView, DebugView, ScratchpadView } from './DevToolsExtraViews.js';

const DEFAULT_THEME: PakkiThemeData = {
	id: 'custom-pakki-theme',
	name: 'Custom Pakki Theme',
	author: 'You',
	base: 'dark',
	props: {
		accent: '#86b300',
		bg: '#14171c',
		fg: '#dadada',
		panel: '#1d2128',
		accentedBg: 'rgba(134, 179, 0, 0.16)',
	},
};

export function ThemeEditorView(): ReactElement {
	const [theme, setTheme] = useState<PakkiThemeData>(DEFAULT_THEME);
	const [jsonText, setJsonText] = useState(() => JSON5.stringify(DEFAULT_THEME, null, 2));
	const [jsonError, setJsonError] = useState<string | null>(null);
	const [previewOn, setPreviewOn] = useState(false);

	useEffect(() => {
		updateDocumentTitle(i18n.ts.themeEditor);
		return () => {
			setPreviewTheme(null);
		};
	}, []);

	useEffect(() => {
		if (previewOn) {
			setPreviewTheme(theme);
		} else {
			setPreviewTheme(null);
		}
	}, [previewOn, theme]);

	function updateProp(key: string, value: string): void {
		const next: PakkiThemeData = {
			...theme,
			props: {
				...(theme.props ?? {}),
				[key]: value,
			},
		};
		setTheme(next);
		setJsonText(JSON5.stringify(next, null, 2));
		setJsonError(null);
	}

	function updateMeta(patch: Partial<PakkiThemeData>): void {
		const next: PakkiThemeData = { ...theme, ...patch };
		setTheme(next);
		setJsonText(JSON5.stringify(next, null, 2));
		setJsonError(null);
	}

	function handleJsonChange(nextText: string): void {
		setJsonText(nextText);
		try {
			const parsed = JSON5.parse(nextText) as PakkiThemeData;
			if (!parsed || typeof parsed !== 'object') {
				throw new Error(i18n.ts._theme.invalid);
			}
			setTheme(parsed);
			setJsonError(null);
		} catch (err) {
			setJsonError(err instanceof Error ? err.message : pk('无效的 JSON5', 'Invalid JSON5', '無効な JSON5'));
		}
	}

	function saveTheme(): void {
		if (jsonError) {
			showToast(jsonError, 'error');
			return;
		}
		const id = theme.id || `custom-${Date.now()}`;
		const payload: PakkiThemeData = { ...theme, id };
		pakkiStorage.setItemAsJson(`themes:${id}`, payload);
		pakkiStorage.setItem('themeId', id);
		pakkiStorage.setItemAsJson('theme', payload);
		const prefs = pakkiStorage.getItemAsJson<Record<string, unknown>>('preferences') ?? {};
		const list = Array.isArray(prefs.themes) ? (prefs.themes as PakkiThemeData[]) : [];
		pakkiStorage.setItemAsJson('preferences', {
			...prefs,
			themes: [...list.filter((t) => t.id !== id), payload],
			...(payload.base === 'light' ? { lightTheme: payload } : { darkTheme: payload }),
		});
		setPreviewTheme(payload);
		showToast(
			pk(
				`已保存并应用「${payload.name || id}」！`,
				`Saved & applied "${payload.name || id}"!`,
				`「${payload.name || id}」を保存して適用しました！`,
			),
			'success',
		);
	}

	function resetTheme(): void {
		setPreviewOn(false);
		setPreviewTheme(null);
		setTheme(DEFAULT_THEME);
		setJsonText(JSON5.stringify(DEFAULT_THEME, null, 2));
		setJsonError(null);
	}

	const props = theme.props ?? {};

	return (
		<PageWithHeader
			title={i18n.ts.themeEditor}
			subtitle={pk('自定义配色、实时预览并导出 JSON5', 'Customize base colors, preview live, export JSON5', '基本色のカスタマイズ、ライブプレビュー、JSON5 エクスポート')}
		>
			<div className={s.page}>
				<div className={s.row}>
					<Button variant={previewOn ? 'primary' : 'tonal'} pill icon="eye" onClick={() => setPreviewOn((v) => !v)}>
						{previewOn ? pk('实时预览已开启', 'Live Preview Active', 'ライブプレビュー有効') : pk('开启实时预览', 'Enable Live Preview', 'ライブプレビューを有効化')}
					</Button>
					<Button variant="primary" pill icon="check" onClick={saveTheme}>
						{pk('保存并应用', 'Save & Apply', '保存して適用')}
					</Button>
					<Button
						variant="default"
						pill
						icon="copy"
						onClick={() => {
							void window.navigator.clipboard?.writeText(jsonText);
							showToast(pk('已复制主题 JSON5。', 'Theme JSON5 copied.', 'テーマの JSON5 をコピーしました。'), 'success');
						}}
					>
						{pk('导出 JSON5', 'Export JSON5', 'JSON5 をエクスポート')}
					</Button>
					<Button variant="ghost" pill icon="refresh" onClick={resetTheme}>
						{i18n.ts.reset}
					</Button>
				</div>

				<div className={s.split}>
					<SectionCard title={pk('配色与元信息', 'Palette & Metadata', 'パレットとメタ情報')} icon="palette">
						<div className={s.stack}>
							<Input label={pk('主题名称', 'Theme Name', 'テーマ名')} value={theme.name ?? ''} onChange={(v) => updateMeta({ name: v })} />
							<Input label={pk('主题 ID', 'Theme ID', 'テーマ ID')} value={theme.id ?? ''} onChange={(v) => updateMeta({ id: v })} />
							<Select<'dark' | 'light'>
								label={i18n.ts._theme.base}
								value={theme.base === 'light' ? 'light' : 'dark'}
								onChange={(base) => updateMeta({ base })}
								options={[
									{ value: 'dark', label: i18n.ts.dark },
									{ value: 'light', label: i18n.ts.light },
								]}
							/>
							<div className={s.colorGrid}>
								{(['accent', 'bg', 'panel', 'fg'] as const).map((key) => {
									const val = String(props[key] ?? '#86b300');
									const hexVal = val.startsWith('#') && val.length >= 7 ? val.slice(0, 7) : '#86b300';
									return (
										<label key={key} className={s.colorField}>
											<input
												className={s.colorPicker}
												type="color"
												value={hexVal}
												onChange={(ev) => updateProp(key, ev.target.value)}
											/>
											<div>
												<div><strong>{i18n.ts._theme.keys[key]} ({key})</strong></div>
												<div className={s.muted}>{val}</div>
											</div>
										</label>
									);
								})}
							</div>
						</div>
					</SectionCard>

					<SectionCard title={pk('JSON5 源码', 'JSON5 Source', 'JSON5 ソース')} icon="code">
						<CodeEditor
							value={jsonText}
							onChange={handleJsonChange}
							language="json5"
							minHeight={280}
							statusText={jsonError ?? pk('JSON5 格式有效', 'Valid JSON5', '有効な JSON5')}
							statusValid={!jsonError}
						/>
					</SectionCard>
				</div>
			</div>
		</PageWithHeader>
	);
}

const MFM_SAMPLES = [
	'$[rainbow Rainbow Text]',
	'$[jelly Jelly Bounce]',
	'$[spin Spin]',
	'$[shake Shake]',
	'$[flip Flip]',
	'$[sparkle Sparkle]',
	'$[x2 Large]',
	'```ts\nconst hello = "world";\n```',
];

export function MfmPreviewView(): ReactElement {
	const { account } = useSession();
	const [source, setSource] = useState(() => pk(
		'$[rainbow **Misskey**] $[jelly *MFM*] 预览\n\n试试添加自定义表情或 MFM 语法标签！',
		'$[rainbow **Misskey**] $[jelly *MFM*] Preview\n\nTry adding custom emojis or MFM tags!',
		'$[rainbow **Misskey**] $[jelly *MFM*] プレビュー\n\nカスタム絵文字や MFM タグを試してみましょう！',
	));

	useEffect(() => {
		updateDocumentTitle(pk('MFM 预览', 'MFM Preview', 'MFM プレビュー'));
	}, []);

	return (
		<PageWithHeader
			title={pk('MFM 预览', 'MFM Preview', 'MFM プレビュー')}
			subtitle={pk('实时渲染 Misskey Flavored Markdown', 'Live Misskey Flavored Markdown renderer', 'Misskey Flavored Markdown リアルタイムプレビュー')}
		>
			<div className={s.page}>
				<div className={s.row}>
					{MFM_SAMPLES.map((sample) => (
						<button
							key={sample}
							type="button"
							className={s.chipBtn}
							onClick={() => setSource((prev) => (prev ? `${prev}\n${sample}` : sample))}
						>
							{sample.split('\n')[0]}
						</button>
					))}
				</div>
				<div className={s.split}>
					<SectionCard title={pk('MFM 源码', 'MFM Source', 'MFM ソース')} icon="edit">
						<Textarea value={source} onChange={setSource} tall />
					</SectionCard>
					<SectionCard title={pk('渲染结果', 'Rendered Output', 'レンダリング結果')} icon="eye">
						<div className={s.card}>
							<MfmRenderer text={source} author={account ?? undefined} />
						</div>
					</SectionCard>
				</div>
			</div>
		</PageWithHeader>
	);
}

type DomainScopes = {
	domain: string;
	scopes: string[][];
};

type KeyTypeEntry = {
	key: string;
	type: string;
};

export function RegistryView(): ReactElement {
	const [scopesList, setScopesList] = useState<DomainScopes[]>([]);
	const [selectedDomain, setSelectedDomain] = useState<string | null>(null);
	const [selectedScope, setSelectedScope] = useState<string[]>([]);
	const [keys, setKeys] = useState<KeyTypeEntry[]>([]);
	const [selectedKey, setSelectedKey] = useState<string | null>(null);
	const [valueJson, setValueJson] = useState('');
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [createOpen, setCreateOpen] = useState(false);
	const [newScope, setNewScope] = useState('pakki');
	const [newKey, setNewKey] = useState('');
	const [newVal, setNewVal] = useState('""');

	async function loadScopes(): Promise<void> {
		setLoading(true);
		try {
			const res = await pakkiApi<DomainScopes[]>('i/registry/scopes-with-domain', {});
			const normalized = Array.isArray(res) ? res : [];
			setScopesList(normalized);
			if (normalized[0]?.scopes[0]) {
				setSelectedDomain(normalized[0].domain ?? null);
				setSelectedScope(normalized[0].scopes[0]);
			}
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('加载注册表失败。', 'Failed to load registry.', 'レジストリの読み込みに失敗しました。'), 'error');
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		updateDocumentTitle(i18n.ts.registry);
		void loadScopes();
	}, []);

	async function loadKeys(scope: string[], domain: string | null): Promise<void> {
		if (scope.length === 0) return;
		const raw = await pakkiApi<Record<string, string> | KeyTypeEntry[]>('i/registry/keys-with-type', { scope, domain }).catch(() => ({}));
		const rows: KeyTypeEntry[] = Array.isArray(raw)
			? raw
			: raw && typeof raw === 'object'
				? Object.entries(raw).map(([key, type]) => ({ key, type: String(type) }))
				: [];
		setKeys(rows);
		setSelectedKey(null);
		setValueJson('');
	}

	useEffect(() => {
		if (selectedScope.length > 0) {
			void loadKeys(selectedScope, selectedDomain);
		}
	}, [selectedScope, selectedDomain]);

	async function openKey(key: string): Promise<void> {
		setSelectedKey(key);
		const detail = await pakkiApi<{ value: unknown }>('i/registry/get-detail', {
			scope: selectedScope,
			domain: selectedDomain,
			key,
		});
		setValueJson(JSON.stringify(detail.value ?? null, null, 2));
	}

	async function saveKey(): Promise<void> {
		if (!selectedKey) return;
		setSaving(true);
		try {
			const value = JSON5.parse(valueJson);
			await pakkiApi('i/registry/set', {
				scope: selectedScope,
				domain: selectedDomain,
				key: selectedKey,
				value,
			});
			showToast(pk('注册表值已保存。', 'Registry value saved.', 'レジストリの値を保存しました。'), 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('JSON5 无效或保存失败。', 'Invalid JSON5 or save failed.', 'JSON5 が無効か、保存に失敗しました。'), 'error');
		} finally {
			setSaving(false);
		}
	}

	async function deleteKey(): Promise<void> {
		if (!selectedKey) return;
		const ok = await confirmDialog(i18n.tsx.deleteAreYouSure({ x: selectedKey }));
		if (!ok) return;
		await pakkiApi('i/registry/remove', {
			scope: selectedScope,
			domain: selectedDomain,
			key: selectedKey,
		});
		showToast(pk('键已移除。', 'Key removed.', 'キーを削除しました。'), 'success');
		await loadKeys(selectedScope, selectedDomain);
	}

	async function createKey(): Promise<void> {
		if (!newKey.trim() || !newScope.trim()) return;
		try {
			const scopeArr = newScope.split('/').map((x) => x.trim()).filter(Boolean);
			await pakkiApi('i/registry/set', {
				scope: scopeArr,
				key: newKey.trim(),
				value: JSON5.parse(newVal),
			});
			setCreateOpen(false);
			setNewKey('');
			await loadScopes();
			showToast(pk('注册表键已创建。', 'Registry key created.', 'レジストリキーを作成しました。'), 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('创建失败。', 'Create failed.', '作成に失敗しました。'), 'error');
		}
	}

	return (
		<PageWithHeader
			title={i18n.ts.registry}
			subtitle={pk('查看与编辑用户作用域的 Misskey 注册表数据', 'Inspect user-scoped Misskey registry data', 'ユーザー単位の Misskey レジストリデータを参照・編集')}
		>
			<div className={s.page}>
				<div className={s.row}>
					<Button variant="primary" pill icon="plus" onClick={() => setCreateOpen(true)}>
						{i18n.ts._registry.createKey}
					</Button>
				</div>

				{loading ? (
					<Spinner />
				) : (
					<div className={s.split}>
						<SectionCard title={pk('作用域与键', 'Scopes & Keys', 'スコープとキー')} icon="folder">
							<div className={s.stack}>
								{scopesList.map((group) => (
									<div key={group.domain ?? 'global'} className={s.stack}>
										<strong>{group.domain || i18n.ts.system}</strong>
										<div className={s.row}>
											{group.scopes.map((sc) => {
												const label = sc.join('/');
												const active = selectedDomain === group.domain && selectedScope.join('/') === label;
												return (
													<Button
														key={label}
														size="sm"
														variant={active ? 'primary' : 'default'}
														pill
														onClick={() => {
															setSelectedDomain(group.domain);
															setSelectedScope(sc);
														}}
													>
														{label}
													</Button>
												);
											})}
										</div>
									</div>
								))}

								<div className={s.stack}>
									<strong>{i18n.ts._registry.keys} ({keys.length})</strong>
									{keys.map((entry) => (
										<Button
											key={entry.key}
											size="sm"
											variant={selectedKey === entry.key ? 'primary' : 'tonal'}
											pill
											onClick={() => { void openKey(entry.key); }}
										>
											{entry.key} ({entry.type})
										</Button>
									))}
								</div>
							</div>
						</SectionCard>

						<SectionCard title={selectedKey ? `${i18n.ts.edit}: ${selectedKey}` : pk('值查看器', 'Value Inspector', '値インスペクター')} icon="code">
							{selectedKey ? (
								<div className={s.stack}>
									<CodeEditor value={valueJson} onChange={setValueJson} language="json5" minHeight={200} />
									<div className={s.row}>
										<Button variant="primary" pill loading={saving} icon="check" onClick={() => { void saveKey(); }}>
											{i18n.ts.save}
										</Button>
										<Button variant="danger" pill icon="trash" onClick={() => { void deleteKey(); }}>
											{pk('删除键', 'Delete Key', 'キーを削除')}
										</Button>
									</div>
								</div>
							) : (
								<div className={s.muted}>{pk('选择一个键以查看或修改其存储的 JSON 值。', 'Select a key to inspect or modify its stored JSON value.', 'キーを選択して保存されている JSON 値を確認または編集します。')}</div>
							)}
						</SectionCard>
					</div>
				)}

				<Modal open={createOpen} onClose={() => setCreateOpen(false)} title={i18n.ts._registry.createKey} icon="plus">
					<div className={s.stack}>
						<Input label={pk('作用域路径（斜杠分隔）', 'Scope path (slash-separated)', 'スコープパス（スラッシュ区切り）')} value={newScope} onChange={setNewScope} />
						<Input label={i18n.ts._registry.key} value={newKey} onChange={setNewKey} />
						<Textarea label={pk('JSON5 值', 'JSON5 Value', 'JSON5 値')} value={newVal} onChange={setNewVal} code />
						<Button variant="primary" pill icon="check" onClick={() => { void createKey(); }}>
							{i18n.ts.create}
						</Button>
					</div>
				</Modal>
			</div>
		</PageWithHeader>
	);
}
