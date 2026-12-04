/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useState } from 'react';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import type { PakkiPluginConfigField, PakkiPluginEntry } from '@/core/pref-defaults.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { Button, CodeEditor, Input, SectionCard, Switch } from '@/ui/index.js';
import { InfoBanner, StatusBadge, normalizeApiError } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';

export async function parseAiScriptPlugin(code: string): Promise<PakkiPluginEntry> {
	const trimmed = code.trim();
	if (!trimmed) throw new Error(pk('请输入插件源代码', 'Plugin source code is required', 'プラグインのソースコードを入力してください'));

	const { Parser, Interpreter, utils } = await import('@syuilo/aiscript');
	const langVersion = utils.getLangVersion(trimmed);
	if (!langVersion) {
		throw new Error(pk('缺少 AiScript 语言版本声明头（例如 /// @ 0.16.0）', 'Missing AiScript language version header (e.g. /// @ 0.16.0)', 'AiScript のバージョン指定ヘッダーがありません（例: /// @ 0.16.0）'));
	}
	const parser = new Parser();
	const ast = parser.parse(trimmed);
	const metaMap = Interpreter.collectMetadata(ast);
	const meta = metaMap?.get(null);
	if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
		throw new Error(pk('未找到插件的 ### { ... } 元数据块', 'Plugin ### { ... } metadata block not found', 'プラグインの ### { ... } メタデータブロックが見つかりません'));
	}
	const record = meta as Record<string, unknown>;
	if (typeof record.name !== 'string' || typeof record.version !== 'string' || typeof record.author !== 'string') {
		throw new Error(pk('元数据必须包含字符串类型的 name、version 和 author 字段', 'Metadata must include string name, version, and author', 'メタデータには文字列型の name、version、author が必要です'));
	}
	const config = record.config && typeof record.config === 'object' && !Array.isArray(record.config)
		? (record.config as Record<string, PakkiPluginConfigField>)
		: undefined;
	const configData: Record<string, unknown> = {};
	if (config) {
		for (const [k, field] of Object.entries(config)) {
			configData[k] = field?.default;
		}
	}
	return {
		installId: `plg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
		name: record.name,
		version: record.version,
		author: record.author,
		description: typeof record.description === 'string' ? record.description : undefined,
		permissions: Array.isArray(record.permissions) ? record.permissions.map(String) : undefined,
		config,
		configData,
		active: true,
		src: trimmed,
	};
}

export const PluginsSection = memo(({ subParam }: { subParam?: string }) => {
	const plugins = usePref('pakkiPlugins');
	const [code, setCode] = useState('');
	const [installing, setInstalling] = useState(false);
	const [parseError, setParseError] = useState<string | null>(null);

	const installPlugin = async () => {
		setInstalling(true);
		try {
			const entry = await parseAiScriptPlugin(code);
			setParseError(null);
			commitPref('pakkiPlugins', [entry, ...plugins]);
			setCode('');
			showToast(pk(`已安装插件“${entry.name}”`, `Installed plugin "${entry.name}"`, `プラグイン「${entry.name}」をインストールしました`), 'success');
		} catch (err) {
			setParseError(normalizeApiError(err));
		} finally {
			setInstalling(false);
		}
	};

	const updatePlugin = (installId: string, fn: (p: PakkiPluginEntry) => PakkiPluginEntry) => {
		commitPref('pakkiPlugins', plugins.map((p) => (p.installId === installId ? fn(p) : p)));
	};

	const removePlugin = async (plugin: PakkiPluginEntry) => {
		const ok = await confirmDialog(
			pk(`确定移除插件“${plugin.name}”吗？`, `Remove plugin "${plugin.name}"?`, `プラグイン「${plugin.name}」を削除しますか？`),
			tr(i18n.ts.uninstall, 'Uninstall Plugin'),
		);
		if (!ok) return;
		commitPref('pakkiPlugins', plugins.filter((p) => p.installId !== plugin.installId));
		showToast(pk('已移除插件', 'Plugin removed', 'プラグインを削除しました'), 'info');
	};

	const installCard = (
		<SectionCard title={tr(i18n.ts._plugin.install, 'Install AiScript Plugin')} icon="download">
			<div className={styles.stack}>
				<InfoBanner tone="warn">
					{tr(i18n.ts._plugin.installWarn, 'Only install plugins from authors you trust.')}
				</InfoBanner>
				<CodeEditor
					language="aiscript"
					value={code}
					onChange={setCode}
					statusText={parseError ?? undefined}
					statusValid={!parseError}
					placeholder={`/// @ 0.16.0\n### {\n  name: "My Plugin"\n  version: "1.0.0"\n  author: "@you"\n}`}
					minHeight={180}
				/>
				<div className={styles.row}>
					<Button
						variant="primary"
						icon="check"
						loading={installing}
						disabled={!code.trim()}
						onClick={() => void installPlugin()}
					>
						{tr(i18n.ts.install, 'Validate & Install')}
					</Button>
				</div>
			</div>
		</SectionCard>
	);

	const listCard = (
		<SectionCard title={`${tr(i18n.ts.plugins, 'Installed Plugins')} (${plugins.length})`} icon="plug">
			{plugins.length === 0 ? (
				<span className={styles.mutedText}>
					{pk('Pakki 中尚未安装任何 AiScript 插件。', 'No AiScript plugins installed in Pakki yet.', 'Pakki にインストールされている AiScript プラグインはまだありません。')}
				</span>
			) : (
				<div className={styles.stack}>
					{plugins.map((plugin) => (
						<div key={plugin.installId} className={styles.listCard}>
							<div className={styles.rowBetween}>
								<div className={styles.row}>
									<strong>{plugin.name}</strong>
									<StatusBadge tone={plugin.active ? 'success' : 'neutral'}>
										v{plugin.version}
									</StatusBadge>
								</div>
								<div className={styles.row}>
									<Switch
										checked={plugin.active}
										onChange={(next) => updatePlugin(plugin.installId, (p) => ({ ...p, active: next }))}
									/>
									<Button size="sm" variant="danger" icon="trash" iconOnly onClick={() => void removePlugin(plugin)} />
								</div>
							</div>
							<span className={styles.mutedText}>
								{pk(`作者：${plugin.author}`, `By ${plugin.author}`, `作者: ${plugin.author}`)}{plugin.description ? ` · ${plugin.description}` : ''}
							</span>
							{plugin.permissions && plugin.permissions.length > 0 && (
								<span className={styles.listRowSub}>
									{i18n.ts.permission}: {plugin.permissions.join(', ')}
								</span>
							)}
							{plugin.config && Object.keys(plugin.config).length > 0 && (
								<div className={styles.stackSm}>
									{Object.entries(plugin.config).map(([cfgKey, field]) => {
										const currentVal = plugin.configData[cfgKey] ?? field.default;
										if (field.type === 'boolean') {
											return (
												<Switch
													key={cfgKey}
													label={field.label ?? cfgKey}
													caption={field.description}
													checked={Boolean(currentVal)}
													onChange={(next) => updatePlugin(plugin.installId, (p) => ({
														...p,
														configData: { ...p.configData, [cfgKey]: next },
													}))}
												/>
											);
										}
										return (
											<Input
												key={cfgKey}
												label={field.label ?? cfgKey}
												caption={field.description}
												type={field.type === 'number' ? 'number' : 'text'}
												value={currentVal == null ? '' : String(currentVal)}
												onChange={(next) => updatePlugin(plugin.installId, (p) => ({
													...p,
													configData: {
														...p.configData,
														[cfgKey]: field.type === 'number' ? Number(next) : next,
													},
												}))}
											/>
										);
									})}
								</div>
							)}
						</div>
					))}
				</div>
			)}
		</SectionCard>
	);

	return (
		<div className={styles.stack}>
			{subParam === 'install' ? (
				<>
					{installCard}
					{listCard}
				</>
			) : (
				<>
					{listCard}
					{installCard}
				</>
			)}
		</div>
	);
});
