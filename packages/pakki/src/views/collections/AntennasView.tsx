/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import { NoteCard } from '../../components/note/NoteCard.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiRouter, usePakkiSession } from '../../core/context.js';
import viewStyles from '../views.module.scss';
import styles from './collections.module.scss';
import type { entities } from 'misskey-js';

type AntennaSrc = 'home' | 'all' | 'users' | 'list' | 'users_blacklist';

function formatKeywords(keywords: string[][]): string {
	return keywords.map((group) => group.join(' ')).join('\n');
}

function parseKeywords(raw: string): string[][] {
	return raw
		.split('\n')
		.map((line) => line.trim().split(/\s+/).filter(Boolean))
		.filter((group) => group.length > 0);
}

export function AntennasView(props: { antennaId?: string }) {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: router } = usePakkiRouter();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();

	const [antennas, setAntennas] = useState<entities.Antenna[]>([]);
	const [active, setActive] = useState<entities.Antenna | null>(null);
	const [notes, setNotes] = useState<entities.Note[]>([]);
	const [editing, setEditing] = useState(false);
	const [creating, setCreating] = useState(false);
	const [loading, setLoading] = useState(true);

	const [name, setName] = useState('');
	const [src, setSrc] = useState<AntennaSrc>('all');
	const [keywordsText, setKeywordsText] = useState('');
	const [localOnly, setLocalOnly] = useState(false);
	const [withReplies, setWithReplies] = useState(false);
	const [withFile, setWithFile] = useState(false);
	const [caseSensitive, setCaseSensitive] = useState(false);

	const populateForm = (ant: entities.Antenna | null) => {
		setName(ant?.name ?? '');
		setSrc(ant?.src ?? 'all');
		setKeywordsText(ant ? formatKeywords(ant.keywords) : '');
		setLocalOnly(Boolean(ant?.localOnly));
		setWithReplies(Boolean(ant?.withReplies));
		setWithFile(Boolean(ant?.withFile));
		setCaseSensitive(Boolean(ant?.caseSensitive));
	};

	const loadList = useCallback(async () => {
		if (!sessionState.account) {
			setLoading(false);
			return;
		}
		setLoading(true);
		try {
			const res = await session.getClient().request('antennas/list', {});
			setAntennas(res);
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Failed to load antennas', 'error');
		} finally {
			setLoading(false);
		}
	}, [overlay, session, sessionState.account]);

	const loadDetail = useCallback(async (antennaId: string) => {
		setLoading(true);
		const client = session.getClient();
		try {
			const [shown, feed] = await Promise.all([
				client.request('antennas/show', { antennaId }),
				client.request('antennas/notes', { antennaId, limit: 30 }).catch(() => [] as entities.Note[]),
			]);
			setActive(shown);
			setNotes(feed);
			populateForm(shown);
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Antenna not found', 'error');
			setActive(null);
		} finally {
			setLoading(false);
		}
	}, [overlay, session]);

	useEffect(() => {
		setEditing(false);
		setCreating(false);
		if (props.antennaId) {
			void loadDetail(props.antennaId);
		} else {
			setActive(null);
			void loadList();
		}
	}, [loadDetail, loadList, props.antennaId]);

	const handleSave = async () => {
		if (!name.trim()) return;
		const parsed = parseKeywords(keywordsText);
		const client = session.getClient();
		try {
			if (active && editing) {
				const updated = await client.request('antennas/update', {
					antennaId: active.id,
					name: name.trim(),
					src,
					keywords: parsed.length > 0 ? parsed : [['misskey']],
					excludeKeywords: active.excludeKeywords,
					users: active.users,
					caseSensitive,
					localOnly,
					withReplies,
					withFile,
				});
				setActive(updated);
				setEditing(false);
				void loadDetail(updated.id);
			} else {
				const created = await client.request('antennas/create', {
					name: name.trim(),
					src,
					keywords: parsed.length > 0 ? parsed : [['misskey']],
					excludeKeywords: [],
					users: [],
					caseSensitive,
					localOnly,
					withReplies,
					withFile,
				});
				setCreating(false);
				setAntennas((prev) => [created, ...prev]);
				router.navigate(`/my/antennas/${encodeURIComponent(created.id)}`, 'push');
			}
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Save failed', 'error');
		}
	};

	const handleDelete = async (antennaId: string) => {
		const ok = await overlay.confirm({ title: t('antennasDeleteBtn'), message: t('antennasDeleteConfirm') });
		if (!ok) return;
		try {
			await session.getClient().request('antennas/delete', { antennaId });
			setAntennas((prev) => prev.filter((a) => a.id !== antennaId));
			if (props.antennaId === antennaId) router.navigate('/my/antennas', 'replace');
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Delete failed', 'error');
		}
	};

	if (!sessionState.account) {
		return (
			<div className={viewStyles.emptyMsg}>
				<button type="button" className={viewStyles.primaryActionBtn} onClick={() => overlay.openSignInDialog()}>
					{t('signIn')}
				</button>
			</div>
		);
	}

	const renderForm = () => (
		<div className={styles.formPanel} data-pakki-antenna-form="true">
			<label className={styles.fieldLabel}>
				<span>{t('antennasNameLabel')}</span>
				<input type="text" className={styles.textInput} value={name} onChange={(ev) => setName(ev.target.value)} />
			</label>
			<label className={styles.fieldLabel}>
				<span>{t('antennasSrcLabel')}</span>
				<select className={styles.selectInput} value={src} onChange={(ev) => setSrc(ev.target.value as AntennaSrc)}>
					<option value="all">All</option>
					<option value="home">Home</option>
					<option value="users">Users</option>
					<option value="list">List</option>
					<option value="users_blacklist">Users blacklist</option>
				</select>
			</label>
			<label className={styles.fieldLabel}>
				<span>{t('antennasKeywordsLabel')}</span>
				<textarea className={styles.textArea} value={keywordsText} onChange={(ev) => setKeywordsText(ev.target.value)} />
			</label>
			<div className={styles.checkRow}>
				<label className={styles.checkLabel}>
					<input type="checkbox" checked={localOnly} onChange={(ev) => setLocalOnly(ev.target.checked)} />
					<span>{t('antennasLocalOnlyLabel')}</span>
				</label>
				<label className={styles.checkLabel}>
					<input type="checkbox" checked={withReplies} onChange={(ev) => setWithReplies(ev.target.checked)} />
					<span>{t('antennasWithRepliesLabel')}</span>
				</label>
				<label className={styles.checkLabel}>
					<input type="checkbox" checked={withFile} onChange={(ev) => setWithFile(ev.target.checked)} />
					<span>{t('antennasWithFileLabel')}</span>
				</label>
				<label className={styles.checkLabel}>
					<input type="checkbox" checked={caseSensitive} onChange={(ev) => setCaseSensitive(ev.target.checked)} />
					<span>{t('antennasCaseSensitiveLabel')}</span>
				</label>
			</div>
			<div className={styles.rowActions}>
				<button type="button" className={viewStyles.primaryActionBtn} onClick={() => void handleSave()}>
					{t('antennasSaveBtn')}
				</button>
			</div>
		</div>
	);

	if (props.antennaId) {
		return (
			<div className={styles.collectionRoot} data-pakki-view="antenna-detail">
				<div className={viewStyles.viewHeaderBar}>
					<strong>{active?.name ?? t('navAntennas')}</strong>
					{active ? (
						<div className={styles.rowActions}>
							<button type="button" className={viewStyles.secondaryActionBtn} onClick={() => setEditing((v) => !v)}>
								{t('antennasEditBtn')}
							</button>
							<button type="button" className={viewStyles.secondaryActionBtn} onClick={() => void handleDelete(active.id)}>
								{t('antennasDeleteBtn')}
							</button>
						</div>
					) : null}
				</div>
				{editing ? <div className={styles.sectionBody}>{renderForm()}</div> : null}
				{loading ? <div className={viewStyles.emptyMsg}>{t('loading')}</div> : null}
				{!loading && notes.length === 0 ? <div className={viewStyles.emptyMsg}>{t('emptyTimeline')}</div> : null}
				{!loading && notes.map((n) => <NoteCard key={n.id} note={n} />)}
			</div>
		);
	}

	return (
		<div className={styles.collectionRoot} data-pakki-view="antennas">
			<div className={viewStyles.viewHeaderBar}>
				<strong>{t('navAntennas')}</strong>
				<button
					type="button"
					className={viewStyles.primaryActionBtn}
					data-pakki-antennas-create="true"
					onClick={() => {
						populateForm(null);
						setCreating((v) => !v);
					}}
				>
					<i className="ti ti-plus" aria-hidden="true" />
					<span>{t('antennasCreateBtn')}</span>
				</button>
			</div>

			{creating ? <div className={styles.sectionBody}>{renderForm()}</div> : null}
			{loading ? <div className={viewStyles.emptyMsg}>{t('loading')}</div> : null}
			{!loading && antennas.length === 0 ? <div className={viewStyles.emptyMsg}>{t('antennasEmpty')}</div> : null}

			{!loading && antennas.length > 0 ? (
				<div className={styles.sectionBody}>
					{antennas.map((ant) => (
						<div
							key={ant.id}
							className={`${styles.itemCard} ${styles.itemCardClickable}`}
							data-pakki-antenna-item={ant.id}
							onClick={() => router.navigate(`/my/antennas/${encodeURIComponent(ant.id)}`, 'push')}
						>
							<div className={styles.itemMain}>
								<span className={styles.itemTitle}>{ant.name}</span>
								<span className={styles.itemMeta}>
									{ant.src} · {formatKeywords(ant.keywords).replaceAll('\n', ' / ')}
								</span>
							</div>
							<i className="ti ti-chevron-right" aria-hidden="true" />
						</div>
					))}
				</div>
			) : null}
		</div>
	);
}
