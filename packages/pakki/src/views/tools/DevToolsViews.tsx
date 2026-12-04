/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import JSON5 from 'json5';
import s from './tools.module.scss';
import type { PakkiThemeData } from '@/core/types.js';
import { pakkiApi } from '@/core/api.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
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
		updateDocumentTitle('Theme Editor');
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
				throw new Error('Theme must be an object.');
			}
			setTheme(parsed);
			setJsonError(null);
		} catch (err) {
			setJsonError(err instanceof Error ? err.message : 'Invalid JSON5');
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
		showToast(`Saved & applied "${payload.name || id}"!`, 'success');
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
		<PageWithHeader title="Theme Editor" subtitle="Customize base colors, preview live, export JSON5">
			<div className={s.page}>
				<div className={s.row}>
					<Button variant={previewOn ? 'primary' : 'tonal'} pill icon="eye" onClick={() => setPreviewOn((v) => !v)}>
						{previewOn ? 'Live Preview Active' : 'Enable Live Preview'}
					</Button>
					<Button variant="primary" pill icon="check" onClick={saveTheme}>
						Save & Apply
					</Button>
					<Button
						variant="default"
						pill
						icon="copy"
						onClick={() => {
							void window.navigator.clipboard?.writeText(jsonText);
							showToast('Theme JSON5 copied.', 'success');
						}}
					>
						Export JSON5
					</Button>
					<Button variant="ghost" pill icon="refresh" onClick={resetTheme}>
						Reset
					</Button>
				</div>

				<div className={s.split}>
					<SectionCard title="Palette & Metadata" icon="palette">
						<div className={s.stack}>
							<Input label="Theme Name" value={theme.name ?? ''} onChange={(v) => updateMeta({ name: v })} />
							<Input label="Theme ID" value={theme.id ?? ''} onChange={(v) => updateMeta({ id: v })} />
							<Select<'dark' | 'light'>
								label="Base Mode"
								value={theme.base === 'light' ? 'light' : 'dark'}
								onChange={(base) => updateMeta({ base })}
								options={[
									{ value: 'dark', label: 'Dark' },
									{ value: 'light', label: 'Light' },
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
												<div><strong>{key}</strong></div>
												<div className={s.muted}>{val}</div>
											</div>
										</label>
									);
								})}
							</div>
						</div>
					</SectionCard>

					<SectionCard title="JSON5 Source" icon="code">
						<CodeEditor
							value={jsonText}
							onChange={handleJsonChange}
							language="json5"
							minHeight={280}
							statusText={jsonError ?? 'Valid JSON5'}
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
	const [source, setSource] = useState('$[rainbow **Misskey**] $[jelly *MFM*] Preview\n\nTry adding custom emojis or MFM tags!');

	useEffect(() => {
		updateDocumentTitle('MFM Preview');
	}, []);

	return (
		<PageWithHeader title="MFM Preview" subtitle="Live Misskey Flavored Markdown renderer">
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
					<SectionCard title="MFM Source" icon="edit">
						<Textarea value={source} onChange={setSource} tall />
					</SectionCard>
					<SectionCard title="Rendered Output" icon="eye">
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
			showToast(err instanceof Error ? err.message : 'Failed to load registry.', 'error');
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		updateDocumentTitle('User Registry');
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
			showToast('Registry value saved.', 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Invalid JSON5 or save failed.', 'error');
		} finally {
			setSaving(false);
		}
	}

	async function deleteKey(): Promise<void> {
		if (!selectedKey) return;
		const ok = await confirmDialog(`Delete key "${selectedKey}"?`);
		if (!ok) return;
		await pakkiApi('i/registry/remove', {
			scope: selectedScope,
			domain: selectedDomain,
			key: selectedKey,
		});
		showToast('Key removed.', 'success');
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
			showToast('Registry key created.', 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Create failed.', 'error');
		}
	}

	return (
		<PageWithHeader title="Registry Explorer" subtitle="Inspect user-scoped Misskey registry data">
			<div className={s.page}>
				<div className={s.row}>
					<Button variant="primary" pill icon="plus" onClick={() => setCreateOpen(true)}>
						New Entry
					</Button>
				</div>

				{loading ? (
					<Spinner />
				) : (
					<div className={s.split}>
						<SectionCard title="Scopes & Keys" icon="folder">
							<div className={s.stack}>
								{scopesList.map((group) => (
									<div key={group.domain ?? 'global'} className={s.stack}>
										<strong>{group.domain || 'Local Domain'}</strong>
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
									<strong>Keys ({keys.length})</strong>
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

						<SectionCard title={selectedKey ? `Edit: ${selectedKey}` : 'Value Inspector'} icon="code">
							{selectedKey ? (
								<div className={s.stack}>
									<CodeEditor value={valueJson} onChange={setValueJson} language="json5" minHeight={200} />
									<div className={s.row}>
										<Button variant="primary" pill loading={saving} icon="check" onClick={() => { void saveKey(); }}>
											Save Value
										</Button>
										<Button variant="danger" pill icon="trash" onClick={() => { void deleteKey(); }}>
											Delete Key
										</Button>
									</div>
								</div>
							) : (
								<div className={s.muted}>Select a key to inspect or modify its stored JSON value.</div>
							)}
						</SectionCard>
					</div>
				)}

				<Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Registry Entry" icon="plus">
					<div className={s.stack}>
						<Input label="Scope path (slash-separated)" value={newScope} onChange={setNewScope} />
						<Input label="Key" value={newKey} onChange={setNewKey} />
						<Textarea label="JSON5 Value" value={newVal} onChange={setNewVal} code />
						<Button variant="primary" pill icon="check" onClick={() => { void createKey(); }}>
							Create
						</Button>
					</div>
				</Modal>
			</div>
		</PageWithHeader>
	);
}
