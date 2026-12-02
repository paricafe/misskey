<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div>
	<div :class="$style.banner">
		<i class="ti ti-user-edit"></i>
	</div>
	<div class="_spacer" style="--MI_SPACER-min: 20px; --MI_SPACER-max: 32px;">
		<form class="_gaps_m" autocomplete="new-password" @submit.prevent="onSubmit">
			<MkInput v-if="instance.disableRegistration" v-model="invitationCode" type="text" :spellcheck="false" autocapitalize="none" required data-testid="signup-invitation-code">
				<template #label>{{ i18n.ts.invitationCode }}</template>
				<template #prefix><i class="ti ti-key"></i></template>
			</MkInput>
			<MkInput v-model="username" type="text" pattern="^[a-zA-Z0-9_]{1,20}$" :spellcheck="false" autocapitalize="none" autocomplete="username" required data-testid="signup-username" @update:modelValue="onChangeUsername">
				<template #label>{{ i18n.ts.username }} <div v-tooltip:dialog="i18n.ts.usernameInfo" class="_button _help"><i class="ti ti-help-circle"></i></div></template>
				<template #prefix>@</template>
				<template #suffix>@{{ host }}</template>
				<template #caption>
					<div><i class="ti ti-alert-triangle ti-fw"></i> {{ i18n.ts.cannotBeChangedLater }}</div>
					<span v-if="usernameState === 'wait'" style="color:#999"><MkLoading :em="true"/> {{ i18n.ts.checking }}</span>
					<span v-else-if="usernameState === 'ok'" style="color: var(--MI_THEME-success)"><i class="ti ti-check ti-fw"></i> {{ i18n.ts.available }}</span>
					<span v-else-if="usernameState === 'unavailable'" style="color: var(--MI_THEME-error)"><i class="ti ti-alert-triangle ti-fw"></i> {{ i18n.ts.unavailable }}</span>
					<span v-else-if="usernameState === 'error'" style="color: var(--MI_THEME-error)"><i class="ti ti-alert-triangle ti-fw"></i> {{ i18n.ts.error }}</span>
					<span v-else-if="usernameState === 'invalid-format'" style="color: var(--MI_THEME-error)"><i class="ti ti-alert-triangle ti-fw"></i> {{ i18n.ts.usernameInvalidFormat }}</span>
					<span v-else-if="usernameState === 'min-range'" style="color: var(--MI_THEME-error)"><i class="ti ti-alert-triangle ti-fw"></i> {{ i18n.ts.tooShort }}</span>
					<span v-else-if="usernameState === 'max-range'" style="color: var(--MI_THEME-error)"><i class="ti ti-alert-triangle ti-fw"></i> {{ i18n.ts.tooLong }}</span>
				</template>
			</MkInput>
			<MkInput
				v-if="showEmailInput"
				v-model="email"
				:debounce="true"
				type="email"
				:spellcheck="false"
				autocapitalize="none"
				autocomplete="email"
				:required="instance.emailRequiredForSignup"
				data-testid="signup-email"
				@change="onInputEmail"
				@update:modelValue="onChangeEmail"
			>
				<template #label>
					{{ i18n.ts.emailAddress }}
					<span v-if="!instance.emailRequiredForSignup" :class="$style.optionalLabel">({{ i18n.ts.optional }})</span>
					<div v-tooltip:dialog="instance.emailRequiredForSignup ? i18n.ts._signup.emailAddressInfo : i18n.ts._signup.emailAddressOptionalInfo" class="_button _help"><i class="ti ti-help-circle"></i></div>
				</template>
				<template #prefix><i class="ti ti-mail"></i></template>
				<template #caption>
					<span v-if="emailState === 'wait'" style="color:#999"><MkLoading :em="true"/> {{ i18n.ts.checking }}</span>
					<span v-else-if="emailState === 'ok'" style="color: var(--MI_THEME-success)"><i class="ti ti-check ti-fw"></i> {{ i18n.ts.available }}</span>
					<span v-else-if="emailState === 'unavailable:used'" style="color: var(--MI_THEME-error)"><i class="ti ti-alert-triangle ti-fw"></i> {{ i18n.ts._emailUnavailable.used }}</span>
					<span v-else-if="emailState === 'unavailable:format'" style="color: var(--MI_THEME-error)"><i class="ti ti-alert-triangle ti-fw"></i> {{ i18n.ts._emailUnavailable.format }}</span>
					<span v-else-if="emailState === 'unavailable:disposable'" style="color: var(--MI_THEME-error)"><i class="ti ti-alert-triangle ti-fw"></i> {{ i18n.ts._emailUnavailable.disposable }}</span>
					<span v-else-if="emailState === 'unavailable:banned'" style="color: var(--MI_THEME-error)"><i class="ti ti-alert-triangle ti-fw"></i> {{ i18n.ts._emailUnavailable.banned }}</span>
					<span v-else-if="emailState === 'unavailable:mx'" style="color: var(--MI_THEME-error)"><i class="ti ti-alert-triangle ti-fw"></i> {{ i18n.ts._emailUnavailable.mx }}</span>
					<span v-else-if="emailState === 'unavailable:smtp'" style="color: var(--MI_THEME-error)"><i class="ti ti-alert-triangle ti-fw"></i> {{ i18n.ts._emailUnavailable.smtp }}</span>
					<span v-else-if="emailState === 'unavailable'" style="color: var(--MI_THEME-error)"><i class="ti ti-alert-triangle ti-fw"></i> {{ i18n.ts.unavailable }}</span>
					<span v-else-if="emailState === 'error'" style="color: var(--MI_THEME-error)"><i class="ti ti-alert-triangle ti-fw"></i> {{ i18n.ts.error }}</span>
				</template>
			</MkInput>
			<MkInput v-model="password" type="password" autocomplete="new-password" :withPasswordToggle="true" required data-testid="signup-password" @update:modelValue="onChangePassword">
				<template #label>{{ i18n.ts.password }}</template>
				<template #prefix><i class="ti ti-lock"></i></template>
				<template #caption>
					<div v-if="passwordStrength == 'low'" style="color: var(--MI_THEME-error)"><i class="ti ti-alert-triangle ti-fw"></i> {{ i18n.ts.weakPassword }}</div>
					<div v-if="passwordStrength == 'low'" :class="$style.passwordGuidance">{{ i18n.ts._signup.passwordGuidance }}</div>
					<span v-if="passwordStrength == 'medium'" style="color: var(--MI_THEME-warn)"><i class="ti ti-check ti-fw"></i> {{ i18n.ts.normalPassword }}</span>
					<span v-if="passwordStrength == 'high'" style="color: var(--MI_THEME-success)"><i class="ti ti-check ti-fw"></i> {{ i18n.ts.strongPassword }}</span>
				</template>
			</MkInput>
			<MkInput v-model="retypedPassword" type="password" autocomplete="new-password" :withPasswordToggle="true" required data-testid="signup-password-retype">
				<template #label>{{ i18n.ts.password }} ({{ i18n.ts.retype }})</template>
				<template #prefix><i class="ti ti-lock"></i></template>
				<template #caption>
					<span v-if="passwordRetypeState == 'match'" style="color: var(--MI_THEME-success)"><i class="ti ti-check ti-fw"></i> {{ i18n.ts.passwordMatched }}</span>
					<span v-if="passwordRetypeState == 'not-match'" style="color: var(--MI_THEME-error)"><i class="ti ti-alert-triangle ti-fw"></i> {{ i18n.ts.passwordNotMatched }}</span>
				</template>
			</MkInput>
			<MkTextarea v-if="instance.approvalRequiredForSignup" v-model="reason" type="text" :maxlength="1000" :spellcheck="false" required data-cy-signup-reason>
				<template #label>{{ i18n.ts.registerReason }} <div v-tooltip:dialog="i18n.ts._signup.reasonInfo" class="_button _help"><i class="ti ti-help-circle"></i></div></template>
				<template #prefix><i class="ti ti-chalkboard"></i></template>
				<template #caption>
					<span :style="reason.length > 1000 ? 'color: var(--MI_THEME-error)' : undefined">
						{{ reason.length }} / 1000
						<template v-if="reason.length > 1000"> · {{ i18n.ts._signup.reasonTooLong }}</template>
					</span>
				</template>
			</MkTextarea>
			<MkCaptcha v-if="instance.enableHcaptcha" ref="hcaptcha" v-model="hCaptchaResponse" :class="$style.captcha" provider="hcaptcha" :sitekey="instance.hcaptchaSiteKey"/>
			<MkCaptcha v-if="instance.enableMcaptcha" ref="mcaptcha" v-model="mCaptchaResponse" :class="$style.captcha" provider="mcaptcha" :sitekey="instance.mcaptchaSiteKey" :instanceUrl="instance.mcaptchaInstanceUrl"/>
			<MkCaptcha v-if="instance.enableRecaptcha" ref="recaptcha" v-model="reCaptchaResponse" :class="$style.captcha" provider="recaptcha" :sitekey="instance.recaptchaSiteKey"/>
			<MkCaptcha v-if="instance.enableTurnstile" ref="turnstile" v-model="turnstileResponse" :class="$style.captcha" provider="turnstile" :sitekey="instance.turnstileSiteKey"/>
			<MkCaptcha v-if="instance.enableTestcaptcha" ref="testcaptcha" v-model="testcaptchaResponse" :class="$style.captcha" provider="testcaptcha" :sitekey="null"/>
			<div v-if="shouldDisableSubmitting && !submitting && submitBlockReason" :class="$style.blockHint">
				<i class="ti ti-info-circle ti-fw"></i> {{ submitBlockReason }}
			</div>
			<div class="_buttonsCenter">
				<MkButton v-if="showBackToRules" type="button" inline rounded @click="emit('back')">
					<i class="ti ti-arrow-left"></i> {{ i18n.ts._signup.backToRules }}
				</MkButton>
				<MkButton type="submit" :disabled="shouldDisableSubmitting" large gradate rounded data-testid="signup-submit">
					<template v-if="submitting">
						<MkLoading :em="true" :colored="false"/>
					</template>
					<template v-else>{{ i18n.ts.start }}</template>
				</MkButton>
			</div>
		</form>
	</div>
