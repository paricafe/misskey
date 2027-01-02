<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkButton
	v-if="supported && !pushRegistrationInServer"
	type="button"
	primary
	:gradate="gradate"
	:rounded="rounded"
	:inline="inline"
	:autofocus="autofocus"
	:wait="wait"
	:full="full"
	@click="subscribe"
>
	{{ i18n.ts.subscribePushNotification }}
</MkButton>
<MkButton
	v-else-if="!showOnlyToRegister && ($i ? pushRegistrationInServer : pushSubscription)"
	type="button"
	:primary="false"
	:gradate="gradate"
	:rounded="rounded"
	:inline="inline"
	:autofocus="autofocus"
	:wait="wait"
	:full="full"
	@click="unsubscribe"
>
	{{ i18n.ts.unsubscribePushNotification }}
</MkButton>
<MkButton v-else-if="$i && pushRegistrationInServer" disabled :rounded="rounded" :inline="inline" :wait="wait" :full="full">
	{{ i18n.ts.pushNotificationAlreadySubscribed }}
</MkButton>
<MkButton v-else-if="!supported" disabled :rounded="rounded" :inline="inline" :wait="wait" :full="full">
	{{ i18n.ts.pushNotificationNotSupported }}
</MkButton>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { instanceName } from '@@/js/config.js';
import { $i } from '@/i.js';
import MkButton from '@/components/MkButton.vue';
import { instance } from '@/instance.js';
import { apiWithDialog, promiseDialog, alert } from '@/os.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import { getAccounts } from '@/accounts.js';
import { encodePushSubscriptionKey } from '@/utility/encode-push-subscription-key.js';

defineProps<{
	primary?: boolean;
	gradate?: boolean;
	rounded?: boolean;
	inline?: boolean;
	link?: boolean;
	to?: string;
	autofocus?: boolean;
	wait?: boolean;
	danger?: boolean;
	full?: boolean;
	showOnlyToRegister?: boolean;
}>();

const registration = ref<ServiceWorkerRegistration | undefined>();
const supported = ref(false);
const pushSubscription = ref<PushSubscription | null>(null);
const pushRegistrationInServer = ref<{ state?: string; key?: string; userId: string; endpoint: string; sendReadMessage: boolean; } | undefined>();

async function subscribe() {
	if (!registration.value?.pushManager || !supported.value || !instance.swPublickey) return;

	if ('Notification' in window) {
		let permission = Notification.permission;

		if (Notification.permission === 'default') {
			permission = await promiseDialog(Notification.requestPermission(), null, null, i18n.ts.pleaseAllowPushNotification);
		}

		if (permission !== 'granted') {
			alert({
				type: 'error',
				title: i18n.ts.browserPushNotificationDisabled,
				text: i18n.tsx.browserPushNotificationDisabledDescription({ serverName: instanceName }),
			});
			return;
		}
	}

	await promiseDialog(registration.value.pushManager.subscribe({
		userVisibleOnly: true,
		applicationServerKey: urlBase64ToUint8Array(instance.swPublickey),
	})
		.then(async subscription => {
			pushSubscription.value = subscription;

			pushRegistrationInServer.value = await misskeyApi('sw/register', {
				endpoint: subscription.endpoint,
				auth: encodePushSubscriptionKey(subscription.getKey('auth')),
				publickey: encodePushSubscriptionKey(subscription.getKey('p256dh')),
			});
		}, async err => {
			if (err?.name === 'NotAllowedError') {
				console.info('User denied the notification permission request.');
				return;
			}

			await unsubscribe();
		}), null, null);
}

async function unsubscribe() {
	if (!pushSubscription.value) return;

	const params = {
		endpoint: pushSubscription.value.endpoint,
		auth: encodePushSubscriptionKey(pushSubscription.value.getKey('auth')),
		publickey: encodePushSubscriptionKey(pushSubscription.value.getKey('p256dh')),
	};
	const accounts = await getAccounts();

	pushRegistrationInServer.value = undefined;

	if ($i && accounts.length >= 2) {
		apiWithDialog('sw/unregister', params, $i.token);
	} else {
		pushSubscription.value.unsubscribe();
		apiWithDialog('sw/unregister', params, null);
		pushSubscription.value = null;
	}
}

function urlBase64ToUint8Array(base64String: string): BufferSource {
	const padding = '='.repeat((4 - base64String.length % 4) % 4);
	const base64 = (base64String + padding)
		.replace(/-/g, '+')
		.replace(/_/g, '/');

	const rawData = window.atob(base64);
	const outputArray = new Uint8Array(rawData.length);

	for (let i = 0; i < rawData.length; ++i) {
		outputArray[i] = rawData.charCodeAt(i);
	}
	return outputArray;
}

if (navigator.serviceWorker != null && 'PushManager' in window) {
	navigator.serviceWorker.ready.then(async swr => {
		if (swr?.pushManager == null) return;
		registration.value = swr;

		pushSubscription.value = await swr.pushManager.getSubscription();

		if (instance.swPublickey && $i && $i.token) {
			supported.value = true;

			if (pushSubscription.value) {
				const res = await misskeyApi('sw/show-registration', {
					endpoint: pushSubscription.value.endpoint,
				});

				if (res) {
					pushRegistrationInServer.value = res;
				}
			}
		}
	});
}

defineExpose({
	pushRegistrationInServer: pushRegistrationInServer,
});
</script>
