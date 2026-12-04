/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { showToast } from '@/core/overlay.js';
import { commitPref, getPref, getStoreVal, type PakkiPluginEntry } from '@/core/preferences.js';
import { navigateTo, updateDocumentTitle } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { setPreviewTheme } from '@/core/theme.js';
import type { PakkiThemeData } from '@/core/types.js';
import { Button, CodeEditor, Icon, Input, Select, Switch, SystemIcon, Textarea } from '@/ui/index.js';
import { parseAiScriptPlugin } from '@/views/settings/PluginsSection.js';
import { parseThemeJson5 } from '@/views/settings/ThemeSection.js';
import { getSearchParams, isSafeExternalUrl, tKey } from './auth-helpers.js';
import s from './auth.module.scss';

type Visibility = 'public' | 'home' | 'followers' | 'specified';

const ALLOWED_VISIBILITIES = ['public', 'home', 'followers', 'specified'] as const;

function parseVisibilityParam(raw: string | null): Visibility | null {
	if (raw != null && (ALLOWED_VISIBILITIES as readonly string[]).includes(raw)) {
		return raw as Visibility;
	}
	return null;
}

export function ShareView(): ReactElement {
	const { account } = useSession();
	const params = getSearchParams();
	const initialParts = [params.get('title'), params.get('text'), params.get('url')].filter((v): v is string => Boolean(v?.trim()));
	const paramVisibility = parseVisibilityParam(params.get('visibility'));
	const rememberVis = getPref('rememberNoteVisibility');
	const rawVis = rememberVis ? getStoreVal('visibility') : getPref('defaultNoteVisibility');
	const defaultVisibility: Visibility = account?.isSilenced && rawVis === 'public' ? 'home' : rawVis;
	const initialVisibility: Visibility = paramVisibility ?? defaultVisibility;
	const localOnlyParam = params.get('localOnly');
	const initialLocalOnly = localOnlyParam != null
		? localOnlyParam === '1' || localOnlyParam === 'true'
		: Boolean(rememberVis ? getStoreVal('localOnly') : getPref('defaultNoteLocalOnly'));
	const visibleUserIds = params.get('visibleUserIds')?.split(',').map((v) => v.trim()).filter(Boolean) ?? [];
	const [text, setText] = useState(initialParts.join('\n'));
	const [cw, setCw] = useState('');
	const [visibility, setVisibility] = useState<Visibility>(initialVisibility);
	const [localOnly, setLocalOnly] = useState(initialLocalOnly);
	const [busy, setBusy] = useState(false);
	const [postedNote, setPostedNote] = useState<Misskey.entities.Note | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		updateDocumentTitle(tKey('share', 'Share Note'));
	}, []);

	async function handlePost(ev: FormEvent): Promise<void> {
		ev.preventDefault();
		if (!account) {
			navigateTo('/signin');
			return;
		}
		if (!text.trim()) {
			setError('Note text cannot be empty.');
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const payload: Record<string, unknown> = {
				text: text.trim(),
				visibility,
				localOnly,
			};
			if (cw.trim()) payload.cw = cw.trim();
			if (visibility === 'specified' && visibleUserIds.length > 0) {
				payload.visibleUserIds = visibleUserIds;
			}
			const replyId = params.get('replyId');
			const renoteId = params.get('renoteId');
			if (replyId) payload.replyId = replyId;
			if (renoteId) payload.renoteId = renoteId;
			const res = await pakkiApi<{ createdNote: Misskey.entities.Note }>('notes/create', payload);
			setPostedNote(res.createdNote);
			showToast(tKey('posted', 'Note published!'), 'success');
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Failed to post note.');
		} finally {
			setBusy(false);
		}
	}

	if (!account) {
		return (
			<div className={s.narrowPage}>
				<div className={s.card}>
					<div className={s.statusCenter}>
						<SystemIcon kind="warn" size={44} />
						<h1 className={s.cardTitle}>{tKey('loginRequired', 'Sign in required')}</h1>
						<p className={s.cardSubtitle}>Sign in to share content to your account.</p>
						<Button variant="primary" pill icon="login" onClick={() => navigateTo('/signin')}>
							{tKey('login', 'Sign in')}
						</Button>
					</div>
				</div>
			</div>
		);
	}

	return (
		<div className={s.narrowPage}>
			<div className={s.card}>
				<div className={s.cardHeader}>
					<Icon name="share" size={24} />
					<div>
						<h1 className={s.cardTitle}>{tKey('share', 'Share')}</h1>
						<p className={s.cardSubtitle}>@{account.username}</p>
					</div>
				</div>

				{error ? (
					<div className={s.bannerError}>
						<Icon name="alert-circle" size={18} />
						<span>{error}</span>
					</div>
				) : null}

				{postedNote ? (
					<div className={s.statusCenter}>
						<SystemIcon kind="success" size={48} />
						<h2 className={s.cardTitle}>{tKey('notePosted', 'Note published')}</h2>
						<div className={s.ctaRow}>
							<Button variant="primary" pill icon="external-link" onClick={() => navigateTo(`/notes/${postedNote.id}`)}>
								{tKey('viewNote', 'View Note')}
							</Button>
							<Button variant="tonal" pill icon="edit" onClick={() => { setPostedNote(null); setText(''); }}>
								{tKey('postAnother', 'Post Another')}
							</Button>
							<Button variant="default" pill icon="home" onClick={() => navigateTo('/')}>
								{tKey('home', 'Home')}
							</Button>
							<Button variant="ghost" pill icon="x" onClick={() => window.close()}>
								{tKey('close', 'Close')}
							</Button>
						</div>
					</div>
				) : (
					<form className={s.form} onSubmit={(ev) => { void handlePost(ev); }}>
						<Input label={tKey('cw', 'Content Warning (optional)')} value={cw} onChange={setCw} />
						<Textarea label={tKey('note', 'Note Content')} value={text} onChange={setText} tall />
						<Select<Visibility>
							label={tKey('visibility', 'Visibility')}
							value={visibility}
							onChange={setVisibility}
							options={[
								{ value: 'public', label: 'Public' },
								{ value: 'home', label: 'Home' },
								{ value: 'followers', label: 'Followers' },
								{ value: 'specified', label: 'Direct' },
							]}
						/>
						<Switch checked={localOnly} onChange={setLocalOnly} label={tKey('localOnly', 'Local only')} />
						{visibleUserIds.length > 0 ? (
							<div className={s.bannerInfo} data-testid="share-visible-users">
								<Icon name="users" size={16} />
								<span>Direct recipients ({visibleUserIds.length}): {visibleUserIds.join(', ')}</span>
							</div>
						) : null}
						<div className={s.ctaRow}>
							<Button type="submit" variant="primary" pill loading={busy} icon="send">
								{tKey('note', 'Publish Note')}
							</Button>
							<Button variant="ghost" pill onClick={() => navigateTo('/')}>
								{tKey('cancel', 'Cancel')}
							</Button>
						</div>
					</form>
				)}
			</div>
		</div>
	);
}