</div>
</template>

<script lang="ts" setup>
import { ref, computed, watch, onBeforeUnmount } from 'vue';
import { toUnicode } from 'punycode.js';
import * as Misskey from 'misskey-js';
import * as config from '@@/js/config.js';
import MkButton from './MkButton.vue';
import MkInput from './MkInput.vue';
import MkTextarea from './MkTextarea.vue';
import type { Captcha } from '@/components/MkCaptcha.vue';
import MkCaptcha from '@/components/MkCaptcha.vue';
import * as os from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { instance } from '@/instance.js';
import { i18n } from '@/i18n.js';
import { login } from '@/accounts.js';
import {
	getFirstSignupMissingReason,
	getPasswordRetypeState,
	resolveSignupErrorText,
} from '@/utility/signup-helpers.js';

const props = withDefaults(defineProps<{
	autoSet?: boolean;
	initialInvitationCode?: string;
	showBackToRules?: boolean;
}>(), {
	autoSet: false,
	initialInvitationCode: '',
	showBackToRules: false,
});

const emit = defineEmits<{
	(ev: 'signup', user: Misskey.entities.SignupResponse): void;
	(ev: 'signupEmailPending'): void;
	(ev: 'approvalPending'): void;
	(ev: 'back'): void;
}>();

const host = toUnicode(config.host);

