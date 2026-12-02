<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div>
	<div v-if="loadError" :class="$style.errorBox">
		<div :class="$style.errorText">{{ i18n.ts._signup.captchaLoadFailed }}</div>
		<MkButton type="button" inline rounded @click="retryLoad"><i class="ti ti-refresh"></i> {{ i18n.ts.retry }}</MkButton>
	</div>
	<span v-else-if="!available">{{ i18n.ts.loading }}<MkEllipsis/></span>
	<div v-if="!loadError && props.provider == 'mcaptcha'">
		<iframe
			v-if="mCaptchaIframeUrl != null"
			ref="mCaptchaIframe"
			:src="mCaptchaIframeUrl"
			style="border: none; max-width: 320px; width: 100%; height: 100%; max-height: 80px;"
		></iframe>
	</div>
	<div v-else-if="!loadError && props.provider == 'testcaptcha'" style="background: #eee; border: solid 1px #888; padding: 8px; color: #000; max-width: 320px; display: flex; gap: 10px; align-items: center; box-shadow: 2px 2px 6px #0004; border-radius: 4px;">
		<img src="/client-assets/testcaptcha.png" style="width: 60px; height: 60px; "/>
		<div v-if="testcaptchaPassed">
			<div style="color: green;">Test captcha passed!</div>
		</div>
		<div v-else>
			<div style="font-size: 13px; margin-bottom: 4px;">Type "ai-chan-kawaii" to pass captcha</div>
			<input v-model="testcaptchaInput" data-testid="testcaptcha-input"/>
			<button type="button" data-testid="testcaptcha-submit" @click="testcaptchaSubmit">Submit</button>
		</div>
	</div>
	<div v-else-if="!loadError" ref="captchaEl"></div>
</div>
</template>

<script lang="ts" setup>
import { ref, useTemplateRef, computed, onMounted, onBeforeUnmount, watch, onUnmounted, nextTick } from 'vue';
import type Reciever_typeReferenceOnly from '@mcaptcha/core-glue';
import { store } from '@/store.js';
import { i18n } from '@/i18n.js';
import MkButton from '@/components/MkButton.vue';

export type Captcha = {
	render(container: string | Node, options: {
		readonly [_ in 'sitekey' | 'theme' | 'type' | 'size' | 'tabindex' | 'callback' | 'expired' | 'expired-callback' | 'error-callback' | 'endpoint']?: unknown;
	}): string;
	remove(id: string): void;
	execute(id: string): void;
	reset(id?: string): void;
	getResponse(id: string): string;
};

export type CaptchaProvider = 'hcaptcha' | 'recaptcha' | 'turnstile' | 'mcaptcha' | 'testcaptcha';

type CaptchaContainer = {
	readonly [_ in CaptchaProvider]?: Captcha;
};

declare global {
	// eslint-disable-next-line @typescript-eslint/no-empty-object-type
	interface Window extends CaptchaContainer { }
}

const props = defineProps<{
	provider: CaptchaProvider;
	sitekey: string | null;
	secretKey?: string | null;
	instanceUrl?: string | null;
	modelValue?: string | null;
}>();

const emit = defineEmits<{
	(ev: 'update:modelValue', v: string | null): void;
}>();

const available = ref(false);
const loadError = ref(false);
let loadTimer: number | null = null;
let renderTimer: number | null = null;
let activeScriptEl: HTMLScriptElement | null = null;

function clearTimers() {
	if (loadTimer != null) {
		window.clearTimeout(loadTimer);
		loadTimer = null;
	}
	if (renderTimer != null) {
		window.clearTimeout(renderTimer);
		renderTimer = null;
	}
}

function onScriptLoad() {
	clearTimers();
	loadError.value = false;
	available.value = true;
}

function onScriptError() {
	clearTimers();
	available.value = false;
	loadError.value = true;
}

function detachScriptListeners() {
	if (activeScriptEl) {
		activeScriptEl.removeEventListener('load', onScriptLoad);
		activeScriptEl.removeEventListener('error', onScriptError);
		activeScriptEl = null;
	}
}

function ensureScriptLoaded() {
	if ((window as any)[variable.value] || props.provider === 'mcaptcha' || props.provider === 'testcaptcha') {
		loadError.value = false;
		available.value = true;
		return;
	}
	if (src.value === null) return;

	loadError.value = false;
	available.value = false;
	detachScriptListeners();
	clearTimers();

	let script = window.document.getElementById(scriptId.value) as HTMLScriptElement | null;
	if (!script) {
		script = Object.assign(window.document.createElement('script'), {
			async: true,
			id: scriptId.value,
			src: src.value,
		});
		window.document.head.appendChild(script);
	}
	activeScriptEl = script;
	script.addEventListener('load', onScriptLoad);
	script.addEventListener('error', onScriptError);
	loadTimer = window.setTimeout(() => {
		if (!available.value) {
			loadError.value = true;
		}
	}, 15000);
}

function retryLoad() {
	const existing = window.document.getElementById(scriptId.value);
	if (existing) {
		existing.remove();
	}
	ensureScriptLoaded();
}

const captchaEl = useTemplateRef('captchaEl');
const captchaWidgetId = ref<string | undefined>(undefined);

