<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithAnimBg>
	<div :class="$style.formContainer">
		<div :class="$style.form" class="_panel">
			<div style="overflow-x: clip;">
				<Transition
					mode="out-in"
					:enterActiveClass="$style.transition_x_enterActive"
					:leaveActiveClass="$style.transition_x_leaveActive"
					:enterFromClass="$style.transition_x_enterFrom"
					:leaveToClass="$style.transition_x_leaveTo"
				>
					<KeepAlive>
						<XServerRules v-if="!isAcceptedServerRule" @done="isAcceptedServerRule = true" @cancel="goHome"/>
						<XSignup
							v-else
							:initialInvitationCode="initialInvitationCode"
							:showBackToRules="true"
							@back="isAcceptedServerRule = false"
							@signup="onSignup"
							@signupEmailPending="onPendingDone"
							@approvalPending="onPendingDone"
						/>
					</KeepAlive>
				</Transition>
			</div>
			<div v-if="pendingCompleted" :class="$style.footerLinks">
				<MkButton rounded primary gradate link to="/" linkBehavior="browser">{{ i18n.ts._signup.backToHome }}</MkButton>
			</div>
			<div v-else :class="$style.footerLinks">
				<MkA to="/" behavior="browser" class="_link">{{ i18n.ts._signup.backToHome }}</MkA>
				<button type="button" class="_textButton" @click="openSignin">{{ i18n.ts.login }}</button>
			</div>
		</div>
	</div>
</PageWithAnimBg>
</template>

<script lang="ts" setup>
import { ref } from 'vue';
import * as Misskey from 'misskey-js';
import XSignup from '@/components/MkSignupDialog.form.vue';
import XServerRules from '@/components/MkSignupDialog.rules.vue';
import MkButton from '@/components/MkButton.vue';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { login } from '@/accounts.js';
import * as os from '@/os.js';

const params = new URLSearchParams(window.location.search);
const initialInvitationCode = (params.get('code') ?? params.get('invite') ?? '').trim();

const isAcceptedServerRule = ref(false);
const pendingCompleted = ref(false);

function goHome() {
	window.location.href = '/';
}

async function onSignup(res: Misskey.entities.SignupResponse) {
	await login(res.token, '/');
}

function onPendingDone() {
	pendingCompleted.value = true;
}

async function openSignin() {
	const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkSigninDialog.vue').then((x) => x.default), {
		autoSet: false,
	}, {
		done: async (res: Misskey.entities.SigninFlowResponse & { finished: true }) => {
			await login(res.i, '/');
		},
		closed: () => dispose(),
	});
}

definePage(() => ({
	title: i18n.ts.signup,
	icon: 'ti ti-user-plus',
}));
</script>

<style lang="scss" module>
.formContainer {
	min-height: 100svh;
	padding: 32px 16px 64px 16px;
	box-sizing: border-box;
	display: grid;
	place-items: center;
}

.form {
	position: relative;
	z-index: 10;
	border-radius: var(--MI-radius);
	box-shadow: 0 8px 16px var(--MI_THEME-shadow);
	overflow: clip;
	width: 100%;
	max-width: 500px;
}

.footerLinks {
	display: flex;
	justify-content: center;
	align-items: center;
	gap: 16px;
	padding: 0 20px 20px 20px;
	font-size: 0.9em;
}

.transition_x_enterActive,
.transition_x_leaveActive {
	transition: opacity 0.3s cubic-bezier(0,0,.35,1), transform 0.3s cubic-bezier(0,0,.35,1);
}
.transition_x_enterFrom {
	opacity: 0;
	transform: translateX(50px);
}
.transition_x_leaveTo {
	opacity: 0;
	transform: translateX(-50px);
}
</style>