const hcaptcha = ref<Captcha | undefined>();
const mcaptcha = ref<Captcha | undefined>();
const recaptcha = ref<Captcha | undefined>();
const turnstile = ref<Captcha | undefined>();
const testcaptcha = ref<Captcha | undefined>();

const username = ref<string>('');
const password = ref<string>('');
const retypedPassword = ref<string>('');
const invitationCode = ref<string>('');
watch(() => props.initialInvitationCode, (val) => {
	if (val && invitationCode.value === '') {
		invitationCode.value = val;
	}
}, { immediate: true });
const reason = ref<string>('');
const email = ref('');
const usernameState = ref<null | 'wait' | 'ok' | 'unavailable' | 'error' | 'invalid-format' | 'min-range' | 'max-range'>(null);
const emailState = ref<null | 'wait' | 'ok' | 'unavailable:used' | 'unavailable:format' | 'unavailable:disposable' | 'unavailable:banned' | 'unavailable:mx' | 'unavailable:smtp' | 'unavailable' | 'error'>(null);
const passwordStrength = ref<'' | 'low' | 'medium' | 'high'>('');
const submitting = ref<boolean>(false);
const hCaptchaResponse = ref<string | null>(null);
const mCaptchaResponse = ref<string | null>(null);
const reCaptchaResponse = ref<string | null>(null);
const turnstileResponse = ref<string | null>(null);
const testcaptchaResponse = ref<string | null>(null);
let usernameAbortController: AbortController | null = null;
let usernameDebounceTimer: number | null = null;
let emailAbortController: AbortController | null = null;

