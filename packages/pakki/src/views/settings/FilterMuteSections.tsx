/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { patchAccount, useSession } from '@/core/session.js';
import { Button, Icon, Input, SectionCard, Switch, Textarea } from '@/ui/index.js';
import { InfoBanner, normalizeApiError } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';
import widgetStyles from '@/views/settings/settings-widgets.module.scss';

type MuteWordEntry = string | string[];

function muteWordsToText(entries: MuteWordEntry[] | undefined): string {
	if (!Array.isArray(entries)) return '';
	return entries
		.map((entry) => (Array.isArray(entry) ? entry.join(' ') : entry))
		.join('\n');
}

function textToMuteWords(raw: string): MuteWordEntry[] {
	const lines = raw.split('\n').map((line) => line.trim()).filter(Boolean);
	const out: MuteWordEntry[] = [];
	for (const line of lines) {
		const regexMatch = line.match(/^\/(.+)\/(.*)$/);
		if (regexMatch) {
			new RegExp(regexMatch[1], regexMatch[2]);
			out.push(line);
		} else {
			out.push(line.split(/\s+/).filter(Boolean));
		}
	}
	return out;
}

export const InstanceMuteSection = memo(() => {
	const { account: me } = useSession();
	const [hostInput, setHostInput] = useState('');
	const [bulkText, setBulkText] = useState('');
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		if (!me) return;
		setBulkText((me.mutedInstances ?? []).join('\n'));
	}, [me?.id, me?.mutedInstances]);

	if (!me) return null;

	const instances = me.mutedInstances ?? [];

	const saveInstances = async (next: string[]) => {
		const normalized = Array.from(new Set(next.map((s) => s.trim().toLowerCase()).filter(Boolean)));
		setSaving(true);
		try {
			const updated = await pakkiApi<Misskey.entities.MeDetailed>('i/update', { mutedInstances: normalized });
			patchAccount(updated);
			setBulkText(normalized.join('\n'));
			showToast(tr(i18n.ts.saved, 'Saved'), 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setSaving(false);
		}
	};

	const addHost = () => {
		const cleaned = hostInput.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
		if (!cleaned) return;
		setHostInput('');
		void saveInstances([...instances, cleaned]);
	};

	return (
		<div className={styles.stack}>
			<SectionCard title={tr(i18n.ts.instanceMute, 'Muted Instances')} icon="planet-off">
				<div className={styles.stack}>
					<div className={styles.row}>
						<div style={{ flex: 1, minWidth: 200 }}>
							<Input
								value={hostInput}
								onChange={setHostInput}
								placeholder="example.social"
								onEnter={addHost}
							/>
						</div>
						<Button variant="primary" icon="plus" loading={saving} disabled={!hostInput.trim()} onClick={addHost}>
							{tr(i18n.ts.add, 'Mute Host')}
						</Button>
					</div>

					{instances.length === 0 ? (
						<span className={styles.mutedText}>
							{pk('尚未隐藏任何联邦域名。', 'No federated domains muted.', 'ミュート中の外部ドメインはありません。')}
						</span>
					) : (
						<div className={widgetStyles.chipList}>
							{instances.map((host) => (
								<span key={host} className={widgetStyles.chip}>
									<span>{host}</span>
									<button
										type="button"
										className={widgetStyles.chipRemove}
										aria-label={`${tr(i18n.ts.remove, 'Remove')}: ${host}`}
										disabled={saving}
										onClick={() => void saveInstances(instances.filter((h) => h !== host))}
									>
										<Icon name="x" size={14} />
									</button>
								</span>
							))}
						</div>
					)}
				</div>
			</SectionCard>

			<SectionCard title={pk('批量域名编辑', 'Bulk Host Editor', 'ドメイン一括編集')} icon="list">
				<div className={styles.stack}>
					<Textarea
						label={i18n.ts._instanceMute.instanceMuteDescription2}
						code
						tall
						value={bulkText}
						onChange={setBulkText}
					/>
					<div className={styles.row}>
						<Button
							variant="tonal"
							icon="check"
							loading={saving}
							onClick={() => void saveInstances(bulkText.split('\n'))}
						>
							{tr(i18n.ts.save, 'Save List')}
						</Button>
					</div>
				</div>
			</SectionCard>
		</div>
	);
});

export const WordMuteSection = memo(() => {
	const { account: me } = useSession();
	const showSoftWordMutedWord = usePref('showSoftWordMutedWord');

	const [softText, setSoftText] = useState('');
	const [hardText, setHardText] = useState('');
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		if (!me) return;
		setSoftText(muteWordsToText(me.mutedWords));
		setHardText(muteWordsToText(me.hardMutedWords));
	}, [me?.id]);

	if (!me) return null;

	const saveWords = async () => {
		let parsedSoft: MuteWordEntry[];
		let parsedHard: MuteWordEntry[];
		try {
			parsedSoft = textToMuteWords(softText);
			parsedHard = textToMuteWords(hardText);
		} catch (err) {
			showToast(pk(`无效的正则表达式：${normalizeApiError(err)}`, `Invalid RegExp: ${normalizeApiError(err)}`, `無効な正規表現: ${normalizeApiError(err)}`), 'error');
			return;
		}
		setSaving(true);
		try {
			const updated = await pakkiApi<Misskey.entities.MeDetailed>('i/update', {
				mutedWords: parsedSoft,
				hardMutedWords: parsedHard,
			});
			patchAccount(updated);
			showToast(tr(i18n.ts.saved, 'Saved'), 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className={styles.stack}>
			<InfoBanner icon="message-off">
				{i18n.ts._wordMute.muteWordsDescription} {i18n.ts._wordMute.muteWordsDescription2}
			</InfoBanner>

			<SectionCard title={tr(i18n.ts.wordMute, 'Muted Words')} icon="message-off">
				<div className={styles.stack}>
					<Textarea
						label={i18n.ts.wordMute}
						code
						tall
						value={softText}
						onChange={setSoftText}
					/>
					<Textarea
						label={i18n.ts.hardWordMute}
						code
						tall
						value={hardText}
						onChange={setHardText}
					/>
					<Switch
						label={i18n.ts.showMutedWord}
						checked={showSoftWordMutedWord}
						onChange={(next) => commitPref('showSoftWordMutedWord', next)}
					/>
					<div className={styles.row}>
						<Button variant="primary" icon="check" loading={saving} onClick={() => void saveWords()}>
							{tr(i18n.ts.save, 'Save Word Filters')}
						</Button>
					</div>
				</div>
			</SectionCard>
		</div>
	);
});
