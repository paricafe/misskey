/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { retryDynamicImport } from '@@/js/network.js';

let postForm: Promise<typeof import('@/components/MkPostFormDialog.vue')> | null = null;
let emojiPicker: Promise<typeof import('@/components/MkEmojiPickerDialog.vue')> | null = null;
let launchPad: Promise<typeof import('@/components/MkLaunchPad.vue')> | null = null;
let driveFileSelectDialog: Promise<typeof import('@/components/MkDriveFileSelectDialog.vue')> | null = null;
let uploaderDialog: Promise<typeof import('@/components/MkUploaderDialog.vue')> | null = null;
let loadedPostForm: typeof import('@/components/MkPostFormDialog.vue')['default'] | undefined;
let loadedEmojiPicker: typeof import('@/components/MkEmojiPickerDialog.vue')['default'] | undefined;

export function getPostForm() {
	return loadedPostForm;
}

export function getEmojiPicker() {
	return loadedEmojiPicker;
}

export function loadPostForm() {
	return postForm ??= retryDynamicImport(() => import('@/components/MkPostFormDialog.vue')).then(module => {
		loadedPostForm = module.default;
		return module;
	}).catch(error => {
		postForm = null;
		throw error;
	});
}

export function loadEmojiPicker() {
	return emojiPicker ??= retryDynamicImport(() => import('@/components/MkEmojiPickerDialog.vue')).then(module => {
		loadedEmojiPicker = module.default;
		return module;
	}).catch(error => {
		emojiPicker = null;
		throw error;
	});
}

export function loadLaunchPad() {
	return launchPad ??= retryDynamicImport(() => import('@/components/MkLaunchPad.vue')).catch(error => {
		launchPad = null;
		throw error;
	});
}

export function loadDriveFileSelectDialog() {
	return driveFileSelectDialog ??= retryDynamicImport(() => import('@/components/MkDriveFileSelectDialog.vue')).catch(error => {
		driveFileSelectDialog = null;
		throw error;
	});
}

export function loadUploaderDialog() {
	return uploaderDialog ??= retryDynamicImport(() => import('@/components/MkUploaderDialog.vue')).catch(error => {
		uploaderDialog = null;
		throw error;
	});
}

export function preloadInteractiveComponents() {
	return Promise.all([loadPostForm(), loadEmojiPicker()]);
}
