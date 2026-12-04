/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi, pakkiUploadFile } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { langmap } from '@/core/langmap.js';
import { openDrivePicker, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { getInstance, patchAccount, useSession } from '@/core/session.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { Avatar } from '@/note/Primitives.js';
import { Button, Input, SectionCard, Select, Switch, Textarea, openImageCropper } from '@/ui/index.js';
import { normalizeApiError } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';
import widgetStyles from '@/views/settings/settings-widgets.module.scss';

type ProfileField = { name: string; value: string };

const NONE_SENTINEL = '__none__';

export const ProfileSection = memo(() => {
	const { account: me } = useSession();
	const instance = getInstance();
	const avatarInputRef = useRef<HTMLInputElement | null>(null);
	const bannerInputRef = useRef<HTMLInputElement | null>(null);

	const [name, setName] = useState(me?.name ?? '');
	const [description, setDescription] = useState(me?.description ?? '');
	const [location, setLocation] = useState(me?.location ?? '');
	const [birthday, setBirthday] = useState(me?.birthday ?? '');
	const [lang, setLang] = useState(me?.lang ?? NONE_SENTINEL);
	const [followedMessage, setFollowedMessage] = useState(me?.followedMessage ?? '');
	const [fields, setFields] = useState<ProfileField[]>(() => (me?.fields ?? []).map((f) => ({ name: f.name, value: f.value })));
	const [saving, setSaving] = useState(false);
	const [uploadingTarget, setUploadingTarget] = useState<'avatar' | 'banner' | null>(null);

	useEffect(() => {
		if (!me) return;
		setName(me.name ?? '');
		setDescription(me.description ?? '');
		setLocation(me.location ?? '');
		setBirthday(me.birthday ?? '');
		setLang(me.lang ?? NONE_SENTINEL);
		setFollowedMessage(me.followedMessage ?? '');
		setFields((me.fields ?? []).map((f) => ({ name: f.name, value: f.value })));
	}, [me?.id]);

	const langOptions = useMemo(() => [
		{ value: NONE_SENTINEL, label: i18n.ts.none },
		...Object.entries(langmap).map(([code, meta]) => ({
			value: code,
			label: `${meta.nativeName} (${code})`,
		})),
	], []);

	if (!me) return null;

	const updateProfile = async (payload: Record<string, unknown>, successMsg?: string) => {
		setSaving(true);
		try {
			const updated = await pakkiApi<Misskey.entities.MeDetailed>('i/update', payload);
			patchAccount(updated);
			showToast(successMsg ?? i18n.ts.saved, 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setSaving(false);
		}
	};

	const pickMediaFromDrive = async (target: 'avatar' | 'banner') => {
		const picked = await openDrivePicker(false);
		const file = picked[0];
		if (!file) return;
		await updateProfile(target === 'avatar' ? { avatarId: file.id } : { bannerId: file.id });
	};

	const handleUploadFile = async (target: 'avatar' | 'banner', ev: ChangeEvent<HTMLInputElement>) => {
		const file = ev.target.files?.[0];
		ev.target.value = '';
		if (!file) return;
		const cropped = await openImageCropper(file, {
			aspectRatio: target === 'avatar' ? 1 : 16 / 6,
			title: target === 'avatar' ? i18n.ts.avatar : i18n.ts.banner,
		});
		if (!cropped) return;
		setUploadingTarget(target);
		try {
			const uploaded = await pakkiUploadFile(cropped);
			await updateProfile(target === 'avatar' ? { avatarId: uploaded.id } : { bannerId: uploaded.id });
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setUploadingTarget(null);
		}
	};

	const saveProfileDetails = () => updateProfile({
		name: name.trim() || null,
		description: description.trim() || null,
		location: location.trim() || null,
		birthday: birthday.trim() || null,
		lang: lang === NONE_SENTINEL ? null : lang,
		followedMessage: followedMessage.trim() || null,
	});

	const saveFields = () => updateProfile({
		fields: fields.filter((f) => f.name.trim() || f.value.trim()).slice(0, 16),
	});

	return (
		<div className={styles.stack}>
			<input
				ref={avatarInputRef}
				type="file"
				accept="image/*"
				className={styles.hiddenFile}
				onChange={(ev) => void handleUploadFile('avatar', ev)}
			/>
			<input
				ref={bannerInputRef}
				type="file"
				accept="image/*"
				className={styles.hiddenFile}
				onChange={(ev) => void handleUploadFile('banner', ev)}
			/>

			<div className={widgetStyles.profileHero}>
				<div
					className={widgetStyles.profileBanner}
					style={me.bannerUrl ? { backgroundImage: `url(${me.bannerUrl})` } : undefined}
				>
					<div className={widgetStyles.profileBannerActions}>
						<Button size="sm" icon="photo" onClick={() => void pickMediaFromDrive('banner')}>
							{i18n.ts.selectFile}
						</Button>
						<Button
							size="sm"
							icon="upload"
							loading={uploadingTarget === 'banner'}
							onClick={() => bannerInputRef.current?.click()}
						>
							{i18n.ts.upload}
						</Button>
						{me.bannerId && (
							<Button
								size="sm"
								variant="danger"
								icon="trash"
								iconOnly
								aria-label={i18n.ts.remove}
								onClick={() => void updateProfile({ bannerId: null })}
							/>
						)}
					</div>
				</div>
				<div className={widgetStyles.profileAvatarWrap}>
					<Avatar user={me} className={widgetStyles.profileAvatar} />
					<div className={styles.row}>
						<Button size="sm" icon="photo" onClick={() => void pickMediaFromDrive('avatar')}>
							{i18n.ts.selectFile}
						</Button>
						<Button
							size="sm"
							icon="upload"
							loading={uploadingTarget === 'avatar'}
							onClick={() => avatarInputRef.current?.click()}
						>
							{i18n.ts.upload}
						</Button>
						{me.avatarId && (
							<Button size="sm" variant="danger" icon="trash" onClick={() => void updateProfile({ avatarId: null })}>
								{i18n.ts.remove}
							</Button>
						)}
					</div>
				</div>
			</div>

			<SectionCard title={i18n.ts.profile} icon="user">
				<div className={styles.stack}>
					<Input label={i18n.ts._profile.name} value={name} onChange={setName} maxLength={50} />
					<Textarea
						label={i18n.ts._profile.description}
						value={description}
						onChange={setDescription}
						maxLength={500}
						tall
					/>
					{description.trim() && (
						<div className={styles.listCard}>
							<span className={styles.mutedText}>{i18n.ts.preview}</span>
							<MfmRenderer text={description} author={me} />
						</div>
					)}
					<div className={styles.splitGrid}>
						<Input label={i18n.ts.location} value={location} onChange={setLocation} maxLength={100} />
						<Input label={i18n.ts.birthday} type="date" value={birthday} onChange={setBirthday} />
					</div>
					<Select
						label={i18n.ts.language}
						value={lang}
						onChange={setLang}
						options={langOptions}
						searchable
					/>
					<Input
						label={i18n.ts._profile.followedMessage}
						value={followedMessage}
						onChange={setFollowedMessage}
						maxLength={100}
					/>
					<div className={styles.row}>
						<Button variant="primary" icon="check" loading={saving} onClick={() => void saveProfileDetails()}>
							{i18n.ts.save}
						</Button>
					</div>
				</div>
			</SectionCard>

			<SectionCard
				title={i18n.ts._profile.metadata}
				icon="list"
				actions={(
					<Button
						size="sm"
						icon="plus"
						disabled={fields.length >= 16}
						onClick={() => setFields((prev) => [...prev, { name: '', value: '' }])}
					>
						{i18n.ts.add}
					</Button>
				)}
			>
				<div className={styles.stack}>
					{fields.length === 0 ? (
						<span className={styles.mutedText}>
							{pk('最多可添加 16 条自定义资料字段（链接、代词、时区等）。', 'Add up to 16 custom profile metadata fields (links, pronouns, timezone).', '最大16件のカスタムプロフィール項目（リンク、代名詞、タイムゾーンなど）を追加できます。')}
						</span>
					) : (
						fields.map((field, idx) => (
							<div key={idx} className={widgetStyles.fieldPair}>
								<Input
									label={idx === 0 ? i18n.ts._profile.metadataLabel : undefined}
									value={field.name}
									onChange={(next) => setFields((prev) => prev.map((it, i) => (i === idx ? { ...it, name: next } : it)))}
									maxLength={256}
								/>
								<Input
									label={idx === 0 ? i18n.ts._profile.metadataContent : undefined}
									value={field.value}
									onChange={(next) => setFields((prev) => prev.map((it, i) => (i === idx ? { ...it, value: next } : it)))}
									maxLength={1024}
								/>
								<div className={styles.row}>
									<Button
										size="sm"
										icon="arrow-up"
										iconOnly
										disabled={idx === 0}
										onClick={() => setFields((prev) => {
											const next = [...prev];
											[next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
											return next;
										})}
									/>
									<Button
										size="sm"
										icon="trash"
										variant="danger"
										iconOnly
										onClick={() => setFields((prev) => prev.filter((_, i) => i !== idx))}
									/>
								</div>
							</div>
						))
					)}
					<div className={styles.row}>
						<Button variant="tonal" icon="check" loading={saving} onClick={() => void saveFields()}>
							{i18n.ts.save}
						</Button>
					</div>
				</div>
			</SectionCard>

			<SectionCard title={i18n.ts.account} icon="toggle-right">
				<div className={styles.stackSm}>
					<Switch
						label={i18n.ts.flagAsCat}
						checked={Boolean(me.isCat)}
						onChange={(next) => void updateProfile({ isCat: next })}
					/>
					<Switch
						label={i18n.ts.flagAsBot}
						checked={Boolean(me.isBot)}
						onChange={(next) => void updateProfile({ isBot: next })}
					/>
					<Switch
						label={i18n.ts.makeExplorable}
						checked={Boolean(me.isExplorable)}
						onChange={(next) => void updateProfile({ isExplorable: next })}
					/>
					<Switch
						label={i18n.ts.showFeaturedNotesInTimeline}
						checked={Boolean(me.injectFeaturedNote)}
						onChange={(next) => void updateProfile({ injectFeaturedNote: next })}
					/>
					{instance.enableEmail && (
						<Switch
							label={i18n.ts.receiveAnnouncementFromInstance}
							checked={Boolean(me.receiveAnnouncementEmail)}
							onChange={(next) => void updateProfile({ receiveAnnouncementEmail: next })}
						/>
					)}
				</div>
			</SectionCard>
		</div>
	);
});