export function LookupView({ uri: propUri }: { uri?: string }): ReactElement {
	const params = getSearchParams();
	const initialUri = propUri ?? params.get('uri') ?? params.get('acct') ?? '';
	const [query, setQuery] = useState(initialUri);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		updateDocumentTitle(tKey('lookup', 'Lookup ActivityPub / Account'));
	}, []);

	async function runLookup(targetRaw: string): Promise<void> {
		const trimmed = targetRaw.trim();
		if (!trimmed) return;
		setBusy(true);
		setError(null);
		try {
			if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
				const res = await pakkiApi<
					| { type: 'User'; object: Misskey.entities.UserDetailed }
					| { type: 'Note'; object: Misskey.entities.Note }
				>('ap/show', { uri: trimmed });
				if (res.type === 'User') {
					const acct = res.object.host ? `@${res.object.username}@${res.object.host}` : `@${res.object.username}`;
					navigateTo(`/${acct}`, { mode: 'replace' });
					return;
				}
				if (res.type === 'Note') {
					navigateTo(`/notes/${res.object.id}`, { mode: 'replace' });
					return;
				}
			}
			const cleanHandle = trimmed.replace(/^acct:/, '').replace(/^@/, '');
			const [username, host] = cleanHandle.split('@');
			const user = await pakkiApi<Misskey.entities.UserDetailed>('users/show', host ? { username, host } : { username });
			const acct = user.host ? `@${user.username}@${user.host}` : `@${user.username}`;
			navigateTo(`/${acct}`, { mode: 'replace' });
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Object or user not found.');
		} finally {
			setBusy(false);
		}
	}

	useEffect(() => {
		if (initialUri) {
			void runLookup(initialUri);
		}
	}, [initialUri]);

	return (
		<div className={s.narrowPage}>
			<div className={s.card}>
				<div className={s.cardHeader}>
					<Icon name="search" size={24} />
					<div>
						<h1 className={s.cardTitle}>{tKey('lookup', 'ActivityPub Lookup')}</h1>
						<p className={s.cardSubtitle}>Resolve a fediverse URL or @user@host handle directly in Pakki.</p>
					</div>
				</div>
				{error ? (
					<div className={s.bannerError}>
						<Icon name="alert-circle" size={18} />
						<span>{error}</span>
					</div>
				) : null}
				<form
					className={s.form}
					onSubmit={(ev) => {
						ev.preventDefault();
						void runLookup(query);
					}}
				>
					<Input
						label="URI or Handle"
						value={query}
						onChange={setQuery}
						placeholder="https://example.social/notes/123 or @alice@example.social"
						icon="link"
						disabled={busy}
					/>
					<Button type="submit" variant="primary" pill full loading={busy} icon="search">
						{tKey('lookup', 'Resolve & Open')}
					</Button>
				</form>
			</div>
		</div>
	);
}

