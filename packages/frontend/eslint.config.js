import globals from 'globals';
import tsParser from '@typescript-eslint/parser';
import parser from 'vue-eslint-parser';
import pluginVue from 'eslint-plugin-vue';
import pluginMisskey from '@misskey-dev/eslint-plugin';
import sharedConfig from '../shared/eslint.config.js';

export default [
	...sharedConfig,
	{
		files: ['src/**/*.vue'],
		...pluginMisskey.configs.typescript,
	},
	...pluginVue.configs['flat/recommended'],
	{
		files: ['src/**/*.{ts,vue}'],
		ignores: ['**/*.stories.ts'],
		languageOptions: {
			globals: {
				...Object.fromEntries(Object.entries(globals.node).map(([key]) => [key, 'off'])),
				...globals.browser,

				module: false,
				require: false,
				__dirname: false,

				_DEV_: false,
				_LANGS_: false,
				_VERSION_: false,
				_ENV_: false,
				_PERF_PREFIX_: false,
			},
			parser,
			parserOptions: {
				extraFileExtensions: ['.vue'],
				parser: tsParser,
				project: ['./tsconfig.json'],
				sourceType: 'module',
				tsconfigRootDir: import.meta.dirname,
			},
		},
		rules: {
			'@typescript-eslint/no-empty-interface': ['error', {
				allowSingleExtends: true,
			}],
			'@typescript-eslint/no-unused-expressions': 'off',
			'import/consistent-type-specifier-style': ['error', 'prefer-top-level'],
			'id-denylist': ['warn', 'window', 'e', 'close', 'open', 'fetch', 'location', 'document', 'history', 'scroll', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'],
			'no-restricted-globals': [
				'error',
				{
					'name': 'alert',
					'message': 'Use `os.alert` from `@/os.js`.',
				},
				{
					'name': 'confirm',
					'message': 'Use `os.confirm` from `@/os.js`.',
				},
				{
					'name': 'prompt',
					'message': 'Use `os.form` or `os.inputText` from `@/os.js`.',
				},
				{
					'name': 'open',
					'message': 'Use `window.open`.',
				},
				{
					'name': 'close',
					'message': 'Use `window.close`.',
				},
				{
					'name': 'fetch',
					'message': 'Use `window.fetch`.',
				},
				{
					'name': 'location',
					'message': 'Use `window.location`.',
				},
				{
					'name': 'document',
					'message': 'Use `window.document`.',
				},
				{
					'name': 'history',
					'message': 'Use `window.history`.',
				},
				{
					'name': 'scroll',
					'message': 'Use `window.scroll`.',
				},
				{
					'name': 'setTimeout',
					'message': 'Use `window.setTimeout`.',
				},
				{
					'name': 'setInterval',
					'message': 'Use `window.setInterval`.',
				},
				{
					'name': 'clearTimeout',
					'message': 'Use `window.clearTimeout`.',
				},
				{
					'name': 'clearInterval',
					'message': 'Use `window.clearInterval`.',
				},
				{
					'name': 'name',
					'message': 'Use `window.name`. もしくは name という変数名を定義し忘れている',
				},
			],
			'no-restricted-properties': [
				'error',
				{
					'object': 'window',
					'property': 'alert',
					'message': 'Use `os.alert` from `@/os.js`.',
				},
				{
					'object': 'window',
					'property': 'confirm',
					'message': 'Use `os.confirm` from `@/os.js`.',
				},
				{
					'object': 'window',
					'property': 'prompt',
					'message': 'Use `os.form` or `os.inputText` from `@/os.js`.',
				},
			],
			'no-restricted-syntax': [
				'error',
				{
					'selector': 'TemplateElement[tail=false][value.raw=/(?:^|\\s)ti-$/]',
					'message': 'Do not build Tabler icon classes dynamically (`ti-${...}`); write static `ti ti-*` class strings so icons-subsetter can discover them.',
				},
			],
			'no-shadow': ['warn'],
			'vue/block-lang': ['error', {
				script: { lang: 'ts' },
				style: { lang: 'scss' },
			}],
			'vue/define-props-declaration': ['error', 'type-based'],
			'vue/define-emits-declaration': ['error', 'type-based'],
			'vue/component-api-style': ['error', ['script-setup']],
			'vue/enforce-style-attribute': ['error', { allow: ['module'] }],
			'vue/no-restricted-class': ['error', 'follow'],
			'vue/no-restricted-syntax': [
				'error',
				{
					'selector': 'VExpressionContainer TemplateElement[tail=false][value.raw=/(?:^|\\s)ti-$/]',
					'message': 'Do not build Tabler icon classes dynamically (`ti-${...}`); write static `ti ti-*` class strings so icons-subsetter can discover them.',
				},
			],
			'vue/attributes-order': ['error', {
				alphabetical: false,
			}],
			'vue/no-use-v-if-with-v-for': ['error', {
				allowUsingIterationVar: false,
			}],
			'vue/no-ref-as-operand': 'error',
			'vue/no-multi-spaces': ['error', {
				ignoreProperties: false,
			}],
			'vue/no-v-html': 'warn',
			'vue/order-in-components': 'error',
			'vue/html-indent': ['warn', 'tab', {
				attribute: 1,
				baseIndent: 0,
				closeBracket: 0,
				alignAttributesVertically: true,
				ignores: [],
			}],
			'vue/html-closing-bracket-spacing': ['warn', {
				startTag: 'never',
				endTag: 'never',
				selfClosingTag: 'never',
			}],
			'vue/multi-word-component-names': 'warn',
			'vue/require-v-for-key': 'warn',
			'vue/no-unused-components': 'warn',
			'vue/no-unused-vars': 'warn',
			'vue/no-dupe-keys': 'warn',
			'vue/valid-v-for': 'warn',
			'vue/return-in-computed-property': 'warn',
			'vue/no-setup-props-reactivity-loss': 'warn',
			'vue/max-attributes-per-line': 'off',
			'vue/html-self-closing': ['error', {
				html: {
					void: 'any',
					normal: 'never',
					component: 'any',
				},
				svg: 'any',
				math: 'any',
			}],
			'vue/singleline-html-element-content-newline': 'off',
			'vue/v-on-event-hyphenation': ['error', 'never', {
				autofix: true,
			}],
			'vue/attribute-hyphenation': ['error', 'never'],
			'vue/no-mutating-props': ['error', {
				shallowOnly: true,
			}],
		},
	},
	{
		files: [
			'src/components/MkChannelPreview.vue',
			'src/components/MkCropperDialog.vue',
			'src/components/MkDivider.vue',
			'src/components/MkEmojiPicker.section.vue',
			'src/components/MkEmojiPicker.vue',
			'src/components/MkFlashPreview.vue',
			'src/components/MkGalleryPostPreview.vue',
			'src/components/MkLaunchPad.vue',
			'src/components/MkObjectView.value.vue',
			'src/components/MkPagePreview.vue',
			'src/components/MkPollEditor.vue',
			'src/components/MkRange.vue',
			'src/components/MkSuperMenu.vue',
			'src/pages/about-misskey.vue',
			'src/pages/admin-file.root.vue',
			'src/pages/admin-user.vue',
			'src/pages/admin/index.vue',
			'src/pages/custom-emojis-manager.vue',
			'src/pages/flash/flash.vue',
			'src/pages/follow-requests.vue',
			'src/pages/gallery/edit.root.vue',
			'src/pages/gallery/post.vue',
			'src/pages/page-editor/els/page-editor.el.section.vue',
			'src/pages/page-editor/page-editor.container.vue',
			'src/pages/page-editor/page-editor.vue',
			'src/pages/settings/index.vue',
			'src/pages/settings/security.vue',
			'src/pages/settings/theme.vue',
			'src/pages/theme-editor.vue',
			'src/pages/user/home.vue',
			'src/widgets/WidgetActivity.calendar.vue',
			'src/widgets/WidgetAiscript.vue',
			'src/widgets/WidgetFederation.vue',
			'src/widgets/WidgetJobQueue.vue',
			'src/widgets/WidgetSlideshow.vue',
			'src/widgets/WidgetTrends.vue',
			'src/widgets/WidgetUnixClock.vue',
			'src/widgets/server-metric/cpu-mem.vue',
			'src/widgets/server-metric/cpu.vue',
			'src/widgets/server-metric/disk.vue',
			'src/widgets/server-metric/mem.vue',
			'src/components/MkYouTubePlayer.vue',
			'src/components/grid/MkGrid.vue',
			'src/pages/qr.show.vue',
			'src/pages/settings/migration.vue',
			'src/ui/_common_/common.vue',
			'src/ui/visitor.vue',
			'src/widgets/server-metric/net.vue',
		],
		rules: {
			'vue/enforce-style-attribute': 'off',
		},
	},
	{
		files: [
			'src/components/MkPagePreview.vue',
			'src/pages/settings/theme.vue',
			'src/ui/visitor.vue',
			'src/components/MkEmbedCodeGenDialog.vue',
			'src/components/MkForm.file.vue',
			'src/components/MkImageEffectorDialog.vue',
			'src/components/MkImageEffectorFxForm.vue',
			'src/components/MkImageFrameEditorDialog.vue',
			'src/components/MkWatermarkEditorDialog.Layer.vue',
			'src/components/MkWatermarkEditorDialog.vue',
			'src/components/MkWidgetSettingsDialog.vue',
			'src/pages/admin/custom-emojis-manager.local.list.search.vue',
			'src/pages/games.vue',
			'src/pages/settings/account-data.vue',
			'src/pages/settings/mute-block.emoji-mute.vue',
			'src/pages/settings/plugin.vue',
			'src/pages/settings/sounds.sound.vue',
			'src/ui/deck/channel-column.vue',
		],
		rules: {
			'vue/block-lang': ['error', {
				script: { lang: 'ts' },
				style: { allowNoLang: true, lang: 'scss' },
			}],
		},
	},
	{
		files: ['src/pages/admin/custom-emojis-manager2.vue'],
		rules: {
			'vue/block-lang': 'off',
		},
	},
];
