/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { url as serverUrl } from '@@/js/config.js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, openPostForm, showToast } from '@/core/overlay.js';
import { copyToClipboard, pk } from '@/core/pakki-copy.js';
import { navigateTo } from '@/core/router.js';
import { getAccount } from '@/core/session.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { SwipeableView } from '@/motion/gestures.js';
import { PullToRefresh } from '@/motion/pull-to-refresh.js';
import { TimeText, UserNameText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { Button, CodeEditor, Folder, Icon, Input, Select, Spinner, Tabs, Textarea } from '@/ui/index.js';
import {
	PLAY_PRESET_COUNTER,
	PLAY_PRESET_DEFAULT,
	runAiScriptProgram,
	validateAiScriptSyntax,
	type AiScriptHandle,
	type AsUiRoot,
} from '@/views/features/AiScriptRuntime.js';
import { AiScriptUiRenderer } from '@/views/features/AiScriptUiRenderer.js';
import { openReportAbuseModal } from '@/views/features/ReportAbuseModal.js';
import styles from '@/views/features/features.module.scss';
import { PageWithHeader, type PakkiPageHeaderAction } from '@/views/PageWithHeader.js';

type PlayMode = 'hub' | 'new' | 'detail' | 'edit';
type PlayTab = 'featured' | 'my' | 'liked' | 'search';

const PLAY_TABS = ['featured', 'my', 'liked', 'search'] as const;

export const PlayView = memo(({
	mode: propMode,
	flashId: propFlashId,
}: {
	mode?: PlayMode;
	flashId?: string;
}) => {
	const me = getAccount();
	const [mode, setMode] = useState<PlayMode>(propMode ?? (propFlashId ? 'detail' : 'hub'));
	const [activeId, setActiveId] = useState<string | undefined>(propFlashId);
	const [tab, setTab] = useState<PlayTab>('featured');
	const [items, setItems] = useState<Misskey.entities.Flash[] | null>(null);
	const [searchQuery, setSearchQuery] = useState('');
	const [debouncedQuery, setDebouncedQuery] = useState('');
	const [flash, setFlash] = useState<Misskey.entities.Flash | null>(null);
	const [detailLoading, setDetailLoading] = useState(() => Boolean(propFlashId && (propMode ?? 'detail') !== 'hub'));
	const [detailError, setDetailError] = useState(false);

	const visibleTabs = useMemo<readonly PlayTab[]>(
		() => (me ? PLAY_TABS : (['featured', 'search'] as const)),
		[me],
	);

	useEffect(() => {
		if (!visibleTabs.includes(tab)) {
			setTab('featured');
		}
	}, [tab, visibleTabs]);

	useEffect(() => {
		const timer = window.setTimeout(() => {
			setDebouncedQuery(searchQuery.trim());
		}, 350);
		return () => window.clearTimeout(timer);
	}, [searchQuery]);

	const [started, setStarted] = useState(false);
	const [uiRoot, setUiRoot] = useState<AsUiRoot | null>(null);
	const [uiRev, setUiRev] = useState(0);
	const [runError, setRunError] = useState<string | null>(null);
	const handleRef = useRef<AiScriptHandle | null>(null);

	const [title, setTitle] = useState('New Play');
	const [summary, setSummary] = useState('');
	const [visibility, setVisibility] = useState<'public' | 'private'>('public');
	const [script, setScript] = useState(PLAY_PRESET_DEFAULT);
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		setMode(propMode ?? (propFlashId ? 'detail' : 'hub'));
		setActiveId(propFlashId);
	}, [propFlashId, propMode]);

	const stopRuntime = useCallback(() => {
		handleRef.current?.abort();
		handleRef.current = null;
		setStarted(false);
		setUiRoot(null);
		setRunError(null);
	}, []);

	useEffect(() => stopRuntime, [stopRuntime]);

	const syncEditor = useCallback((f: Misskey.entities.Flash | null) => {
		setTitle(f?.title ?? 'New Play');
		setSummary(f?.summary ?? '');
		setVisibility(f?.visibility ?? 'public');
		setScript(f?.script ?? PLAY_PRESET_DEFAULT);
	}, []);

	const loadHub = useCallback(async (queryOverride?: string, opts?: { silent?: boolean }) => {
		if (tab === 'search') {
			const q = (queryOverride ?? debouncedQuery).trim();
			if (!q) {
				setItems([]);
				return;
			}
			const res = await pakkiApi<Misskey.entities.Flash[]>('flash/search', { query: q, limit: 20 }).catch(() => null);
			if (res !== null || !opts?.silent) {
				setItems(Array.isArray(res) ? res : []);
			}
			return;
		}
		if (tab === 'liked') {
			const res = await pakkiApi<Array<{ id: string; flash: Misskey.entities.Flash }>>('flash/my-likes', { limit: 20 }).catch(() => null);
			if (res !== null || !opts?.silent) {
				setItems(Array.isArray(res) ? res.map((x) => x.flash) : []);
			}
			return;
		}
		const ep = tab === 'my' ? 'flash/my' : 'flash/featured';
		const res = await pakkiApi<Misskey.entities.Flash[]>(ep, { limit: 20 }).catch(() => null);
		if (res !== null || !opts?.silent) {
			setItems(Array.isArray(res) ? res : []);
		}
	}, [debouncedQuery, tab]);

	const loadDetail = useCallback(async (opts?: { silent?: boolean }) => {
		if (!activeId) return;
		if (!opts?.silent) {
			stopRuntime();
			setDetailLoading(true);
			setDetailError(false);
		}
		try {
			const res = await pakkiApi<Misskey.entities.Flash>('flash/show', { flashId: activeId });
			setDetailError(false);
			setFlash(res);
			if (mode === 'edit') syncEditor(res);
		} catch {
			if (!opts?.silent) {
				setFlash(null);
				setDetailError(true);
			}
		} finally {
			setDetailLoading(false);
		}
	}, [activeId, mode, stopRuntime, syncEditor]);

	useEffect(() => {
		if (mode === 'hub') {
			stopRuntime();
			setItems(null);
			void loadHub();
		} else if (mode === 'new') {
			stopRuntime();
			syncEditor(null);
		} else {
			void loadDetail();
		}
	}, [loadDetail, loadHub, mode, stopRuntime, syncEditor]);

	const startRuntime = useCallback((targetFlash: Misskey.entities.Flash) => {
		stopRuntime();
		setStarted(true);
		setRunError(null);
		handleRef.current = runAiScriptProgram({
			flashId: targetFlash.id,
			script: targetFlash.script,
			onTreeChange: (nextRoot) => {
				setUiRoot({ ...nextRoot });
				setUiRev((r) => r + 1);
			},
			onError: (errTitle, detail) => {
				setRunError(`${errTitle}: ${detail}`);
			},
		});
	}, [stopRuntime]);

	const saveFlash = async () => {
		if (!title.trim() || saving) return;
		setSaving(true);
		try {
			if (mode === 'edit' && activeId) {
				await pakkiApi('flash/update', {
					flashId: activeId,
					title: title.trim(),
					summary,
					permissions: [],
					script,
					visibility,
				});
				const updated = await pakkiApi<Misskey.entities.Flash>('flash/show', { flashId: activeId });
				setFlash(updated);
				setMode('detail');
				navigateTo(`/play/${updated.id}`, { mode: 'replace' });
			} else {
				const created = await pakkiApi<Misskey.entities.Flash>('flash/create', {
					title: title.trim(),
					summary,
					permissions: [],
					script,
					visibility,
				});
				setFlash(created);
				setActiveId(created.id);
				setMode('detail');
				navigateTo(`/play/${created.id}`, { mode: 'replace' });
			}
			showToast(i18n.ts.saved);
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setSaving(false);
		}
	};

	const deleteFlash = async () => {
		if (!flash) return;
		const ok = await confirmDialog(i18n.tsx.deleteAreYouSure({ x: flash.title }));
		if (!ok) return;
		await pakkiApi('flash/delete', { flashId: flash.id });
		showToast(i18n.ts.done);
		stopRuntime();
		setFlash(null);
		setActiveId(undefined);
		setMode('hub');
		navigateTo('/play', { mode: 'replace' });
	};

	const toggleLike = async () => {
		if (!flash || !me) return;
		const liked = Boolean(flash.isLiked);
		await pakkiApi(liked ? 'flash/unlike' : 'flash/like', { flashId: flash.id });
		setFlash({
			...flash,
			isLiked: !liked,
			likedCount: Math.max(0, flash.likedCount + (liked ? -1 : 1)),
		});
	};

	const syntaxErr = useMemo(() => validateAiScriptSyntax(script), [script]);
	const actions: PakkiPageHeaderAction[] = mode === 'hub' && me
		? [{ icon: 'plus', text: tr(i18n.ts._play?.new, i18n.ts.create), handler: () => navigateTo('/play/new') }]
		: mode === 'detail' && flash && me?.id === flash.userId
			? [{ icon: 'edit', text: i18n.ts.edit, handler: () => navigateTo(`/play/${flash.id}/edit`) }]
			: [];

	return (
		<PageWithHeader
			title={mode === 'detail' && flash ? flash.title : 'Play'}
			icon="player-play"
			actions={actions}
		>
			<PullToRefresh onRefresh={() => (mode === 'hub' ? loadHub(undefined, { silent: true }) : loadDetail({ silent: true }))}>
				<div className="_spacer" style={{ '--MI_SPACER-w': '820px' } as CSSProperties}>
					{mode === 'new' || mode === 'edit' ? (
						<div className={styles.stack}>
							<Input value={title} onChange={setTitle} label={tr(i18n.ts._play?.title, i18n.ts.title)} />
							<Select
								value={visibility}
								onChange={(v) => setVisibility(v as 'public' | 'private')}
								label={i18n.ts.visibility}
								options={[
									{ value: 'public', label: i18n.ts.public },
									{ value: 'private', label: i18n.ts.private },
								]}
							/>
							<Textarea value={summary} onChange={setSummary} label={tr(i18n.ts._play?.summary, 'Summary')} />
							<div className={styles.row}>
								<Button size="sm" onClick={() => setScript(PLAY_PRESET_DEFAULT)}>{pk('示例模板', 'Hello Preset', 'サンプル')}</Button>
								<Button size="sm" onClick={() => setScript(PLAY_PRESET_COUNTER)}>{pk('计数器模板', 'Counter Preset', 'カウンター')}</Button>
							</div>
							<CodeEditor
								value={script}
								onChange={setScript}
								language="aiscript"
								minHeight={280}
								statusText={syntaxErr ? syntaxErr : pk('语法正常', 'Syntax OK', '構文OK')}
								statusValid={!syntaxErr}
							/>
							<div className={styles.rowBetween}>
								<div>
									{mode === 'edit' && flash && (
										<Button variant="danger" icon="trash" onClick={() => void deleteFlash()}>
											{i18n.ts.delete}
										</Button>
									)}
								</div>
								<div className={styles.row}>
									<Button onClick={() => navigateTo(activeId ? `/play/${activeId}` : '/play')}>{i18n.ts.cancel}</Button>
									<Button variant="primary" icon="check" loading={saving} disabled={!title.trim()} onClick={() => void saveFlash()}>
										{i18n.ts.save}
									</Button>
								</div>
							</div>
						</div>
					) : mode === 'detail' ? (
						detailLoading ? (
							<div className={styles.centerBox}><Spinner size="md" inline /></div>
						) : detailError || !flash ? (
							<div className={styles.centerBox}>
								<Icon name="alert-circle" size={28} />
								<span>{tr(i18n.ts.notFound, 'Not found')}</span>
								<div className={styles.row}>
									<Button size="sm" icon="refresh" onClick={() => void loadDetail()}>{i18n.ts.retry}</Button>
									<Button size="sm" variant="tonal" icon="arrow-left" onClick={() => navigateTo('/play')}>
										{pk('返回 Play', 'Play', 'Play に戻る')}
									</Button>
								</div>
							</div>
						) : (
							<div className={styles.stack}>
								<div className={styles.rowBetween}>
									<Button size="sm" icon="arrow-left" onClick={() => { stopRuntime(); navigateTo('/play'); }}>
										{pk('返回 Play', 'Play', 'Play に戻る')}
									</Button>
									<div className={styles.row}>
										{started && (
											<Button size="sm" icon="refresh" onClick={() => startRuntime(flash)}>
												{i18n.ts.reload}
											</Button>
										)}
										<Button size="sm" variant={flash.isLiked ? 'love' : 'default'} icon="heart" onClick={() => void toggleLike()}>
											{flash.likedCount}
										</Button>
										<Button
											size="sm"
											icon="link"
											onClick={() => {
												copyToClipboard(`${serverUrl}/play/${flash.id}`);
												showToast(i18n.ts.copiedToClipboard);
											}}
										>
											{i18n.ts.copyLink}
										</Button>
										<Button
											size="sm"
											icon="share"
											onClick={() => openPostForm({ initialText: `${flash.title}\n${serverUrl}/play/${flash.id}` })}
										>
											{i18n.ts.share}
										</Button>
										{me && me.id !== flash.userId && (
											<Button
												size="sm"
												variant="ghost"
												icon="alert-triangle"
												aria-label={i18n.ts.reportAbuse}
												onClick={() => openReportAbuseModal({ user: flash.user, initialComment: `Play: ${serverUrl}/play/${flash.id}\n-----\n` })}
											/>
										)}
									</div>
								</div>

								<div className={styles.card}>
									{!started ? (
										<div className={styles.centerBox}>
											<h2 style={{ margin: 0 }}>{flash.title}</h2>
											{flash.summary && <MfmRenderer text={flash.summary} />}
											<Button variant="primary" size="lg" pill icon="player-play" onClick={() => startRuntime(flash)}>
												{pk('运行', 'Play', '実行')}
											</Button>
										</div>
									) : (
										<div className={styles.stack}>
											{runError && (
												<div className={styles.card} style={{ color: 'var(--MI_THEME-error)' }}>
													{runError}
												</div>
											)}
											{uiRoot ? (
												<AiScriptUiRenderer root={uiRoot} revision={uiRev} />
											) : (
												<div className={styles.centerBox}><Spinner size="md" inline /></div>
											)}
										</div>
									)}
								</div>

								<Folder title={tr(i18n.ts._play?.viewSource, 'View source')} icon="code" defaultOpen={false}>
									<CodeEditor value={flash.script} readOnly language="aiscript" minHeight={200} />
								</Folder>

								<div className={styles.rowBetween} style={{ fontSize: '0.84rem', color: 'var(--pakki-fg-muted)' }}>
									<span>By <UserNameText user={flash.user} /></span>
									<TimeText time={flash.updatedAt} mode="detail" />
								</div>
							</div>
						)
					) : (
						<div className={styles.stack}>
							<Tabs
								value={tab}
								onChange={setTab}
								items={[
									{ key: 'featured', label: tr(i18n.ts._play?.featured, i18n.ts.featured), icon: 'sparkles' },
									...(me ? [
										{ key: 'my' as const, label: tr(i18n.ts._play?.my, 'Mine'), icon: 'edit' },
										{ key: 'liked' as const, label: tr(i18n.ts._play?.liked, 'Liked'), icon: 'heart' },
									] : []),
									{ key: 'search', label: i18n.ts.search, icon: 'search' },
								]}
							/>

							{tab === 'search' && (
								<form
									className={styles.row}
									onSubmit={(ev) => {
										ev.preventDefault();
										const next = searchQuery.trim();
										setDebouncedQuery(next);
										void loadHub(next);
									}}
								>
									<div style={{ flex: 1 }}>
										<Input value={searchQuery} onChange={setSearchQuery} placeholder={i18n.ts.search} icon="search" clearable />
									</div>
									<Button type="submit" variant="primary" icon="search">{i18n.ts.search}</Button>
								</form>
							)}

							<SwipeableView tabs={visibleTabs} activeTab={tab} onChangeTab={setTab}>
								{items == null ? (
									<div className={styles.centerBox}><Spinner size="md" inline /></div>
								) : items.length === 0 ? (
									<div className={styles.centerBox}>
										<Icon name="player-play" size={28} />
										<span>{i18n.ts.nothing}</span>
									</div>
								) : (
									<div className={styles.stackSm}>
										{items.map((item) => (
											<div
												key={item.id}
												className={cx(styles.card, styles.cardClickable)}
												onClick={() => navigateTo(`/play/${item.id}`)}
											>
												<div className={styles.rowBetween}>
													<b>{item.title}</b>
													<span className={styles.badgePill}>
														<Icon name="heart" size={13} filled={Boolean(item.isLiked)} />
														{item.likedCount}
													</span>
												</div>
												{item.summary && (
													<div style={{ fontSize: '0.86rem', color: 'var(--pakki-fg-muted)' }}>
														<MfmRenderer text={item.summary} plain />
													</div>
												)}
												<div style={{ fontSize: '0.8rem', color: 'var(--pakki-fg-muted)' }}>
													<UserNameText user={item.user} />
												</div>
											</div>
										))}
									</div>
								)}
							</SwipeableView>
						</div>
					)}
				</div>
			</PullToRefresh>
		</PageWithHeader>
	);
});
