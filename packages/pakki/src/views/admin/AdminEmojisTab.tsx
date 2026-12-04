/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import s from './admin.module.scss';
import { pakkiApi } from '@/core/api.js';
import { confirmDialog, openDrivePicker, showToast } from '@/core/overlay.js';
import { Button, Input, Modal, Spinner, Switch, Tabs, Textarea } from '@/ui/index.js';

type EmojiRow = {
	id: string;
	name: string;
	url: string;
	category: string | null;
	aliases: string[];
	license: string | null;
	isSensitive: boolean;
	localOnly: boolean;
};

type DecoRow = {
	id: string;
	name: string;
	description: string;
	url: string;
	category: string | null;
};

export function EmojisDecorationsTab(): ReactElement {
	const [subTab, setSubTab] = useState<'emojis' | 'decorations'>('emojis');
	const [emojis, setEmojis] = useState<EmojiRow[]>([]);
	const [decos, setDecos] = useState<DecoRow[]>([]);
	const [query, setQuery] = useState('');
	const [loading, setLoading] = useState(true);

	const [emojiModal, setEmojiModal] = useState(false);
	const [editEmoji, setEditEmoji] = useState<EmojiRow | null>(null);
	const [emName, setEmName] = useState('');
	const [emCat, setEmCat] = useState('');
	const [emAliases, setEmAliases] = useState('');
	const [emFileId, setEmFileId] = useState('');
	const [emSensitive, setEmSensitive] = useState(false);

	const [decoModal, setDecoModal] = useState(false);
	const [editDeco, setEditDeco] = useState<DecoRow | null>(null);
	const [dcName, setDcName] = useState('');
	const [dcDesc, setDcDesc] = useState('');
	const [dcUrl, setDcUrl] = useState('');
	const [dcCat, setDcCat] = useState('');

	async function loadAll(): Promise<void> {
		setLoading(true);
		try {
			const [eRows, dRows] = await Promise.all([
				pakkiApi<EmojiRow[]>('admin/emoji/list', { limit: 100, query: query.trim() || null }).catch(() => []),
				pakkiApi<DecoRow[]>('admin/avatar-decorations/list', { limit: 100 }).catch(() => []),
			]);
			setEmojis(eRows);
			setDecos(dRows);
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		void loadAll();
	}, []);

	async function saveEmoji(): Promise<void> {
		const aliases = emAliases.split(',').map((v) => v.trim()).filter(Boolean);
		if (editEmoji) {
			await pakkiApi('admin/emoji/update', {
				id: editEmoji.id,
				name: emName.trim(),
				category: emCat.trim() || null,
				aliases,
				isSensitive: emSensitive,
				fileId: emFileId || undefined,
			});
		} else {
			if (!emFileId) {
				showToast('Select a Drive image first.', 'error');
				return;
			}
			await pakkiApi('admin/emoji/add', {
				name: emName.trim(),
				fileId: emFileId,
				category: emCat.trim() || null,
				aliases,
				isSensitive: emSensitive,
			});
		}
		setEmojiModal(false);
		showToast('Emoji saved.', 'success');
		await loadAll();
	}

	async function saveDecoration(): Promise<void> {
		const payload = {
			name: dcName.trim(),
			description: dcDesc,
			url: dcUrl.trim(),
			category: dcCat.trim() || null,
			roleIdsThatCanBeUsedThisDecoration: [],
		};
		if (editDeco) {
			await pakkiApi('admin/avatar-decorations/update', { id: editDeco.id, ...payload });
		} else {
			await pakkiApi('admin/avatar-decorations/create', payload);
		}
		setDecoModal(false);
		showToast('Decoration saved.', 'success');
		await loadAll();
	}

	return (
		<div className={s.stack}>
			<Tabs<'emojis' | 'decorations'>
				value={subTab}
				onChange={setSubTab}
				items={[
					{ key: 'emojis', label: `Custom Emojis (${emojis.length})`, icon: 'mood-smile' },
					{ key: 'decorations', label: `Avatar Decorations (${decos.length})`, icon: 'sparkles' },
				]}
			/>

			{subTab === 'emojis' ? (
				<div className={s.stack}>
					<div className={s.row}>
						<div className={s.grow}>
							<Input value={query} onChange={setQuery} onEnter={() => { void loadAll(); }} placeholder="Search emoji..." icon="search" />
						</div>
						<Button variant="tonal" pill icon="search" onClick={() => { void loadAll(); }}>Filter</Button>
						<Button
							variant="primary"
							pill
							icon="plus"
							onClick={() => {
								setEditEmoji(null);
								setEmName('');
								setEmCat('');
								setEmAliases('');
								setEmFileId('');
								setEmSensitive(false);
								setEmojiModal(true);
							}}
						>
							Add Emoji
						</Button>
					</div>

					{loading ? <Spinner /> : (
						<div className={s.tableWrap}>
							<table className={s.table}>
								<thead>
									<tr>
										<th>Preview</th>
										<th>Shortcode</th>
										<th>Category</th>
										<th>Actions</th>
									</tr>
								</thead>
								<tbody>
									{emojis.map((em) => (
										<tr key={em.id}>
											<td><img className={s.thumb} src={em.url} alt={em.name} /></td>
											<td><code>:{em.name}:</code></td>
											<td>{em.category || '—'}</td>
											<td>
												<div className={s.row}>
													<Button
														size="sm"
														variant="tonal"
														pill
														onClick={() => {
															setEditEmoji(em);
															setEmName(em.name);
															setEmCat(em.category ?? '');
															setEmAliases(em.aliases.join(', '));
															setEmFileId('');
															setEmSensitive(em.isSensitive);
															setEmojiModal(true);
														}}
													>
														Edit
													</Button>
													<Button
														size="sm"
														variant="danger"
														pill
														onClick={() => {
															void confirmDialog(`Delete :${em.name}:?`).then((ok) => {
																if (!ok) return;
																return pakkiApi('admin/emoji/delete', { id: em.id }).then(() => loadAll());
															});
														}}
													>
														Delete
													</Button>
												</div>
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
				</div>
			) : (
				<div className={s.stack}>
					<div className={s.row}>
						<Button
							variant="primary"
							pill
							icon="plus"
							onClick={() => {
								setEditDeco(null);
								setDcName('');
								setDcDesc('');
								setDcUrl('');
								setDcCat('');
								setDecoModal(true);
							}}
						>
							Add Decoration
						</Button>
					</div>
					<div className={s.grid2}>
						{decos.map((d) => (
							<div key={d.id} className={s.card}>
								<div className={s.row}>
									<img className={s.thumb} src={d.url} alt={d.name} />
									<div>
										<strong>{d.name}</strong>
										<div className={s.muted}>{d.category || 'General'}</div>
									</div>
								</div>
								<div className={s.row}>
									<Button
										size="sm"
										variant="tonal"
										pill
										onClick={() => {
											setEditDeco(d);
											setDcName(d.name);
											setDcDesc(d.description);
											setDcUrl(d.url);
											setDcCat(d.category ?? '');
											setDecoModal(true);
										}}
									>
										Edit
									</Button>
									<Button
										size="sm"
										variant="danger"
										pill
										onClick={() => {
											void confirmDialog(`Delete "${d.name}"?`).then((ok) => {
												if (!ok) return;
												return pakkiApi('admin/avatar-decorations/delete', { id: d.id }).then(() => loadAll());
											});
										}}
									>
										Delete
									</Button>
								</div>
							</div>
						))}
					</div>
				</div>
			)}

			<Modal open={emojiModal} onClose={() => setEmojiModal(false)} title={editEmoji ? `Edit :${editEmoji.name}:` : 'Add Emoji'} icon="mood-smile">
				<div className={s.stack}>
					<Input label="Name" value={emName} onChange={setEmName} />
					<Input label="Category" value={emCat} onChange={setEmCat} />
					<Input label="Aliases (comma separated)" value={emAliases} onChange={setEmAliases} />
					<Switch checked={emSensitive} onChange={setEmSensitive} label="Sensitive" />
					<div className={s.row}>
						<Button variant="default" pill icon="photo" onClick={() => { void openDrivePicker(false).then((f) => { if (f[0]) setEmFileId(f[0].id); }); }}>
							{emFileId ? 'Image Picked' : 'Pick Drive File'}
						</Button>
						<Button variant="primary" pill icon="check" onClick={() => { void saveEmoji(); }}>Save</Button>
					</div>
				</div>
			</Modal>

			<Modal open={decoModal} onClose={() => setDecoModal(false)} title={editDeco ? 'Edit Decoration' : 'Create Decoration'} icon="sparkles">
				<div className={s.stack}>
					<Input label="Name" value={dcName} onChange={setDcName} />
					<Input label="Image URL" value={dcUrl} onChange={setDcUrl} />
					<Input label="Category" value={dcCat} onChange={setDcCat} />
					<Textarea label="Description" value={dcDesc} onChange={setDcDesc} />
					<Button variant="primary" pill icon="check" onClick={() => { void saveDecoration(); }}>Save</Button>
				</div>
			</Modal>
		</div>
	);
}
