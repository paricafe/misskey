/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiUploadFile } from '../../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import {
	usePakkiAccountDetails,
	usePakkiPref,
	usePakkiSettingsBridge,
	usePakkiStoreValue,
} from '../../../core/settings-context.js';
import { chooseDriveFile, chooseFileFromPc } from '../../../drive/drive-launchers.js';
import { preparePakkiDirectUploadFile } from '../../../drive/upload-preprocess.js';
import { PakkiMfm } from '../../../mfm/PakkiMfm.js';
import {
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiPopupMenu,
	pakkiPromiseDialog,
} from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiAvatar } from '../../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import {
	PakkiDraggableList,
	PakkiFormLink,
	PakkiFormSlot,
	PakkiFormSplit,
} from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../../ui/PakkiTextarea.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { PROFILE_LANGMAP, isValidProfileLang } from './profile-langmap.js';
import styles from './pakki-settings-account.module.scss';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import type { PakkiApiDialogCustomErrors } from '../../../overlays/PakkiOverlayHost.js';
import type { PakkiMenuItemInput } from '../../../overlays/PakkiMenu.js';
import type { PakkiReactionAcceptance } from '../../../core/types.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export type PakkiSettingsProfilePageProps = {
	onNavigate?: (path: string) => void;
};

type ProfileFieldDraft = {
	id: string;
	name: string;
	value: string;
};

const MAX_PROFILE_FIELDS = 16;

function getProfileSaveErrors(): PakkiApiDialogCustomErrors {
	return {
		'0b3f9f6a-2f4d-4b1f-9fb4-49d3a2fd7191': {
			title: pakkiI18n.ts.yourNameContainsProhibitedWords,
			text: pakkiI18n.ts.yourNameContainsProhibitedWordsDescription,
		},
	};
}

function getAvatarMediaErrors(): PakkiApiDialogCustomErrors {
	return {
		'71bb5e53-4742-4609-b465-36081e131208': {
			title: pakkiI18n.ts.cannotSelectSensitiveMedia,
			text: pakkiI18n.ts.cannotSelectSensitiveMediaDescription,
		},
	};
}

function getBannerMediaErrors(): PakkiApiDialogCustomErrors {
	return {
		'e148b34c-9f33-4300-93e0-7817008fb366': {
			title: pakkiI18n.ts.cannotSelectSensitiveMedia,
			text: pakkiI18n.ts.cannotSelectSensitiveMediaDescription,
		},
	};
}

function createFieldDrafts(
	rawFields: readonly { name: string; value: string }[] | undefined,
	nextId: () => string,
): ProfileFieldDraft[] {
	const list = (rawFields ?? []).map((item) => ({
		id: nextId(),
		name: item.name,
		value: item.value,
	}));
	if (list.length === 0) {
		list.push({ id: nextId(), name: '', value: '' });
	}
	return list;
}

function toUploadableFile(blobOrFile: File | Blob, targetName: string, fallbackType: string): File {
	if (blobOrFile instanceof File && blobOrFile.name === targetName) return blobOrFile;
	return new File([blobOrFile], targetName, { type: blobOrFile.type || fallbackType || 'image/png' });
}

