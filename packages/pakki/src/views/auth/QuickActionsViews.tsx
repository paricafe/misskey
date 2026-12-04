/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { Interpreter, Parser } from '@syuilo/aiscript';
import JSON5 from 'json5';
import { getSearchParams, isSafeExternalUrl, tKey } from './auth-helpers.js';
import s from './auth.module.scss';
import type * as Misskey from 'misskey-js';
import type { PakkiThemeData } from '@/core/types.js';
import { pakkiApi } from '@/core/api.js';
import { showToast } from '@/core/overlay.js';
import { navigateTo, updateDocumentTitle } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { pakkiStorage } from '@/core/storage.js';
import { setPreviewTheme } from '@/core/theme.js';
import { Button, CodeEditor, Icon, Input, Select, Switch, SystemIcon, Textarea } from '@/ui/index.js';

type Visibility = 'public' | 'home' | 'followers' | 'specified';

export function ShareView(): ReactElement {
	const { account } = useSession();
	const params = getSearchParams();
	const initialParts = [params.get('title'), params.get('text'), params.get('url')].filter((v): v is string => Boolean(v?.trim()));
	const [text, setText] = useState(initialParts.join('\n'));
	const [cw, setCw] = useState('');
	const [visibility, setVisibility] = useState<Visibility>(
		(params.get('visibility') as Visibility | null) ?? 'public',
	);
	const [localOnly, setLocalOnly] = useState(params.get('localOnly') === '1' || params.get('localOnly') === 'true');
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
	| { kind: 'plugin'; id: string; name: string; version: string; author: string; description: string; permissions: string[]; raw: string };

function parseExtensionSource(rawText: string): ParsedExtension {
	const trimmed = rawText.trim();
	if (trimmed.startsWith('{')) {
		const parsed = JSON5.parse(trimmed) as PakkiThemeData & { id?: string; name?: string; author?: string };
		const id = typeof parsed.id === 'string' && parsed.id ? parsed.id : `theme-${Date.now()}`;
		const name = typeof parsed.name === 'string' && parsed.name ? parsed.name : 'Custom Theme';
		return {
			kind: 'theme',
			id,
			name,
			author: typeof parsed.author === 'string' ? parsed.author : 'Unknown',
			theme: { ...parsed, id, name },
			raw: trimmed,
		};
	}
	const parser = new Parser();
	const ast = parser.parse(trimmed);
	const metaMap = Interpreter.collectMetadata(ast) as Map<string, unknown> | undefined;
	const metaObj = metaMap?.get('__default') as Record<string, unknown> | undefined;
	const name = typeof metaObj?.name === 'string' ? metaObj.name : 'AiScript Plugin';
	const version = typeof metaObj?.version === 'string' ? metaObj.version : '1.0.0';
	const author = typeof metaObj?.author === 'string' ? metaObj.author : 'Unknown';
	const description = typeof metaObj?.description === 'string' ? metaObj.description : '';
	const permissions = Array.isArray(metaObj?.permissions) ? metaObj.permissions.map(String) : [];
	return {
		kind: 'plugin',
		id: `plugin-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now()}`,
		name,
		version,
		author,
		description,
		permissions,
		raw: trimmed,
	};
}

export function InstallExtensionsView(): ReactElement {
	const params = getSearchParams();
	const sourceParam = params.get('plugin') ?? params.get('theme') ?? '';
	const remoteUrl = params.get('url') ?? '';
	const remoteHash = params.get('hash') ?? undefined;
	const [raw, setRaw] = useState(sourceParam);
	const [parsed, setParsed] = useState<ParsedExtension | null>(null);
	const [loading, setLoading] = useState(Boolean(remoteUrl));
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
				setParsed(parseExtensionSource(text));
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
		if (!raw.trim()) {
			setParsed(null);
			return;
		}
		try {
			setParsed(parseExtensionSource(raw));
			setError(null);
		} catch (err) {
			setParsed(null);
			setError(err instanceof Error ? err.message : 'Invalid JSON5 theme or AiScript plugin.');
		}
	}, [raw]);

	function handleInstall(): void {
		if (!parsed) return;
		if (parsed.kind === 'theme') {
			pakkiStorage.setItemAsJson(`themes:${parsed.id}`, parsed.theme);
			const prefs = pakkiStorage.getItemAsJson<Record<string, unknown>>('preferences') ?? {};
			const existing = Array.isArray(prefs.themes) ? (prefs.themes as PakkiThemeData[]) : [];
			pakkiStorage.setItemAsJson('preferences', {
				...prefs,
				themes: [...existing.filter((t) => t.id !== parsed.id), parsed.theme],
			});
			setPreviewTheme(parsed.theme);
		} else {
			const prefsRaw = window.localStorage.getItem('preferences');
			let prefs: Record<string, unknown> = {};
			try {
				prefs = prefsRaw ? JSON.parse(prefsRaw) as Record<string, unknown> : {};
			} catch {
				prefs = {};
			}
			const plugins = Array.isArray(prefs.plugins) ? prefs.plugins as Array<Record<string, unknown>> : [];
			const nextPlugins = [
				...plugins.filter((p) => p.name !== parsed.name),
				{
					id: parsed.id,
					name: parsed.name,
					version: parsed.version,
					author: parsed.author,
					description: parsed.description,
					permissions: parsed.permissions,
					src: parsed.raw,
					active: true,
					config: {},
				},
			];
			window.localStorage.setItem('preferences', JSON.stringify({ ...prefs, plugins: nextPlugins }));
		}
		setInstalled(true);
		showToast(`${parsed.name} installed!`, 'success');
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
						onChange={setRaw}
						language={parsed?.kind === 'theme' ? 'json5' : 'aiscript'}
						minHeight={220}
						placeholder="Paste JSON5 theme or AiScript plugin code..."
					/>
				)}

				<div className={s.ctaRow}>
					<Button variant="primary" pill icon="download" disabled={!parsed || loading} onClick={handleInstall}>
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
