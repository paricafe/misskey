/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import s from './admin.module.scss';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { confirmDialog, openDrivePicker, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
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
				showToast(
					pk('请先从网盘选择一张图片。', 'Select a Drive image first.', '先にドライブから画像を選択してください。'),
					'error',
				);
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
		showToast(pk('表情符号已保存。', 'Emoji saved.', '絵文字を保存しました。'), 'success');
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
		showToast(pk('头像挂件已保存。', 'Decoration saved.', 'デコレーションを保存しました。'), 'success');
		await loadAll();
	}

	return (
		<div className={s.stack}>
			<Tabs<'emojis' | 'decorations'>
				value={subTab}
				onChange={setSubTab}
				items={[
					{ key: 'emojis', label: `${i18n.ts.customEmojis} (${emojis.length})`, icon: 'mood-smile' },
					{ key: 'decorations', label: `${i18n.ts.avatarDecorations} (${decos.length})`, icon: 'sparkles' },
				]}
			/>

			{subTab === 'emojis' ? (
				<div className={s.stack}>
					<div className={s.row}>
						<div className={s.grow}>
							<Input
								value={query}
								onChange={setQuery}
								onEnter={() => { void loadAll(); }}
								placeholder={pk('搜索表情符号...', 'Search emoji...', '絵文字を検索...')}
								icon="search"
							/>
						</div>
						<Button variant="tonal" pill icon="search" onClick={() => { void loadAll(); }}>{i18n.ts.filter}</Button>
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
							{i18n.ts.addEmoji}
						</Button>
					</div>

					{loading ? <Spinner /> : (
						<div className={s.tableWrap}>
							<table className={s.table}>
								<thead>
									<tr>
										<th>{i18n.ts.preview}</th>
										<th>{pk('简码', 'Shortcode', 'ショートコード')}</th>
										<th>{i18n.ts.category}</th>
										<th>{pk('操作', 'Actions', '操作')}</th>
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
														{i18n.ts.edit}
													</Button>
													<Button
														size="sm"
														variant="danger"
														pill
														onClick={() => {
															void confirmDialog(i18n.tsx.deleteAreYouSure({ x: `:${em.name}:` })).then((ok) => {
																if (!ok) return;
																return pakkiApi('admin/emoji/delete', { id: em.id }).then(() => loadAll());
															});
														}}
													>
														{i18n.ts.delete}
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
							{pk('添加挂件', 'Add Decoration', 'デコレーションを追加')}
						</Button>
					</div>
					<div className={s.grid2}>
						{decos.map((d) => (
							<div key={d.id} className={s.card}>
								<div className={s.row}>
									<img className={s.thumb} src={d.url} alt={d.name} />
									<div>
										<strong>{d.name}</strong>
										<div className={s.muted}>{d.category || pk('常规', 'General', '一般')}</div>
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
										{i18n.ts.edit}
									</Button>
									<Button
										size="sm"
										variant="danger"
										pill
										onClick={() => {
											void confirmDialog(i18n.tsx.deleteAreYouSure({ x: d.name })).then((ok) => {
												if (!ok) return;
												return pakkiApi('admin/avatar-decorations/delete', { id: d.id }).then(() => loadAll());
											});
										}}
									>
										{i18n.ts.delete}
									</Button>
								</div>
							</div>
						))}
					</div>
				</div>
			)}

			<Modal
				open={emojiModal}
				onClose={() => setEmojiModal(false)}
				title={editEmoji ? `${i18n.ts.edit} :${editEmoji.name}:` : i18n.ts.addEmoji}
				icon="mood-smile"
			>
				<div className={s.stack}>
					<Input label={i18n.ts.name} value={emName} onChange={setEmName} />
					<Input label={i18n.ts.category} value={emCat} onChange={setEmCat} />
					<Input label={pk('别名（逗号分隔）', 'Aliases (comma separated)', 'エイリアス（カンマ区切り）')} value={emAliases} onChange={setEmAliases} />
					<Switch checked={emSensitive} onChange={setEmSensitive} label={i18n.ts.sensitive} />
					<div className={s.row}>
						<Button variant="default" pill icon="photo" onClick={() => { void openDrivePicker(false).then((f) => { if (f[0]) setEmFileId(f[0].id); }); }}>
							{emFileId ? pk('已选择图片', 'Image Picked', '画像を選択済み') : pk('从网盘选择文件', 'Pick Drive File', 'ドライブから選択')}
						</Button>
						<Button variant="primary" pill icon="check" onClick={() => { void saveEmoji(); }}>{i18n.ts.save}</Button>
					</div>
				</div>
			</Modal>

			<Modal
				open={decoModal}
				onClose={() => setDecoModal(false)}
				title={editDeco ? pk('编辑挂件', 'Edit Decoration', 'デコレーションを編集') : pk('新建挂件', 'Create Decoration', 'デコレーションを作成')}
				icon="sparkles"
			>
				<div className={s.stack}>
					<Input label={i18n.ts.name} value={dcName} onChange={setDcName} />
					<Input label={i18n.ts.imageUrl} value={dcUrl} onChange={setDcUrl} />
					<Input label={i18n.ts.category} value={dcCat} onChange={setDcCat} />
					<Textarea label={i18n.ts.description} value={dcDesc} onChange={setDcDesc} />
					<Button variant="primary" pill icon="check" onClick={() => { void saveDecoration(); }}>{i18n.ts.save}</Button>
				</div>
			</Modal>
		</div>
	);
}
