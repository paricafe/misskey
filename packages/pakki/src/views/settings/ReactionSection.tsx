/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useMemo, useState } from 'react';
import { i18n, tr } from '@/core/i18n.js';
import { openReactionPicker, promptDialog, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { isPakkiLockedPrefKey } from '@/core/pakki-locks.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { getCustomEmojis } from '@/core/session.js';
import { Button, Icon, Input, SectionCard, SegmentedControl, Select, Switch } from '@/ui/index.js';
import { prefLockCaption } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';
import widgetStyles from '@/views/settings/settings-widgets.module.scss';

const NONE_PALETTE = '__default__';

export const ReactionSection = memo(() => {
	const emojiPalettes = usePref('emojiPalettes');
	const paletteForReaction = usePref('emojiPaletteForReaction');
	const paletteForMain = usePref('emojiPaletteForMain');
	const defaultLike = usePref('defaultLike');
	const displaySize = usePref('reactionsDisplaySize');
	const limitWidth = usePref('limitWidthOfReaction');
	const showCount = usePref('showReactionsCount');
	const confirmOnReact = usePref('confirmOnReact');

	const [newPaletteName, setNewPaletteName] = useState('');
	const [manualEmojiMap, setManualEmojiMap] = useState<Record<string, string>>({});

	const customEmojiByName = useMemo(() => {
		const map = new Map<string, string>();
		for (const emoji of getCustomEmojis()) {
			map.set(emoji.name, emoji.url);
		}
		return map;
	}, []);

	const paletteOptions = useMemo(() => [
		{ value: NONE_PALETTE, label: tr(i18n.ts.default, 'Default') },
		...emojiPalettes.map((p) => ({ value: p.id, label: p.name })),
	], [emojiPalettes]);

	const createPalette = () => {
		const name = newPaletteName.trim();
		if (!name) return;
		const id = `pal_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
		commitPref('emojiPalettes', [...emojiPalettes, { id, name, emojis: [] }]);
		setNewPaletteName('');
		showToast(pk('已创建表情托盘', 'Palette created', 'パレットを作成しました'), 'success');
	};

	const updatePalette = (id: string, fn: (p: { id: string; name: string; emojis: string[] }) => { id: string; name: string; emojis: string[] }) => {
		commitPref('emojiPalettes', emojiPalettes.map((p) => (p.id === id ? fn(p) : p)));
	};

	const renamePalette = async (id: string, currentName: string) => {
		const next = await promptDialog({
			title: tr(i18n.ts.rename, 'Rename Palette'),
			defaultValue: currentName,
		});
		if (!next || !next.trim()) return;
		updatePalette(id, (p) => ({ ...p, name: next.trim() }));
	};

	const deletePalette = (id: string) => {
		commitPref('emojiPalettes', emojiPalettes.filter((p) => p.id !== id));
		if (paletteForReaction === id) commitPref('emojiPaletteForReaction', null);
		if (paletteForMain === id) commitPref('emojiPaletteForMain', null);
	};

	const addEmojiToPalette = (id: string, rawEmoji: string) => {
		const token = rawEmoji.trim();
		if (!token) return;
		updatePalette(id, (p) => (
			p.emojis.includes(token) ? p : { ...p, emojis: [...p.emojis, token] }
		));
	};

	const renderEmojiToken = (token: string) => {
		if (token.startsWith(':') && token.endsWith(':') && token.length > 2) {
			const clean = token.slice(1, -1).split('@')[0];
			const url = customEmojiByName.get(clean);
			if (url) {
				return <img src={url} alt={token} className={widgetStyles.chipEmoji} />;
			}
		}
		return <span>{token}</span>;
	};

	return (
		<div className={styles.stack}>
			<SectionCard title={tr(i18n.ts.reaction, 'Reaction Display')} icon="mood-happy">
				<div className={styles.stack}>
					<div className={styles.stackSm}>
						<span className={styles.mutedText}>{i18n.ts.reactionsDisplaySize}</span>
						<SegmentedControl<'small' | 'medium' | 'large'>
							full
							value={displaySize}
							onChange={(next) => commitPref('reactionsDisplaySize', next)}
							items={[
								{ value: 'small', label: i18n.ts.small },
								{ value: 'medium', label: i18n.ts.medium },
								{ value: 'large', label: i18n.ts.large },
							]}
						/>
					</div>
					<Input
						label={pk('默认点赞回应', 'Default like reaction', '「いいね」で使用する既定のリアクション')}
						caption={prefLockCaption('defaultLike')}
						disabled={isPakkiLockedPrefKey('defaultLike')}
						value={defaultLike}
						onChange={(next) => commitPref('defaultLike', next)}
					/>
					<Switch
						label={tr(i18n.ts.limitWidthOfReaction, 'Limit custom reaction width')}
						checked={limitWidth}
						onChange={(next) => commitPref('limitWidthOfReaction', next)}
					/>
					<Switch
						label={tr(i18n.ts.showReactionsCount, 'Show reaction counts')}
						checked={showCount}
						onChange={(next) => commitPref('showReactionsCount', next)}
					/>
					<Switch
						label={tr(i18n.ts.confirmOnReact, 'Confirm before adding reaction')}
						caption={prefLockCaption('confirmOnReact')}
						disabled={isPakkiLockedPrefKey('confirmOnReact')}
						checked={confirmOnReact}
						onChange={(next) => commitPref('confirmOnReact', next)}
					/>
				</div>
			</SectionCard>

			<SectionCard title={tr(i18n.ts.emojiPalette, 'Emoji Palettes')} icon="sparkles">
				<div className={styles.stack}>
					<div className={styles.splitGrid}>
						<Select
							label={i18n.ts._emojiPalette.paletteForReaction}
							value={paletteForReaction ?? NONE_PALETTE}
							options={paletteOptions}
							onChange={(next) => commitPref('emojiPaletteForReaction', next === NONE_PALETTE ? null : next)}
						/>
						<Select
							label={i18n.ts._emojiPalette.paletteForMain}
							value={paletteForMain ?? NONE_PALETTE}
							options={paletteOptions}
							onChange={(next) => commitPref('emojiPaletteForMain', next === NONE_PALETTE ? null : next)}
						/>
					</div>

					<div className={styles.row}>
						<div style={{ flex: 1, minWidth: 180 }}>
							<Input
								value={newPaletteName}
								onChange={setNewPaletteName}
								placeholder={pk('新托盘名称...', 'New palette name...', '新しいパレット名...')}
								onEnter={createPalette}
							/>
						</div>
						<Button variant="primary" icon="plus" disabled={!newPaletteName.trim()} onClick={createPalette}>
							{tr(i18n.ts.add, 'Create Palette')}
						</Button>
					</div>

					{emojiPalettes.length === 0 ? (
						<span className={styles.mutedText}>{i18n.ts._settings.emojiPaletteBanner}</span>
					) : (
						emojiPalettes.map((palette, idx) => (
							<div key={palette.id} className={styles.listCard}>
								<div className={styles.rowBetween}>
									<strong>{palette.name} ({palette.emojis.length})</strong>
									<div className={styles.row}>
										<Button
											size="sm"
											icon="arrow-up"
											iconOnly
											disabled={idx === 0}
											onClick={() => {
												const next = [...emojiPalettes];
												[next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
												commitPref('emojiPalettes', next);
											}}
										/>
										<Button size="sm" icon="pencil" iconOnly onClick={() => void renamePalette(palette.id, palette.name)} />
										<Button size="sm" variant="danger" icon="trash" iconOnly onClick={() => deletePalette(palette.id)} />
									</div>
								</div>

								<div className={widgetStyles.chipList}>
									{palette.emojis.map((emoji) => (
										<span key={emoji} className={widgetStyles.chip}>
											{renderEmojiToken(emoji)}
											<button
												type="button"
												aria-label={pk('移除表情符号', 'Remove emoji', '絵文字を削除')}
												className={widgetStyles.chipRemove}
												onClick={() => updatePalette(palette.id, (p) => ({ ...p, emojis: p.emojis.filter((e) => e !== emoji) }))}
											>
												<Icon name="x" size={14} />
											</button>
										</span>
									))}
								</div>

								<div className={styles.row}>
									<Button
										size="sm"
										variant="tonal"
										icon="mood-happy"
										onClick={(ev) => openReactionPicker(ev.currentTarget, (chosen) => addEmojiToPalette(palette.id, chosen))}
									>
										{pk('选择表情', 'Pick Emoji', '絵文字を選択')}
									</Button>
									<div style={{ flex: 1, minWidth: 160 }}>
										<Input
											size="sm"
											value={manualEmojiMap[palette.id] ?? ''}
											onChange={(next) => setManualEmojiMap((prev) => ({ ...prev, [palette.id]: next }))}
											placeholder={pk('或粘贴 :custom_emoji:', 'Or paste :custom_emoji:', 'または :custom_emoji: を貼り付け')}
											onEnter={() => {
												addEmojiToPalette(palette.id, manualEmojiMap[palette.id] ?? '');
												setManualEmojiMap((prev) => ({ ...prev, [palette.id]: '' }));
											}}
										/>
									</div>
								</div>
							</div>
						))
					)}
				</div>
			</SectionCard>
		</div>
	);
});