export function PakkiSettingsProfilePage({ onNavigate }: PakkiSettingsProfilePageProps) {
	const bridge = usePakkiSettingsBridge();
	const hostBridge = useOptionalPakkiBridge();
	const account = usePakkiAccountDetails();
	const [keepOriginalFilename] = usePakkiPref<boolean>('keepOriginalFilename', true);
	const [defaultImageCompressionLevel] = usePakkiPref<0 | 1 | 2 | 3>('defaultImageCompressionLevel', 2);

	const fieldSeqRef = useRef(0);
	const nextFieldId = useCallback(() => `field-${++fieldSeqRef.current}`, []);

	const [name, setName] = useState(() => account?.name ?? '');
	const [description, setDescription] = useState(() => account?.description ?? '');
	const [followedMessage, setFollowedMessage] = useState(() => account?.followedMessage ?? '');
	const [location, setLocation] = useState(() => account?.location ?? '');
	const [birthday, setBirthday] = useState(() => account?.birthday ?? '');
	const [lang, setLang] = useState<string | null>(() => (isValidProfileLang(account?.lang) ? account.lang : null));
	const [isBot, setIsBot] = useState(() => Boolean(account?.isBot));
	const [isCat, setIsCat] = useState(() => Boolean(account?.isCat));
	const [fields, setFields] = useState<ProfileFieldDraft[]>(() => createFieldDrafts(account?.fields, nextFieldId));
	const [saving, setSaving] = useState(false);

	const [reactionAcceptance, setReactionAcceptance] = usePakkiStoreValue<PakkiReactionAcceptance>(
		'reactionAcceptance',
		null,
	);

	const syncedAccountIdRef = useRef<string | null>(account?.id ?? null);
	useEffect(() => {
		const nextId = account?.id ?? null;
		if (nextId === syncedAccountIdRef.current) return;
		syncedAccountIdRef.current = nextId;
		setName(account?.name ?? '');
		setDescription(account?.description ?? '');
		setFollowedMessage(account?.followedMessage ?? '');
		setLocation(account?.location ?? '');
		setBirthday(account?.birthday ?? '');
		setLang(isValidProfileLang(account?.lang) ? account.lang : null);
		setIsBot(Boolean(account?.isBot));
		setIsCat(Boolean(account?.isCat));
		setFields(createFieldDrafts(account?.fields, nextFieldId));
	}, [account, nextFieldId]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.profile,
		icon: 'ti ti-user',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const langItems = useMemo<readonly PakkiSelectItem<string | null>[]>(() => [
		{ label: pakkiI18n.ts.default, value: null },
		...Object.entries(PROFILE_LANGMAP).map(([code, def]) => ({
			label: def.nativeName,
			value: code,
		})),
	], []);

	const reactionAcceptanceItems = useMemo<readonly PakkiSelectItem<PakkiReactionAcceptance>[]>(() => [
		{ label: pakkiI18n.ts.all, value: null },
		{ label: pakkiI18n.ts.likeOnlyForRemote, value: 'likeOnlyForRemote' },
		{ label: pakkiI18n.ts.nonSensitiveOnly, value: 'nonSensitiveOnly' },
		{ label: pakkiI18n.ts.nonSensitiveOnlyForLocalLikeOnlyForRemote, value: 'nonSensitiveOnlyForLocalLikeOnlyForRemote' },
		{ label: pakkiI18n.ts.likeOnly, value: 'likeOnly' },
	], []);

	const navigateTo = useCallback((path: string) => {
		if (onNavigate) {
			onNavigate(path);
		} else {
			hostBridge?.actions.navigate(path);
		}
	}, [hostBridge, onNavigate]);

	const applyAvatarDriveFile = useCallback(async (driveFile: Misskey.entities.DriveFile) => {
		const updated = await pakkiApiWithDialog<Misskey.entities.MeDetailed>('i/update', {
			avatarId: driveFile.id,
		}, getAvatarMediaErrors());
		bridge.account.updateLocally({
			avatarId: updated?.avatarId ?? driveFile.id,
			avatarUrl: updated?.avatarUrl ?? driveFile.url,
			avatarBlurhash: updated?.avatarBlurhash ?? driveFile.blurhash ?? null,
		});
		bridge.claimAchievement('profileFilled');
	}, [bridge]);

	const applyBannerDriveFile = useCallback(async (driveFile: Misskey.entities.DriveFile) => {
		const updated = await pakkiApiWithDialog<Misskey.entities.MeDetailed>('i/update', {
			bannerId: driveFile.id,
		}, getBannerMediaErrors());
		bridge.account.updateLocally({
			bannerId: updated?.bannerId ?? driveFile.id,
			bannerUrl: updated?.bannerUrl ?? driveFile.url,
		});
	}, [bridge]);

	const handleClearAvatar = useCallback(async () => {
		const updated = await pakkiApiWithDialog<Misskey.entities.MeDetailed>('i/update', {
			avatarId: null,
		});
		bridge.account.updateLocally({
			avatarId: updated?.avatarId ?? null,
			avatarUrl: updated?.avatarUrl ?? '',
			avatarBlurhash: updated?.avatarBlurhash ?? null,
		});
	}, [bridge]);

	const handleClearBanner = useCallback(async () => {
		const updated = await pakkiApiWithDialog<Misskey.entities.MeDetailed>('i/update', {
			bannerId: null,
		});
		bridge.account.updateLocally({
			bannerId: updated?.bannerId ?? null,
			bannerUrl: updated?.bannerUrl ?? null,
		});
	}, [bridge]);

	const uploadCroppedAndApply = useCallback(async (
		aspectRatio: number,
		onApplied: (driveFile: Misskey.entities.DriveFile) => Promise<void>,
	) => {
		const selected = await chooseFileFromPc({ multiple: false, accept: 'image/*' });
		const file = selected[0];
		if (!file) return;

		let finalFile: File | Blob = file;
		const { canceled } = await pakkiConfirm({
			type: 'question',
			text: pakkiI18n.ts.cropImageAsk,
			okText: pakkiI18n.ts.cropYes,
			cancelText: pakkiI18n.ts.cropNo,
		});
		if (!canceled) {
			finalFile = await bridge.cropImageFile(file, { aspectRatio });
		}
		const rawName = finalFile instanceof File && finalFile.name ? finalFile.name : file.name;
		const rawUploadable = toUploadableFile(finalFile, rawName, finalFile.type || file.type);
		const prepared = await preparePakkiDirectUploadFile(rawUploadable, {
			keepOriginalFilename,
			defaultImageCompressionLevel,
			applyDefaultWatermark: false,
		});
		const uploadable = toUploadableFile(prepared.blob, prepared.name, prepared.blob.type || rawUploadable.type);
		const driveFile = await pakkiPromiseDialog(pakkiUploadFile(uploadable));
		await onApplied(driveFile);
	}, [bridge, defaultImageCompressionLevel, keepOriginalFilename]);

	const handleChangeAvatar = useCallback((ev: ReactMouseEvent<HTMLElement>) => {
		const menu: PakkiMenuItemInput[] = [
			{ type: 'label', text: pakkiI18n.ts.avatar },
			{
				text: pakkiI18n.ts.upload,
				icon: 'ti ti-upload',
				action: () => {
					void uploadCroppedAndApply(1, applyAvatarDriveFile).catch(() => {});
				},
			},
			{
				text: pakkiI18n.ts.fromDrive,
				icon: 'ti ti-cloud',
				action: () => {
					void chooseDriveFile({ multiple: false, excludeSensitive: true }).then((files) => {
						if (files[0]) {
							void applyAvatarDriveFile(files[0]).catch(() => {});
						}
					});
				},
			},
			...(account?.avatarId != null
				? [
					{ type: 'divider' as const },
					{
						text: pakkiI18n.ts.detach,
						icon: 'ti ti-circle-x',
						action: () => {
							void handleClearAvatar().catch(() => {});
						},
					},
				]
				: []),
		];
		void pakkiPopupMenu(menu, ev.currentTarget);
	}, [account?.avatarId, applyAvatarDriveFile, handleClearAvatar, uploadCroppedAndApply]);

	const handleChangeBanner = useCallback((ev: ReactMouseEvent<HTMLElement>) => {
		const menu: PakkiMenuItemInput[] = [
			{ type: 'label', text: pakkiI18n.ts.banner },
			{
				text: pakkiI18n.ts.upload,
				icon: 'ti ti-upload',
				action: () => {
					void uploadCroppedAndApply(2, applyBannerDriveFile).catch(() => {});
				},
			},
			{
				text: pakkiI18n.ts.fromDrive,
				icon: 'ti ti-cloud',
				action: () => {
					void chooseDriveFile({ multiple: false, excludeSensitive: true }).then((files) => {
						if (files[0]) {
							void applyBannerDriveFile(files[0]).catch(() => {});
						}
					});
				},
			},
			...(account?.bannerId != null
				? [
					{ type: 'divider' as const },
					{
						text: pakkiI18n.ts.detach,
						icon: 'ti ti-circle-x',
						action: () => {
							void handleClearBanner().catch(() => {});
						},
					},
				]
				: []),
		];
		void pakkiPopupMenu(menu, ev.currentTarget);
	}, [account?.bannerId, applyBannerDriveFile, handleClearBanner, uploadCroppedAndApply]);

	const addField = useCallback(() => {
		setFields((prev) => {
			if (prev.length >= MAX_PROFILE_FIELDS) return prev;
			return [...prev, { id: nextFieldId(), name: '', value: '' }];
		});
	}, [nextFieldId]);

	const updateField = useCallback((id: string, key: 'name' | 'value', nextVal: string) => {
		setFields((prev) => prev.map((row) => (row.id === id ? { ...row, [key]: nextVal } : row)));
	}, []);

	const removeField = useCallback((id: string) => {
		setFields((prev) => prev.filter((row) => row.id !== id));
	}, []);

	const moveField = useCallback((index: number, delta: -1 | 1) => {
		setFields((prev) => {
			const target = index + delta;
			if (target < 0 || target >= prev.length) return prev;
			const next = prev.slice();
			const [moved] = next.splice(index, 1);
			if (moved) next.splice(target, 0, moved);
			return next;
		});
	}, []);

	const handleSaveProfile = useCallback(async () => {
		if (saving) return;
		setSaving(true);
		const sanitizedFields = fields
			.filter((item) => item.name.trim() !== '' && item.value.trim() !== '')
			.map((item) => ({ name: item.name, value: item.value }));

		const payload = {
			name: name || null,
			description: description || null,
			followedMessage: followedMessage || null,
			location: location || null,
			birthday: birthday || null,
			lang: lang || null,
			fields: sanitizedFields,
			isBot: Boolean(isBot),
			isCat: Boolean(isCat),
		};

		try {
			const res = await pakkiApiWithDialog<Misskey.entities.MeDetailed>(
				'i/update',
				payload,
				getProfileSaveErrors(),
			);
			if (res && typeof res === 'object') {
				bridge.account.replaceLocally(res);
			} else {
				bridge.account.updateLocally(payload);
			}
			bridge.claimAchievement('profileFilled');
			if (name === 'syuilo' || name === 'しゅいろ') {
				bridge.claimAchievement('setNameToSyuilo');
			}
			if (isCat) {
				bridge.claimAchievement('markedAsCat');
			}
		} catch {
		} finally {
			setSaving(false);
		}
	}, [birthday, bridge, description, fields, followedMessage, isBot, isCat, lang, location, name, saving]);

	if (!account) {
		return h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.signinRequired });
	}

	return h('div', { className: styles.pageRoot, 'data-pakki-settings-page': 'profile' },
		h('div', { className: styles.profileCard },
			h('div', {
				className: styles.profileBanner,
				style: account.bannerUrl ? { backgroundImage: `url("${account.bannerUrl.replaceAll('"', '\\"')}")` } : undefined,
			},
			h('div', { className: styles.profileBannerActions },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					dataTestId: 'profile-change-banner',
					onClick: handleChangeBanner,
				}, pakkiI18n.ts._profile.changeBanner),
				account.bannerId != null && h(PakkiButton, {
					rounded: true,
					dataTestId: 'profile-clear-banner',
					onClick: () => {
						void handleClearBanner().catch(() => {});
					},
				}, pakkiI18n.ts.detach),
			),
			),
			h('div', { className: styles.profileAvatarBlock },
				h(PakkiAvatar, {
					className: styles.profileAvatar,
					user: account,
					forceShowDecoration: true,
					onClick: handleChangeAvatar,
				}),
				h('div', { className: styles.buttonRowCenter },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						dataTestId: 'profile-change-avatar',
						onClick: handleChangeAvatar,
					}, pakkiI18n.ts._profile.changeAvatar),
					account.avatarId != null && h(PakkiButton, {
						rounded: true,
						dataTestId: 'profile-clear-avatar',
						onClick: () => {
							void handleClearAvatar().catch(() => {});
						},
					}, pakkiI18n.ts.detach),
					h(PakkiButton, {
						type: 'routerLink',
						to: '/settings/avatar-decoration',
						rounded: true,
						dataTestId: 'profile-avatar-decoration-link',
						onNavigate: navigateTo,
					}, pakkiI18n.ts.decorate, ' ', h('i', { className: 'ti ti-sparkles', 'aria-hidden': true })),
				),
			),
		),
		h(PakkiInput, {
			value: name,
			maxlength: 30,
			label: pakkiI18n.ts._profile.name,
			onChange: (next) => setName(String(next)),
		}),
		h(PakkiTextarea, {
			value: description,
			maxlength: 500,
			tall: true,
			mfmPreview: true,
			label: pakkiI18n.ts._profile.description,
			caption: pakkiI18n.ts._profile.youCanIncludeHashtags,
			renderPreview: (text) => h(PakkiMfm, {
				text,
				author: account,
				emojiUrls: account.emojis,
			}),
			onChange: (next) => setDescription(next),
		}),
		h(PakkiInput, {
			value: location,
			label: pakkiI18n.ts.location,
			prefix: h('i', { className: 'ti ti-map-pin', 'aria-hidden': true }),
			onChange: (next) => setLocation(String(next)),
		}),
		h(PakkiInput, {
			type: 'date',
			value: birthday,
			label: pakkiI18n.ts.birthday,
			prefix: h('i', { className: 'ti ti-cake', 'aria-hidden': true }),
			onChange: (next) => setBirthday(String(next)),
		}),
		h(PakkiSelect<string | null>, {
			value: lang,
			items: langItems,
			label: pakkiI18n.ts.language,
			onChange: (next) => setLang(next),
		}),
		h(PakkiFormSlot, {
			caption: pakkiI18n.ts._profile.metadataDescription,
		},
		h(PakkiFolder, {
			defaultOpen: true,
			icon: h('i', { className: 'ti ti-list', 'aria-hidden': true }),
			label: pakkiI18n.ts._profile.metadataEdit,
			footer: h('div', { className: styles.buttonRow },
				h(PakkiButton, {
					disabled: fields.length >= MAX_PROFILE_FIELDS,
					dataTestId: 'profile-add-field',
					onClick: addField,
				}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.add),
			),
		},
		h('div', { className: styles.metadataRoot },
			h(PakkiInfo, null, pakkiI18n.ts._profile.verifiedLinkDescription),
			h(PakkiDraggableList<ProfileFieldDraft>, {
				items: fields,
				direction: 'vertical',
				withGaps: true,
				manualDragStart: true,
				onChange: setFields,
				renderItem: (item, { index, dragStartProps }) => h('div', {
					className: styles.fieldRow,
					'data-pakki-profile-field-row': item.id,
				},
				h('button', {
					type: 'button',
					className: cx('_button', styles.fieldHandle),
					tabIndex: -1,
					'aria-label': pakkiI18n.ts.rearrange,
					...dragStartProps,
				}, h('i', { className: 'ti ti-menu', 'aria-hidden': true })),
				h('div', { className: styles.fieldInputs },
					h(PakkiFormSplit, { minWidth: 180 },
						h(PakkiInput, {
							value: item.name,
							small: true,
							placeholder: pakkiI18n.ts._profile.metadataLabel,
							ariaLabel: `${pakkiI18n.ts._profile.metadataLabel} ${index + 1}`,
							onChange: (next) => updateField(item.id, 'name', String(next)),
						}),
						h(PakkiInput, {
							value: item.value,
							small: true,
							placeholder: pakkiI18n.ts._profile.metadataContent,
							ariaLabel: `${pakkiI18n.ts._profile.metadataContent} ${index + 1}`,
							onChange: (next) => updateField(item.id, 'value', String(next)),
						}),
					),
				),
				h('div', { className: styles.fieldOrderActions },
					h('button', {
						type: 'button',
						className: cx('_button', styles.iconBtn),
						disabled: index === 0,
						'aria-label': pakkiI18n.ts.rearrange,
						'data-pakki-field-up': item.id,
						onClick: () => moveField(index, -1),
					}, h('i', { className: 'ti ti-arrow-up', 'aria-hidden': true })),
					h('button', {
						type: 'button',
						className: cx('_button', styles.iconBtn),
						disabled: index === fields.length - 1,
						'aria-label': pakkiI18n.ts.rearrange,
						'data-pakki-field-down': item.id,
						onClick: () => moveField(index, 1),
					}, h('i', { className: 'ti ti-arrow-down', 'aria-hidden': true })),
					h('button', {
						type: 'button',
						className: cx('_button', styles.iconBtn, styles.iconBtnDanger),
						'aria-label': pakkiI18n.ts.delete,
						'data-pakki-field-remove': item.id,
						onClick: () => removeField(item.id),
					}, h('i', { className: 'ti ti-x', 'aria-hidden': true })),
				),
				),
			}),
		),
		),
		),
		h(PakkiInput, {
			value: followedMessage,
			maxlength: 200,
			label: pakkiI18n.ts._profile.followedMessage,
			caption: h('div', { className: styles.sectionGapSm },
				h('div', null, pakkiI18n.ts._profile.followedMessageDescription),
				h('div', null, pakkiI18n.ts._profile.followedMessageDescriptionForLockedAccount),
			),
			onChange: (next) => setFollowedMessage(String(next)),
		}),
		h(PakkiSelect<PakkiReactionAcceptance>, {
			value: reactionAcceptance,
			items: reactionAcceptanceItems,
			label: pakkiI18n.ts.reactionAcceptance,
			onChange: (next) => {
				void setReactionAcceptance(next);
			},
		}),
		h(PakkiFolder, {
			label: pakkiI18n.ts.advancedSettings,
		},
		h('div', { className: styles.sectionGap },
			h(PakkiSwitch, {
				checked: isCat,
				label: pakkiI18n.ts.flagAsCat,
				caption: pakkiI18n.ts.flagAsCatDescription,
				onChange: setIsCat,
			}),
			h(PakkiSwitch, {
				checked: isBot,
				label: pakkiI18n.ts.flagAsBot,
				caption: pakkiI18n.ts.flagAsBotDescription,
				onChange: setIsBot,
			}),
		),
		),
		h('div', { className: styles.saveBar },
			h(PakkiButton, {
				primary: true,
				rounded: true,
				wait: saving,
				dataTestId: 'profile-save',
				onClick: () => {
					void handleSaveProfile();
				},
			}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', pakkiI18n.ts.save),
		),
		h('div', { className: styles.divider }),
		h(PakkiFormLink, {
			to: '/qr',
			icon: h('i', { className: 'ti ti-qrcode', 'aria-hidden': true }),
			onClick: (ev) => {
				if (onNavigate) {
					ev.preventDefault();
					onNavigate('/qr');
				}
			},
		}, pakkiI18n.ts.qr),
	);
}