const showEmailInput = computed(() =>
	instance.emailRequiredForSignup || (instance.approvalRequiredForSignup && instance.enableEmail),
);

const passwordRetypeState = computed(() => getPasswordRetypeState(password.value, retypedPassword.value));

const missingReasonKey = computed(() => getFirstSignupMissingReason({
	disableRegistration: instance.disableRegistration,
	invitationCode: invitationCode.value,
	usernameState: usernameState.value,
	showEmailInput: showEmailInput.value,
	emailRequiredForSignup: instance.emailRequiredForSignup,
	email: email.value,
	emailState: emailState.value,
	password: password.value,
	retypedPassword: retypedPassword.value,
	approvalRequiredForSignup: instance.approvalRequiredForSignup,
	reason: reason.value,
	enableHcaptcha: instance.enableHcaptcha,
	hCaptchaResponse: hCaptchaResponse.value,
	enableMcaptcha: instance.enableMcaptcha,
	mCaptchaResponse: mCaptchaResponse.value,
	enableRecaptcha: instance.enableRecaptcha,
	reCaptchaResponse: reCaptchaResponse.value,
	enableTurnstile: instance.enableTurnstile,
	turnstileResponse: turnstileResponse.value,
	enableTestcaptcha: instance.enableTestcaptcha,
	testcaptchaResponse: testcaptchaResponse.value,
}));

const submitBlockReason = computed<string | null>(() => {
	const key = missingReasonKey.value;
	return key ? i18n.ts._signup._missing[key] : null;
});

const shouldDisableSubmitting = computed((): boolean => submitting.value || missingReasonKey.value !== null);

