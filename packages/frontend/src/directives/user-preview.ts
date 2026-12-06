/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent, ref } from 'vue';
import type { Directive } from 'vue';
import * as Misskey from 'misskey-js';
import { popup } from '@/os.js';
import { isTouchUsing } from '@/utility/touch.js';

const states = new WeakMap<HTMLElement, UserPreview>();
let delegatedInitialized = false;
let activePreview: UserPreview | null = null;

function findPreviewState(target: EventTarget | null): UserPreview | null {
	let cur = target instanceof Element ? target : null;
	while (cur) {
		const st = states.get(cur as HTMLElement);
		if (st) return st;
		cur = cur.parentElement;
	}
	return null;
}

function ensureDelegation() {
	if (delegatedInitialized || typeof window === 'undefined') return;
	delegatedInitialized = true;
	const doc = window.document;
	doc.addEventListener('mouseover', (ev) => {
		const st = findPreviewState(ev.target);
		if (st === activePreview) return;
		if (activePreview) activePreview.onMouseleave();
		activePreview = st;
		if (activePreview) activePreview.onMouseover();
	}, { passive: true });
	doc.addEventListener('mouseout', (ev) => {
		if (!activePreview) return;
		const nextSt = findPreviewState(ev.relatedTarget);
		if (nextSt === activePreview) return;
		activePreview.onMouseleave();
		activePreview = null;
	}, { passive: true });
	doc.addEventListener('click', (ev) => {
		const st = findPreviewState(ev.target);
		if (st) st.onClick();
	}, { passive: true });
}

export class UserPreview {
	private el: HTMLElement;
	private user: string | Misskey.entities.UserDetailed;
	private showTimer: number | null = null;
	private hideTimer: number | null = null;
	private checkTimer: number | null = null;
	private promise: null | { cancel: () => void } = null;

	constructor(el: HTMLElement, user: string | Misskey.entities.UserDetailed) {
		this.el = el;
		this.user = user;

		this.show = this.show.bind(this);
		this.close = this.close.bind(this);
		this.onMouseover = this.onMouseover.bind(this);
		this.onMouseleave = this.onMouseleave.bind(this);
		this.onClick = this.onClick.bind(this);
		this.attach = this.attach.bind(this);
		this.detach = this.detach.bind(this);

		this.attach();
	}

	private show() {
		if (!this.el.isConnected) return;
		if (this.promise) return;

		const showing = ref(true);

		const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkUserPopup.vue')), {
			showing,
			q: this.user,
			source: this.el,
		}, {
			mouseover: () => {
				if (this.hideTimer) window.clearTimeout(this.hideTimer);
			},
			mouseleave: () => {
				if (this.showTimer) window.clearTimeout(this.showTimer);
				this.hideTimer = window.setTimeout(this.close, 500);
			},
			closed: () => dispose(),
		});

		this.promise = {
			cancel: () => {
				showing.value = false;
			},
		};

		this.checkTimer = window.setInterval(() => {
			if (!this.el.isConnected) {
				if (this.showTimer) window.clearTimeout(this.showTimer);
				if (this.hideTimer) window.clearTimeout(this.hideTimer);
				this.close();
			}
		}, 1000);
	}

	private close() {
		if (this.promise) {
			if (this.checkTimer) window.clearInterval(this.checkTimer);
			this.promise.cancel();
			this.promise = null;
		}
	}

	public onMouseover() {
		if (this.showTimer) window.clearTimeout(this.showTimer);
		if (this.hideTimer) window.clearTimeout(this.hideTimer);
		this.showTimer = window.setTimeout(this.show, 500);
	}

	public onMouseleave() {
		if (this.showTimer) window.clearTimeout(this.showTimer);
		if (this.hideTimer) window.clearTimeout(this.hideTimer);
		this.hideTimer = window.setTimeout(this.close, 500);
	}

	public onClick() {
		if (this.showTimer) window.clearTimeout(this.showTimer);
		this.close();
	}

	public setUser(user: string | Misskey.entities.UserDetailed) {
		if (this.user === user) return;
		this.user = user;
		this.close();
	}

	public dispose() {
		if (this.showTimer) window.clearTimeout(this.showTimer);
		if (this.hideTimer) window.clearTimeout(this.hideTimer);
		if (this.checkTimer) window.clearInterval(this.checkTimer);
		this.showTimer = null;
		this.hideTimer = null;
		this.checkTimer = null;
		if (activePreview === this) activePreview = null;
		this.close();
		this.detach();
	}

	public attach() {
		ensureDelegation();
	}

	public detach() {
		// Handled by document delegation via WeakMap removal
	}
}

export const userPreviewDirective = {
	mounted(el, binding) {
		if (binding.value == null) return;
		if (isTouchUsing) return;

		const preview = new UserPreview(el, binding.value);
		states.set(el, preview);
	},

	updated(el, binding) {
		if (binding.value === binding.oldValue) return;
		if (isTouchUsing) return;

		const preview = states.get(el);

		if (binding.value == null) {
			if (preview) {
				preview.dispose();
				states.delete(el);
			}
			return;
		}

		if (preview) {
			preview.setUser(binding.value);
		} else {
			states.set(el, new UserPreview(el, binding.value));
		}
	},

	unmounted(el) {
		const preview = states.get(el);
		if (preview) {
			preview.dispose();
			states.delete(el);
		}
	},
} as Directive<HTMLElement, string | Misskey.entities.UserDetailed | null | undefined>;
