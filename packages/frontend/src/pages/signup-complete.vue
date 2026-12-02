<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithAnimBg>
	<div :class="$style.formContainer">
		<form :class="$style.form" class="_panel" @submit.prevent="submit()">
			<div :class="$style.banner">
				<i class="ti ti-user-check"></i>
			</div>
			<div class="_gaps_m" style="padding: 32px;">
				<template v-if="errorMessage">
					<div :class="$style.errorText">{{ errorMessage }}</div>
					<div class="_buttonsCenter">
						<MkButton rounded primary gradate link to="/signup" linkBehavior="browser">{{ i18n.ts._signup.trySignupAgain }}</MkButton>
						<MkButton rounded link to="/" linkBehavior="browser">{{ i18n.ts._signup.backToHome }}</MkButton>
					</div>
				</template>
				<template v-else>
					<div>{{ i18n.tsx.clickToFinishEmailVerification({ ok: i18n.ts._signup.completeRegistration }) }}</div>
					<div>
						<MkButton gradate large rounded type="submit" :disabled="submitting" data-testid="admin-ok" style="margin: 0 auto;">
							{{ submitting ? i18n.ts.processing : i18n.ts._signup.completeRegistration }}<MkEllipsis v-if="submitting"/>
						</MkButton>
					</div>
				</template>
			</div>
		</form>
	</div>
</PageWithAnimBg>
</template>

<script lang="ts" setup>
import { ref } from 'vue';
import MkButton from '@/components/MkButton.vue';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { login } from '@/accounts.js';
import { resolveSignupErrorText } from '@/utility/signup-helpers.js';

const submitting = ref(false);
const errorMessage = ref<string | null>(null);

const props = defineProps<{
	code: string;
}>();

function submit() {
	if (submitting.value) return;
	submitting.value = true;
	errorMessage.value = null;

	misskeyApi('signup-pending', {
		code: props.code,
	}).then(async res => {
		if (res.pendingApproval) {
			submitting.value = false;
			await os.alert({
				type: 'success',
				title: i18n.ts._signup.almostThere,
				text: i18n.ts._signup.approvalPending,
			});
			window.location.href = '/';
			return;
		}
		return login(res.i, '/');
	}).catch((err) => {
		submitting.value = false;
		errorMessage.value = resolveSignupErrorText(
			err?.code,
			i18n.ts._signup._errors,
			i18n.ts.emailVerificationFailedError,
		);
	});
}
</script>

<style lang="scss" module>
.formContainer {
	min-height: 100svh;
	padding: 32px 32px 64px 32px;
	box-sizing: border-box;
	display: grid;
	place-content: center;
}

.form {
	position: relative;
	z-index: 10;
	border-radius: var(--MI-radius);
	box-shadow: 0 8px 16px rgba(0, 0, 0, 0.1);
	overflow: clip;
	max-width: 500px;
}

.banner {
	padding: 16px;
	text-align: center;
	font-size: 26px;
	background-color: var(--MI_THEME-accentedBg);
	color: var(--MI_THEME-accent);
}

.errorText {
	text-align: center;
	color: var(--MI_THEME-error);
}
</style>
