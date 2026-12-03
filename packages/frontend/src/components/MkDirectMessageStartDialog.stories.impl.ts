/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { action } from 'storybook/actions';
import type { StoryObj } from '@storybook/vue3';
import MkDirectMessageStartDialog from './MkDirectMessageStartDialog.vue';

export const Default: StoryObj<typeof MkDirectMessageStartDialog> = {
	render() {
		return {
			components: {
				MkDirectMessageStartDialog,
			},
			setup() {
				return {
					onOk: action('ok'),
					onCancel: action('cancel'),
					onClosed: action('closed'),
				};
			},
			template: '<MkDirectMessageStartDialog @ok="onOk" @cancel="onCancel" @closed="onClosed" />',
		};
	},
	parameters: {
		layout: 'centered',
	},
};