let mCaptchaReciever: Reciever_typeReferenceOnly | null = null;
const mCaptchaIframe = useTemplateRef('mCaptchaIframe');
const mCaptchaRemoveState = ref(false);
const mCaptchaIframeUrl = computed(() => {
	if (props.provider === 'mcaptcha' && !mCaptchaRemoveState.value && props.instanceUrl && props.sitekey) {
		const url = new URL('/widget', props.instanceUrl);
		url.searchParams.set('sitekey', props.sitekey);
		return url.toString();
	}
	return null;
});

const testcaptchaInput = ref('');
const testcaptchaPassed = ref(false);

const variable = computed(() => {
	switch (props.provider) {
		case 'hcaptcha': return 'hcaptcha';
		case 'recaptcha': return 'grecaptcha';
		case 'turnstile': return 'turnstile';
		case 'mcaptcha': return 'mcaptcha';
		case 'testcaptcha': return 'testcaptcha';
	}
});

const src = computed(() => {
	switch (props.provider) {
		case 'hcaptcha': return 'https://js.hcaptcha.com/1/api.js?render=explicit&recaptchacompat=off';
		case 'recaptcha': return 'https://www.recaptcha.net/recaptcha/api.js?render=explicit';
		case 'turnstile': return 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
		case 'mcaptcha': return null;
		case 'testcaptcha': return null;
	}
});

const scriptId = computed(() => `script-${props.provider}`);

const captcha = computed<Captcha>(() => (window as any)[variable.value] ?? {} as unknown as Captcha);

watch(() => [props.instanceUrl, props.sitekey, props.secretKey], async () => {
	if (available.value) {
		callback(undefined);
		clearWidget();
		await requestRender();
	}
});

ensureScriptLoaded();

function reset() {
	callback(undefined);

	if (captcha.value.reset && captchaWidgetId.value !== undefined) {
		try {
			captcha.value.reset(captchaWidgetId.value);
		} catch (error: unknown) {
			if (_DEV_) console.warn(error);
		}
	}

	testcaptchaPassed.value = false;
	testcaptchaInput.value = '';

	if (mCaptchaReciever != null) {
		mCaptchaReciever.destroy();
		mCaptchaReciever = null;
	}

	if (props.provider === 'mcaptcha') {
		mCaptchaRemoveState.value = true;
		nextTick(() => {
			requestRender();
		});
	}
}

function remove() {
	if (captcha.value.remove && captchaWidgetId.value) {
		try {
			if (_DEV_) console.log('remove', props.provider, captchaWidgetId.value);
			captcha.value.remove(captchaWidgetId.value);
		} catch (error: unknown) {
			if (_DEV_) console.warn(error);
		}
	}

	if (props.provider === 'mcaptcha') {
		mCaptchaRemoveState.value = true;
	}
}

async function requestRender() {
	if (captcha.value.render && captchaEl.value instanceof Element && props.sitekey) {
		const elem = window.document.createElement('div');
		captchaEl.value.appendChild(elem);

		captchaWidgetId.value = captcha.value.render(elem, {
			sitekey: props.sitekey,
			theme: store.s.darkMode ? 'dark' : 'light',
			callback: callback,
			'expired-callback': () => callback(undefined),
			'error-callback': () => callback(undefined),
		});
	} else if (props.provider === 'mcaptcha' && props.instanceUrl && props.sitekey) {
		const { default: Reciever } = await import('@mcaptcha/core-glue');
		mCaptchaReciever = new Reciever({
			siteKey: {
				key: props.sitekey,
				instanceUrl: new URL(props.instanceUrl),
			},
		}, (token: string) => {
			callback(token);
		});
		mCaptchaReciever.listen();
		mCaptchaRemoveState.value = false;
	} else if (!loadError.value) {
		renderTimer = window.setTimeout(requestRender, 50);
	}
}

function clearWidget() {
	reset();
	remove();

	if (captchaEl.value) {
		captchaEl.value.innerHTML = '';
	}
}

function callback(response?: string) {
	emit('update:modelValue', typeof response === 'string' ? response : null);
}

function onReceivedMessage(message: MessageEvent) {
	if (message.data.token) {
		if (props.instanceUrl && new URL(message.origin).host === new URL(props.instanceUrl).host) {
			callback(message.data.token);
		}
	}
}

function testcaptchaSubmit() {
	testcaptchaPassed.value = testcaptchaInput.value === 'ai-chan-kawaii';
	callback(testcaptchaPassed.value ? 'testcaptcha-passed' : undefined);
	if (!testcaptchaPassed.value) testcaptchaInput.value = '';
}

onMounted(() => {
	window.addEventListener('message', onReceivedMessage);
	if (available.value) {
		requestRender();
	} else {
		watch(available, (isAvailable) => {
			if (isAvailable) requestRender();
		});
	}
});

onUnmounted(() => {
	window.removeEventListener('message', onReceivedMessage);
});

onBeforeUnmount(() => {
	clearTimers();
	detachScriptListeners();
	clearWidget();
});

defineExpose({
	reset,
});

</script>

<style lang="scss" module>
.errorBox {
	display: flex;
	flex-direction: column;
	gap: 8px;
	align-items: flex-start;
	padding: 12px;
	border-radius: var(--MI-radius);
	background: var(--MI_THEME-infoWarnBg);
	color: var(--MI_THEME-infoWarnFg);
	font-size: 0.9em;
}

.errorText {
	line-height: 1.4;
}
</style>
