<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_gaps">
	<MkInfo>{{ i18n.ts._initialAccountSetting.theseSettingsCanEditLater }}</MkInfo>

	<FormSlot>
		<template #label>{{ i18n.ts.avatar }}</template>
		<div v-adaptive-bg :class="$style.avatarSection" class="_panel">
			<MkAvatar :class="$style.avatar" :user="$i" @click="setAvatar"/>
			<div style="margin-top: 16px;">
				<MkButton primary rounded inline @click="setAvatar">{{ i18n.ts._profile.changeAvatar }}</MkButton>
			</div>
		</div>
	</FormSlot>

	<MkInput v-model="name" :maxlength="50" data-testid="user-setup-user-name">
		<template #label>{{ i18n.ts._profile.name }}</template>
	</MkInput>

	<MkTextarea v-model="description" :maxlength="1500" tall data-testid="user-setup-user-description">
		<template #label>{{ i18n.ts._profile.description }}</template>
	</MkTextarea>

	<MkInfo>{{ i18n.ts._initialAccountSetting.youCanEditMoreSettingsInSettingsPageLater }}</MkInfo>
</div>
</template>

<script lang="ts" setup>
import { ref } from 'vue';
import { i18n } from '@/i18n.js';
import MkButton from '@/components/MkButton.vue';
import MkInput from '@/components/MkInput.vue';
import MkTextarea from '@/components/MkTextarea.vue';
import FormSlot from '@/components/form/slot.vue';
import MkInfo from '@/components/MkInfo.vue';
import * as os from '@/os.js';
import { ensureSignin } from '@/i.js';
import { updateCurrentAccount } from '@/accounts.js';

const $i = ensureSignin();

const name = ref($i.name ?? '');
const description = ref($i.description ?? '');

async function save(): Promise<boolean> {
	const nextName = name.value.trim() || null;
	const nextDescription = description.value.trim() || null;
	if (nextName === ($i.name ?? null) && nextDescription === ($i.description ?? null)) {
		return true;
	}

	try {
		const updated = await os.apiWithDialog('i/update', {
			name: nextName,
			description: nextDescription,
		}, undefined, {
			'0b3f9f6a-2f4d-4b1f-9fb4-49d3a2fd7191': {
				title: i18n.ts.yourNameContainsProhibitedWords,
				text: i18n.ts.yourNameContainsProhibitedWordsDescription,
			},
		});
		updateCurrentAccount({
			name: updated.name,
			description: updated.description,
		});
		return true;
	} catch {
		return false;
	}
}

async function setAvatar(ev: PointerEvent) {
	const files = await os.chooseFileFromPc({ multiple: false });
	const file = files[0];
	if (!file) return;

	let originalOrCropped = file;

	const { canceled } = await os.confirm({
		type: 'question',
		text: i18n.ts.cropImageAsk,
		okText: i18n.ts.cropYes,
		cancelText: i18n.ts.cropNo,
	});

	if (!canceled) {
		originalOrCropped = await os.cropImageFile(file, {
			aspectRatio: 1,
		});
	}

	const driveFile = (await os.launchUploader([originalOrCropped], { multiple: false }))[0];
	if (!driveFile) return;

	const i = await os.apiWithDialog('i/update', {
		avatarId: driveFile.id,
	});
	updateCurrentAccount({
		avatarId: i.avatarId,
		avatarUrl: i.avatarUrl,
	});
}

defineExpose({
	save,
});
</script>

<style lang="scss" module>
.avatarSection {
	text-align: center;
	padding: 20px;
}

.avatar {
	width: 100px;
	height: 100px;
}
</style>