type ParsedExtension =
	| { kind: 'theme'; id: string; name: string; author: string; theme: PakkiThemeData; raw: string }
	| { kind: 'plugin'; id: string; name: string; version: string; author: string; description: string; permissions: string[]; plugin: PakkiPluginEntry; raw: string };

export function InstallExtensionsView(): ReactElement {
	const params = getSearchParams();
	const sourceParam = params.get('plugin') ?? params.get('theme') ?? '';
	const remoteUrl = params.get('url') ?? '';
	const remoteHash = params.get('hash') ?? undefined;
	const [raw, setRaw] = useState(sourceParam);
	const [parsed, setParsed] = useState<ParsedExtension | null>(null);
	const [loading, setLoading] = useState(Boolean(remoteUrl));
	const [installing, setInstalling] = useState(false);
	const [installed, setInstalled] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		updateDocumentTitle(tKey('installExtension', 'Install Extension'));
	}, []);

	useEffect(() => {
		if (!remoteUrl || !isSafeExternalUrl(remoteUrl)) {
			setLoading(false);
			return;
		}
		let cancelled = false;
		pakkiApi<{ data?: string } | string>('fetch-external-resources', {
			url: remoteUrl,
			hash: remoteHash,
		})
			.then((res) => {
				if (cancelled) return;
				const text = typeof res === 'string' ? res : typeof res.data === 'string' ? res.data : JSON.stringify(res, null, 2);
				setRaw(text);
			})
			.catch((err) => {
				if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to fetch extension.');
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [remoteUrl, remoteHash]);

	useEffect(() => {
		const trimmed = raw.trim();
		if (!trimmed) {
			setParsed(null);
			setError(null);
			return;
		}
		if (trimmed.startsWith('{')) {
			try {
				const theme = parseThemeJson5(trimmed);
				setParsed({
					kind: 'theme',
					id: theme.id,
					name: theme.name,
					author: theme.author,
					theme,
					raw: trimmed,
				});
				setError(null);
			} catch (err) {
				setParsed(null);
				setError(err instanceof Error ? err.message : 'Invalid JSON5 theme.');
			}
			return;
		}
		let cancelled = false;
		void parseAiScriptPlugin(trimmed)
			.then((plugin) => {
				if (cancelled) return;
				setParsed({
					kind: 'plugin',
					id: plugin.installId,
					name: plugin.name,
					version: plugin.version,
					author: plugin.author,
					description: plugin.description ?? '',
					permissions: plugin.permissions ?? [],
					plugin,
					raw: trimmed,
				});
				setError(null);
			})
			.catch((err) => {
				if (cancelled) return;
				setParsed(null);
				setError(err instanceof Error ? err.message : 'Invalid AiScript plugin.');
			});
		return () => {
			cancelled = true;
		};
	}, [raw]);

	async function handleInstall(): Promise<void> {
		const trimmed = raw.trim();
		if (!trimmed) return;
		setInstalling(true);
		setError(null);
		try {
			if (trimmed.startsWith('{')) {
				const theme = parseThemeJson5(trimmed);
				const existing = getPref('pakkiThemes');
				commitPref('pakkiThemes', [...existing.filter((t) => t.id !== theme.id), theme]);
				setPreviewTheme(theme);
				setInstalled(true);
				showToast(`${theme.name} installed!`, 'success');
			} else {
				const plugin = await parseAiScriptPlugin(trimmed);
				const existing = getPref('pakkiPlugins');
				commitPref('pakkiPlugins', [...existing.filter((p) => p.name !== plugin.name), plugin]);
				setInstalled(true);
				showToast(`${plugin.name} installed!`, 'success');
			}
		} catch (err) {
			setInstalled(false);
			setError(err instanceof Error ? err.message : 'Failed to install extension.');
		} finally {
			setInstalling(false);
		}
	}

	return (
		<div className={s.page}>
			<div className={s.card}>
				<div className={s.cardHeader}>
					<Icon name="puzzle" size={24} />
					<div>
						<h1 className={s.cardTitle}>{tKey('installExtension', 'Install Extension')}</h1>
						<p className={s.cardSubtitle}>Preview theme JSON5 or AiScript plugin source before saving locally.</p>
					</div>
				</div>

				{error ? (
					<div className={s.bannerError}>
						<Icon name="alert-circle" size={18} />
						<span>{error}</span>
					</div>
				) : null}

				{parsed ? (
					<div className={s.bannerInfo}>
						<Icon name={parsed.kind === 'theme' ? 'palette' : 'plug'} size={18} />
						<span>
							{parsed.kind === 'theme' ? 'Theme' : `Plugin v${parsed.version}`} · <strong>{parsed.name}</strong> by {parsed.author}
						</span>
					</div>
				) : null}

				{loading ? null : (
					<CodeEditor
						value={raw}
						onChange={(next) => {
							setRaw(next);
							setInstalled(false);
						}}
						language={parsed?.kind === 'theme' ? 'json5' : 'aiscript'}
						minHeight={220}
						placeholder="Paste JSON5 theme or AiScript plugin code..."
					/>
				)}

				<div className={s.ctaRow}>
					<Button
						variant="primary"
						pill
						icon="download"
						loading={installing}
						disabled={!parsed || loading || installing}
						onClick={() => { void handleInstall(); }}
					>
						{installed ? 'Installed' : 'Install Extension'}
					</Button>
					{parsed?.kind === 'theme' ? (
						<Button variant="tonal" pill icon="eye" onClick={() => setPreviewTheme(parsed.theme)}>
							Preview Theme
						</Button>
					) : null}
					<Button variant="ghost" pill onClick={() => { setPreviewTheme(null); navigateTo('/'); }}>
						{tKey('close', 'Done')}
					</Button>
				</div>
			</div>
		</div>
	);
}
