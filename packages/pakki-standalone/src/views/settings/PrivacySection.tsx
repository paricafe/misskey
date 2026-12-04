/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { patchAccount, useSession } from '@/core/session.js';
import type { PakkiNoteVisibility } from '@/core/types.js';
import { Button, Input, SectionCard, Select, Switch } from '@/ui/index.js';
import { normalizeApiError } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';

function unixSecondsToDateInput(sec: number | null | undefined): string {
	if (!sec || !Number.isFinite(sec)) return '';
	const date = new Date(sec * 1000);
	if (Number.isNaN(date.getTime())) return '';
	return date.toISOString().slice(0, 10);
}

function dateInputToUnixSeconds(raw: string): number | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	const ms = Date.parse(`${trimmed}T00:00:00Z`);
	return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

export const PrivacySection = memo(() => {
	const { account: me } = useSession();
	const defaultVis = usePref('defaultNoteVisibility');
	const defaultLocalOnly = usePref('defaultNoteLocalOnly');
	const rememberVis = usePref('rememberNoteVisibility');

	const [followersBefore, setFollowersBefore] = useState(() => unixSecondsToDateInput(me?.makeNotesFollowersOnlyBefore));
	const [hiddenBefore, setHiddenBefore] = useState(() => unixSecondsToDateInput(me?.makeNotesHiddenBefore));
	const [saving, setSaving] = useState(false);

	if (!me) return null;

	const updatePrivacy = async (payload: Record<string, unknown>) => {
		setSaving(true);
		try {
			const updated = await pakkiApi<Misskey.entities.MeDetailed>('i/update', payload);
			patchAccount(updated);
			showToast(i18n.ts.saved, 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setSaving(false);
		}
	};

	const visibilityOptions = [
		{ value: 'public' as const, label: i18n.ts.public },
		{ value: 'followers' as const, label: i18n.ts.followers },
		{ value: 'private' as const, label: i18n.ts.private },
	];

	const chatScopeOptions = [
		{ value: 'everyone' as const, label: i18n.ts.all },
		{ value: 'following' as const, label: i18n.ts.following },
		{ value: 'followers' as const, label: i18n.ts.followers },
		{ value: 'mutual' as const, label: i18n.ts.mutualFollow },
		{ value: 'none' as const, label: i18n.ts.none },
	];

	const defaultNoteVisOptions: { value: PakkiNoteVisibility; label: string }[] = [
		{ value: 'public', label: i18n.ts._visibility.public },
		{ value: 'home', label: i18n.ts._visibility.home },
		{ value: 'followers', label: i18n.ts._visibility.followers },
		{ value: 'specified', label: i18n.ts._visibility.specified },
	];

	return (
		<div className={styles.stack}>
			<SectionCard title={i18n.ts.privacy} icon="lock-open">
				<div className={styles.stackSm}>
					<Switch
						label={i18n.ts.makeFollowManuallyApprove}
						checked={Boolean(me.isLocked)}
						disabled={saving}
						onChange={(next) => void updatePrivacy({ isLocked: next })}
					/>
					<Switch
						label={i18n.ts.autoAcceptFollowed}
						checked={Boolean(me.autoAcceptFollowed)}
						disabled={saving}
						onChange={(next) => void updatePrivacy({ autoAcceptFollowed: next })}
					/>
					<Switch
						label={i18n.ts.noCrawle}
						checked={Boolean(me.noCrawle)}
						disabled={saving}
						onChange={(next) => void updatePrivacy({ noCrawle: next })}
					/>
					<Switch
						label={i18n.ts.preventAiLearning}
						checked={Boolean(me.preventAiLearning)}
						disabled={saving}
						onChange={(next) => void updatePrivacy({ preventAiLearning: next })}
					/>
					<Switch
						label={i18n.ts.makeExplorable}
						checked={Boolean(me.isExplorable)}
						disabled={saving}
						onChange={(next) => void updatePrivacy({ isExplorable: next })}
					/>
					<Switch
						label={i18n.ts.hideOnlineStatus}
						checked={Boolean(me.hideOnlineStatus)}
						disabled={saving}
						onChange={(next) => void updatePrivacy({ hideOnlineStatus: next })}
					/>
					<Switch
						label={i18n.ts.makeReactionsPublic}
						checked={Boolean(me.publicReactions)}
						disabled={saving}
						onChange={(next) => void updatePrivacy({ publicReactions: next })}
					/>
				</div>
			</SectionCard>

			<SectionCard title={i18n.ts.visibility} icon="eye">
				<div className={styles.stack}>
					<div className={styles.splitGrid}>
						<Select
							label={i18n.ts.following}
							value={me.followingVisibility}
							disabled={saving}
							options={visibilityOptions}
							onChange={(next) => void updatePrivacy({ followingVisibility: next })}
						/>
						<Select
							label={i18n.ts.followers}
							value={me.followersVisibility}
							disabled={saving}
							options={visibilityOptions}
							onChange={(next) => void updatePrivacy({ followersVisibility: next })}
						/>
					</div>
					<Select
						label={i18n.ts.chat}
						value={me.chatScope}
						disabled={saving}
						options={chatScopeOptions}
						onChange={(next) => void updatePrivacy({ chatScope: next })}
					/>
				</div>
			</SectionCard>

			<SectionCard title={i18n.ts.note} icon="pencil">
				<div className={styles.stack}>
					<div className={styles.splitGrid}>
						<Select
							label={i18n.ts.defaultNoteVisibility}
							value={defaultVis}
							options={defaultNoteVisOptions}
							onChange={(next) => commitPref('defaultNoteVisibility', next)}
						/>
					</div>
					<Switch
						label={i18n.ts.rememberNoteVisibility}
						checked={rememberVis}
						onChange={(next) => commitPref('rememberNoteVisibility', next)}
					/>
					<Switch
						label={i18n.ts._visibility.disableFederation}
						checked={defaultLocalOnly}
						onChange={(next) => commitPref('defaultNoteLocalOnly', next)}
					/>
					<div className={styles.splitGrid}>
						<Input
							label={i18n.ts._accountSettings.makeNotesFollowersOnlyBefore}
							type="date"
							value={followersBefore}
							onChange={setFollowersBefore}
						/>
						<Input
							label={i18n.ts._accountSettings.makeNotesHiddenBefore}
							type="date"
							value={hiddenBefore}
							onChange={setHiddenBefore}
						/>
					</div>
					<div className={styles.row}>
						<Button
							variant="tonal"
							icon="check"
							loading={saving}
							onClick={() => void updatePrivacy({
								makeNotesFollowersOnlyBefore: dateInputToUnixSeconds(followersBefore),
								makeNotesHiddenBefore: dateInputToUnixSeconds(hiddenBefore),
							})}
						>
							{i18n.ts.save}
						</Button>
						{(followersBefore || hiddenBefore) && (
							<Button
								size="sm"
								disabled={saving}
								onClick={() => {
									setFollowersBefore('');
									setHiddenBefore('');
									void updatePrivacy({ makeNotesFollowersOnlyBefore: null, makeNotesHiddenBefore: null });
								}}
							>
								{i18n.ts.clear}
							</Button>
						)}
					</div>
				</div>
			</SectionCard>
		</div>
	);
});