function getPasswordStrength(source: string): number {
	let strength = 0;
	let power = 0.018;

	if (/[a-zA-Z]/.test(source) && /[0-9]/.test(source)) {
		power += 0.020;
	}

	if (/[a-z]/.test(source) && /[A-Z]/.test(source)) {
		power += 0.015;
	}

	if (/[!\x22\#$%&@'()*+,-./_]/.test(source)) {
		power += 0.02;
	}

	strength = power * source.length;

	return Math.max(0, Math.min(1, strength));
}

function onChangeUsername(): void {
	if (usernameDebounceTimer != null) {
		window.clearTimeout(usernameDebounceTimer);
		usernameDebounceTimer = null;
	}
	usernameAbortController?.abort();
	usernameAbortController = null;

	if (username.value === '') {
		usernameState.value = null;
		return;
	}

	const err =
		!username.value.match(/^[a-zA-Z0-9_]+$/) ? 'invalid-format' :
		username.value.length < 1 ? 'min-range' :
		username.value.length > 20 ? 'max-range' :
		null;

	if (err) {
		usernameState.value = err;
		return;
	}

	usernameState.value = 'wait';
	const pendingUsername = username.value;
	usernameDebounceTimer = window.setTimeout(() => {
		usernameDebounceTimer = null;
		const abortController = new AbortController();
		usernameAbortController = abortController;

		misskeyApi('username/available', {
			username: pendingUsername,
		}, undefined, abortController.signal).then(result => {
			if (abortController.signal.aborted) return;
			usernameState.value = result.available ? 'ok' : 'unavailable';
		}).catch((apiErr) => {
			if (abortController.signal.aborted) return;
			if (apiErr.name !== 'AbortError') {
				usernameState.value = 'error';
			}
		});
	}, 250);
}

function onInputEmail(ev: Event): void {
	const rawValue = (ev.target as HTMLInputElement).value;
	if (rawValue === email.value) {
		if (emailState.value === null && rawValue !== '') onChangeEmail();
		return;
	}

	emailAbortController?.abort();
	emailAbortController = null;
	emailState.value = rawValue.trim() === '' ? null : 'wait';
}

function onChangeEmail(): void {
	emailAbortController?.abort();
	emailAbortController = null;

	if (email.value === '') {
		emailState.value = null;
		return;
	}

	emailState.value = 'wait';
	const abortController = new AbortController();
	emailAbortController = abortController;

	misskeyApi('email-address/available', {
		emailAddress: email.value,
	}, undefined, abortController.signal).then(result => {
		if (abortController.signal.aborted) return;
		emailState.value = result.available ? 'ok' :
			result.reason === 'used' ? 'unavailable:used' :
			result.reason === 'format' ? 'unavailable:format' :
			result.reason === 'disposable' ? 'unavailable:disposable' :
			result.reason === 'banned' ? 'unavailable:banned' :
			result.reason === 'mx' ? 'unavailable:mx' :
			result.reason === 'smtp' ? 'unavailable:smtp' :
			'unavailable';
	}).catch((err) => {
		if (abortController.signal.aborted) return;
		if (err.name !== 'AbortError') {
			emailState.value = 'error';
		}
	});
}

function onChangePassword(): void {
	if (password.value === '') {
		passwordStrength.value = '';
		return;
	}

	const strength = getPasswordStrength(password.value);
	passwordStrength.value = strength > 0.7 ? 'high' : strength > 0.3 ? 'medium' : 'low';
}

async function onSubmit(): Promise<void> {
	if (submitting.value) return;
	if (shouldDisableSubmitting.value) return;
	if (password.value === '' || password.value !== retypedPassword.value) return;
	submitting.value = true;

	const trimmedInvitationCode = invitationCode.value.trim();
	const trimmedEmail = email.value.trim();

	const signupPayload: Misskey.entities.SignupRequest = {
		username: username.value,
		password: password.value,
		...(trimmedEmail !== '' ? { emailAddress: trimmedEmail } : {}),
		invitationCode: trimmedInvitationCode,
		reason: reason.value,
		'hcaptcha-response': hCaptchaResponse.value,
		'm-captcha-response': mCaptchaResponse.value,
		'g-recaptcha-response': reCaptchaResponse.value,
		'turnstile-response': turnstileResponse.value,
		'testcaptcha-response': testcaptchaResponse.value,
	};

	const res = await window.fetch(`${config.apiUrl}/signup`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
		},
		body: JSON.stringify(signupPayload),
	}).catch(() => null);

	if (res && res.ok) {
		if (instance.approvalRequiredForSignup && !instance.emailRequiredForSignup) {
			os.alert({
				type: 'success',
				title: i18n.ts._signup.almostThere,
				text: i18n.ts._signup.approvalPending,
			});
			emit('approvalPending');
		} else if (res.status === 204 || instance.emailRequiredForSignup) {
			os.alert({
				type: 'success',
				title: i18n.ts._signup.almostThere,
				text: i18n.tsx._signup.emailSent({ email: trimmedEmail }),
			});
			emit('signupEmailPending');
		} else {
			const resJson = (await res.json()) as Misskey.entities.SignupResponse;
			if (_DEV_) console.log(resJson);

			emit('signup', resJson);

			if (props.autoSet) {
				await login(resJson.token);
			}
		}
	} else {
		const errBody = res ? await res.json().catch(() => null) : null;
		onSignupApiError(errBody?.error?.code);
	}

	submitting.value = false;
}

function onSignupApiError(errorCode?: string) {
	submitting.value = false;
	hcaptcha.value?.reset?.();
	mcaptcha.value?.reset?.();
	recaptcha.value?.reset?.();
	turnstile.value?.reset?.();
	testcaptcha.value?.reset?.();

	os.alert({
		type: 'error',
		text: resolveSignupErrorText(errorCode, i18n.ts._signup._errors, i18n.ts.somethingHappened),
	});
}

onBeforeUnmount(() => {
	if (usernameDebounceTimer != null) {
		window.clearTimeout(usernameDebounceTimer);
		usernameDebounceTimer = null;
	}
	usernameAbortController?.abort();
	emailAbortController?.abort();
});
</script>

<style lang="scss" module>
.banner {
	padding: 16px;
	text-align: center;
	font-size: 26px;
	background-color: var(--MI_THEME-accentedBg);
	color: var(--MI_THEME-accent);
}

.optionalLabel {
	margin-left: 4px;
	opacity: 0.7;
	font-size: 0.9em;
}

.passwordGuidance {
	margin-top: 4px;
	font-size: 0.9em;
	opacity: 0.85;
}

.blockHint {
	text-align: center;
	font-size: 0.85em;
	color: var(--MI_THEME-fg);
	opacity: 0.75;
}

.captcha {
	margin: 16px 0;
}
</style>
