/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { getPref, getStoreVal } from '@/core/preferences.js';
import { goBack, navigateTo, updateDocumentTitle } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { Button, Icon, Input, Select, Switch, SystemIcon, Textarea } from '@/ui/index.js';
import { getSearchParams } from './auth-helpers.js';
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
		updateDocumentTitle(i18n.ts.shareWithNote);
	}, []);

	async function handlePost(ev: FormEvent): Promise<void> {
		ev.preventDefault();
		if (!account) {
			navigateTo('/signin');
			return;
		}
		if (!text.trim()) {
			setError(pk('帖子内容不能为空。', 'Note text cannot be empty.', 'ノート本文を入力してください。'));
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
			showToast(pk('帖子已发布！', 'Note published!', 'ノートを投稿しました！'), 'success');
		} catch (err) {
			setError(err instanceof Error ? err.message : pk('发帖失败。', 'Failed to post note.', 'ノートの投稿に失敗しました。'));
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
						<h1 className={s.cardTitle}>{pk('需要登录', 'Sign in required', 'ログインが必要です')}</h1>
						<p className={s.cardSubtitle}>{pk('登录后即可将内容分享到您的账户。', 'Sign in to share content to your account.', 'アカウントにコンテンツを共有するにはログインしてください。')}</p>
						<Button variant="primary" pill icon="login" onClick={() => navigateTo('/signin')}>
							{i18n.ts.login}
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
						<h1 className={s.cardTitle}>{i18n.ts.share}</h1>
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
						<h2 className={s.cardTitle}>{pk('帖子已发布', 'Note published', 'ノートを投稿しました')}</h2>
						<div className={s.ctaRow}>
							<Button variant="primary" pill icon="external-link" onClick={() => navigateTo(`/notes/${postedNote.id}`)}>
								{pk('查看帖子', 'View Note', 'ノートを表示')}
							</Button>
							<Button variant="tonal" pill icon="edit" onClick={() => { setPostedNote(null); setText(''); }}>
								{pk('再发一条', 'Post Another', 'もう一つ投稿')}
							</Button>
							<Button variant="default" pill icon="home" onClick={() => navigateTo('/')}>
								{i18n.ts.home}
							</Button>
							<Button variant="ghost" pill icon="x" onClick={() => window.close()}>
								{i18n.ts.close}
							</Button>
						</div>
					</div>
				) : (
					<form className={s.form} onSubmit={(ev) => { void handlePost(ev); }}>
						<Input label={pk('内容警告（可选）', 'Content Warning (optional)', '注釈 / CW（任意）')} value={cw} onChange={setCw} />
						<Textarea label={i18n.ts.note} value={text} onChange={setText} tall />
						<Select<Visibility>
							label={i18n.ts.visibility}
							value={visibility}
							onChange={setVisibility}
							options={[
								{ value: 'public', label: i18n.ts._visibility.public },
								{ value: 'home', label: i18n.ts._visibility.home },
								{ value: 'followers', label: i18n.ts._visibility.followers },
								{ value: 'specified', label: i18n.ts._visibility.specified },
							]}
						/>
						<Switch checked={localOnly} onChange={setLocalOnly} label={i18n.ts.localOnly} />
						{visibleUserIds.length > 0 ? (
							<div className={s.bannerInfo} data-testid="share-visible-users">
								<Icon name="users" size={16} />
								<span>
									{pk(
										`指定收件人 (${visibleUserIds.length})：${visibleUserIds.join(', ')}`,
										`Direct recipients (${visibleUserIds.length}): ${visibleUserIds.join(', ')}`,
										`指定した宛先 (${visibleUserIds.length})：${visibleUserIds.join(', ')}`,
									)}
								</span>
							</div>
						) : null}
						<div className={s.ctaRow}>
							<Button type="submit" variant="primary" pill loading={busy} icon="send">
								{i18n.ts.note}
							</Button>
							<Button variant="ghost" pill onClick={() => navigateTo('/')}>
								{i18n.ts.cancel}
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
		updateDocumentTitle(i18n.ts.lookup);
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
			setError(err instanceof Error ? err.message : pk('未找到对应的对象或用户。', 'Object or user not found.', '対象のオブジェクトまたはユーザーが見つかりませんでした。'));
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
						<h1 className={s.cardTitle}>{i18n.ts.lookup}</h1>
						<p className={s.cardSubtitle}>{pk('在 Pakki 中直接解析联邦宇宙链接或 @user@host 账号。', 'Resolve a fediverse URL or @user@host handle directly in Pakki.', 'Fediverse の URL または @user@host を Pakki で直接照会します。')}</p>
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
						label={pk('URI 或账号标识', 'URI or Handle', 'URI またはハンドル')}
						value={query}
						onChange={setQuery}
						placeholder={pk('https://example.social/notes/123 或 @alice@example.social', 'https://example.social/notes/123 or @alice@example.social', 'https://example.social/notes/123 または @alice@example.social')}
						icon="link"
						disabled={busy}
					/>
					<Button type="submit" variant="primary" pill full loading={busy} icon="search">
						{i18n.ts.lookup}
					</Button>
				</form>
			</div>
		</div>
	);
}

export function InstallExtensionsView(): ReactElement {
	useEffect(() => {
		updateDocumentTitle(i18n.ts._externalResourceInstaller.title);
	}, []);

	return (
		<div className={s.narrowPage}>
			<div className={s.card}>
				<div className={s.statusCenter}>
					<SystemIcon kind="warn" size={44} />
					<h1 className={s.cardTitle}>{i18n.ts._externalResourceInstaller._errors._resourceTypeNotSupported.title}</h1>
					<p className={s.cardSubtitle}>
						{pk(
							'Pakki 模式不支持安装第三方自定义主题或 AiScript 插件。',
							'Custom themes and AiScript plugins are not supported in Pakki UI.',
							'Pakki UI ではカスタムテーマや AiScript プラグインのインストールには対応していません。',
						)}
					</p>
					<div className={s.ctaRow}>
						<Button variant="primary" pill icon="home" onClick={() => navigateTo('/')}>
							{i18n.ts.home}
						</Button>
						<Button variant="ghost" pill icon="arrow-left" onClick={() => goBack()}>
							{i18n.ts.goBack}
						</Button>
					</div>
				</div>
			</div>
		</div>
	);
}
