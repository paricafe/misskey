/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import {
	PakkiHostProvider,
	setPakkiI18n,
	setPakkiMotionEnabledGetter,
} from '../src/index.js';
import {
	PakkiButton,
	PakkiFolder,
	PakkiInfo,
	PakkiInput,
	PakkiLoading,
	PakkiRadios,
	PakkiRange,
	PakkiSelect,
	PakkiSwitch,
	PakkiTextarea,
	usePakkiSelect,
} from '../src/ui/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { Root } from 'react-dom/client';
import type {
	PakkiBridge,
	PakkiBridgeActions,
	PakkiInputHandle,
	PakkiSelectItem,
	PakkiSnapshot,
} from '../src/index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const containers: HTMLElement[] = [];

function mount(element: React.ReactElement): HTMLDivElement {
	const el = window.document.createElement('div');
	window.document.body.appendChild(el);
	const root = createRoot(el);
	act(() => {
		root.render(element);
	});
	roots.push(root);
	containers.push(el);
	return el;
}

function installTestI18n() {
	setPakkiI18n(createTestPakkiI18n());
}

function makeTestBridge(viewport: 'desktop' | 'compact' | 'mobile' = 'desktop'): {
	bridge: PakkiBridge;
	navigate: ReturnType<typeof vi.fn>;
} {
	const navigate = vi.fn();
	const snapshot: PakkiSnapshot = {
		fullPath: '/',
		isTimelineRoute: true,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport,
		uiMode: 'pakki',
		user: null,
		instanceName: 'Misskey',
		instanceIconUrl: '/icon.png',
		maxNoteTextLength: 3000,
		timelineSrc: 'home',
		timelineTabs: [],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		timelineFilter: { withRenotes: true, withReplies: true, withSensitive: true, onlyFiles: false },
		canFilterReplies: false,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		navPrimary: [],
		navSecondary: [],
		navMobileDrawer: [],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
		pakkiFont: 'serif',
		pakkiContrast: 'medium',
	};
	const actions = {
		navigate,
		goBack: vi.fn(),
	} as unknown as PakkiBridgeActions;
	return {
		navigate,
		bridge: {
			subscribe: () => () => {},
			getSnapshot: () => snapshot,
			actions,
			dispose: () => {},
		},
	};
}

afterEach(() => {
	act(() => {
		while (roots.length > 0) roots.pop()?.unmount();
	});
	while (containers.length > 0) containers.pop()?.remove();
	vi.useRealTimers();
	vi.restoreAllMocks();
	setPakkiMotionEnabledGetter(null);
});

describe('PakkiButton', () => {
	it('handles native buttons, disabled/wait states, autofocus, links, and routerLink navigation', () => {
		const { bridge, navigate } = makeTestBridge();
		const clicked = vi.fn();

		const container = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement('div', null,
					createElement(PakkiButton, { primary: true, rounded: true, autofocus: true, dataTestId: 'primary-btn', onClick: clicked }, 'Send'),
					createElement(PakkiButton, { wait: true, dataTestId: 'wait-btn', onClick: clicked }, 'Busy'),
					createElement(PakkiButton, { type: 'routerLink', to: '/settings', dataTestId: 'link-btn' }, 'Settings'),
					createElement(PakkiButton, { type: 'a', href: 'https://example.test', target: '_blank', dataTestId: 'ext-btn' }, 'External'),
				),
			),
		);

		const primaryBtn = container.querySelector('[data-testid="primary-btn"]') as HTMLButtonElement;
		expect(window.document.activeElement).toBe(primaryBtn);
		act(() => {
			primaryBtn.click();
		});
		expect(clicked).toHaveBeenCalledOnce();

		const waitBtn = container.querySelector('[data-testid="wait-btn"]') as HTMLButtonElement;
		expect(waitBtn.disabled).toBe(true);
		act(() => {
			waitBtn.click();
		});
		expect(clicked).toHaveBeenCalledOnce();

		const linkBtn = container.querySelector('[data-testid="link-btn"]') as HTMLAnchorElement;
		expect(linkBtn.getAttribute('href')).toBe('/settings');
		act(() => {
			linkBtn.click();
		});
		expect(navigate).toHaveBeenCalledWith('/settings');

		const extBtn = container.querySelector('[data-testid="ext-btn"]') as HTMLAnchorElement;
		expect(extBtn.getAttribute('target')).toBe('_blank');
	});

	it('spawns pointer-origin ripple on mousedown when animated and cleans it up cleanly', async () => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => true);
		let resolveFinished!: (anim: Animation) => void;
		const animCancel = vi.fn();
		const animateSpy = vi.spyOn(window.HTMLElement.prototype, 'animate').mockImplementation(() => {
			const finished = new Promise<Animation>((resolve) => {
				resolveFinished = resolve;
			});
			return { cancel: animCancel, finished } as unknown as Animation;
		});

		const container = mount(
			createElement(PakkiButton, { primary: true, dataTestId: 'ripple-btn' }, 'Pulse'),
		);
		const btn = container.querySelector('[data-testid="ripple-btn"]') as HTMLButtonElement;
		vi.spyOn(btn, 'getBoundingClientRect').mockReturnValue({
			left: 10,
			top: 20,
			width: 120,
			height: 40,
			right: 130,
			bottom: 60,
			x: 10,
			y: 20,
			toJSON: () => ({}),
		} as DOMRect);

		act(() => {
			btn.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, clientX: 50, clientY: 36 }));
		});
		expect(animateSpy).toHaveBeenCalledOnce();
		expect(btn.querySelectorAll('div > div').length).toBeGreaterThan(0);

		await act(async () => {
			resolveFinished({} as Animation);
			await Promise.resolve();
		});
		expect(btn.querySelector('[style*="left: 39px"]')).toBeNull();
	});
});

describe('PakkiSwitch', () => {
	it('toggles state on track/label click, suppresses when disabled, and preserves settings caption mark', () => {
		installTestI18n();
		const onChange = vi.fn();
		const onHelpClick = vi.fn();

		const container = mount(
			createElement('div', null,
				createElement(PakkiSwitch, {
					checked: false,
					onChange,
					helpText: 'Explain',
					onHelpClick,
					label: 'Auto spacing',
					caption: 'Hidden under Pakki settings',
				}),
				createElement(PakkiSwitch, {
					checked: true,
					disabled: true,
					onChange,
					label: 'Locked switch',
				}),
			),
		);

		const toggles = container.querySelectorAll('[data-testid="switch-toggle"]');
		expect(toggles.length).toBe(2);
		expect(container.querySelector('[data-pakki-caption="true"]')?.textContent).toBe('Hidden under Pakki settings');

		const helpBtn = container.querySelector('._help') as HTMLElement;
		act(() => {
			helpBtn.click();
		});
		expect(onHelpClick).toHaveBeenCalledWith('Explain', helpBtn);
		expect(onChange).not.toHaveBeenCalled();

		act(() => {
			(toggles[0] as HTMLElement).click();
		});
		expect(onChange).toHaveBeenCalledWith(true);

		act(() => {
			(toggles[1] as HTMLElement).click();
		});
		expect(onChange).toHaveBeenCalledOnce();
	});

	it('triggers squash-and-stretch WAAPI choreography on track and knob fill when toggled while animated', () => {
		installTestI18n();
		setPakkiMotionEnabledGetter(() => true);
		const animateSpy = vi.spyOn(window.HTMLElement.prototype, 'animate').mockImplementation(() => ({
			cancel: vi.fn(),
			finished: Promise.resolve({} as Animation),
		}) as unknown as Animation);

		const el = window.document.createElement('div');
		window.document.body.appendChild(el);
		containers.push(el);
		const root = createRoot(el);
		roots.push(root);

		act(() => {
			root.render(createElement(PakkiSwitch, { checked: false, onChange: vi.fn(), label: 'Animate' }));
		});
		expect(animateSpy).not.toHaveBeenCalled();

		act(() => {
			root.render(createElement(PakkiSwitch, { checked: true, onChange: vi.fn(), label: 'Animate' }));
		});
		expect(animateSpy).toHaveBeenCalledTimes(2);
	});
});

describe('PakkiInput & PakkiTextarea', () => {
	it('supports password visibility toggle, IME enter guard, debounce, manualSave, and imperative focus', () => {
		installTestI18n();
		vi.useFakeTimers();
		const inputRef = createRef<PakkiInputHandle>();
		const onChange = vi.fn();
		const onEnter = vi.fn();
		const onSaving = vi.fn();

		const container = mount(
			createElement('div', null,
				createElement(PakkiInput, {
					ref: inputRef,
					type: 'password',
					withPasswordToggle: true,
					value: 'secret',
					debounce: 300,
					datalist: ['opt1', 'opt2'],
					onChange,
					onEnter,
					caption: 'Hint',
				}),
				createElement(PakkiInput, {
					manualSave: true,
					value: 'initial',
					onChange,
					onSavingStateChange: onSaving,
				}),
			),
		);

		const inputs = container.querySelectorAll('input');
		const pwdInput = inputs[0]!;
		expect(pwdInput.type).toBe('password');
		expect(container.querySelectorAll('datalist option').length).toBe(2);

		act(() => {
			inputRef.current?.focus();
		});
		expect(window.document.activeElement).toBe(pwdInput);

		const eyeBtn = container.querySelector('button[aria-label="Show password"]') as HTMLButtonElement;
		act(() => {
			eyeBtn.click();
		});
		expect(pwdInput.type).toBe('text');

		act(() => {
			pwdInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Process', code: 'Enter', bubbles: true }));
		});
		expect(onEnter).not.toHaveBeenCalled();

		act(() => {
			pwdInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
		});
		expect(onEnter).toHaveBeenCalledOnce();

		const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
		act(() => {
			setter.call(pwdInput, 'updated');
			pwdInput.dispatchEvent(new window.Event('input', { bubbles: true }));
		});
		expect(onChange).not.toHaveBeenCalled();
		act(() => {
			vi.advanceTimersByTime(300);
		});
		expect(onChange).toHaveBeenCalledWith('updated');

		const manualInput = inputs[1]!;
		act(() => {
			setter.call(manualInput, 'draft-manual');
			manualInput.dispatchEvent(new window.Event('input', { bubbles: true }));
		});
		expect(onSaving).toHaveBeenLastCalledWith(true, false);
		const saveBtn = container.querySelector('button:not([aria-label])') as HTMLButtonElement;
		expect(saveBtn?.textContent).toContain('Save');
		act(() => {
			saveBtn.click();
		});
		expect(onChange).toHaveBeenLastCalledWith('draft-manual');
	});

	it('inserts tab in code textarea and toggles MFM preview', () => {
		installTestI18n();
		const onChange = vi.fn();
		const container = mount(
			createElement(PakkiTextarea, {
				value: 'ab',
				code: true,
				mfmPreview: true,
				renderPreview: (text) => createElement('strong', null, `PREVIEW:${text}`),
				onChange,
				caption: 'Code hint',
			}),
		);

		const ta = container.querySelector('textarea')!;
		expect(ta.className).toContain('_monospace');
		ta.setSelectionRange(1, 1);
		act(() => {
			ta.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true }));
		});
		expect(onChange).toHaveBeenCalledWith('a\tb');

		const togglePreviewBtn = container.querySelector('button._textButton') as HTMLButtonElement;
		act(() => {
			togglePreviewBtn.click();
		});
		expect(container.querySelector('strong')?.textContent).toBe('PREVIEW:a\tb');
	});
});

describe('PakkiSelect, PakkiRadios, PakkiRange', () => {
	it('opens PakkiSelect menu, navigates with keyboard, selects new option, and closes on Escape', () => {
		const { bridge } = makeTestBridge('desktop');
		const items: PakkiSelectItem<string>[] = [
			{ value: 'serif', label: 'Editorial Serif' },
			{
				type: 'group',
				label: 'Fallbacks',
				items: [
					{ value: 'sans', label: 'Clean Sans', caption: 'Geometric grotesk' },
					{ value: 'system', label: 'System UI' },
				],
			},
		];

		function Probe() {
			const state = usePakkiSelect(items, 'serif');
			return createElement(PakkiHostProvider, { bridge },
				createElement(PakkiSelect<string>, {
					items: state.def,
					value: state.value,
					onChange: state.setValue,
					caption: 'Select caption',
				}),
			);
		}

		const container = mount(createElement(Probe));
		const combo = container.querySelector('[role="combobox"]') as HTMLDivElement;
		expect(combo.textContent).toContain('Editorial Serif');

		act(() => {
			combo.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		});
		const listbox = window.document.body.querySelector('[role="listbox"]') as HTMLDivElement | null;
		expect(listbox).not.toBeNull();
		const options = window.document.body.querySelectorAll('[role="option"]');
		expect(options.length).toBe(3);

		act(() => {
			(options[1] as HTMLButtonElement).click();
		});
		expect(window.document.body.querySelector('[role="listbox"]')).toBeNull();
		expect(combo.textContent).toContain('Clean Sans');

		act(() => {
			combo.dispatchEvent(new window.KeyboardEvent('keydown', { key: ' ', bubbles: true }));
		});
		expect(window.document.body.querySelector('[role="listbox"]')).not.toBeNull();
		act(() => {
			window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		});
		expect(window.document.body.querySelector('[role="listbox"]')).toBeNull();
	});

	it('updates PakkiRadios selection, honors disabled options, and renders custom slot', () => {
		const onChange = vi.fn();
		const container = mount(
			createElement(PakkiRadios<string | null>, {
				value: null,
				vertical: true,
				onChange,
				options: [
					{ value: null, label: 'None', caption: 'Option caption' },
					{ value: 'a', slotId: 'custom', label: 'A' },
					{ value: 'b', label: 'Disabled', disabled: true },
				],
				renderOption: (opt) => createElement('em', null, `Slot:${opt.label}`),
				caption: 'Root caption',
			}),
		);

		const radios = container.querySelectorAll('[role="radio"]');
		expect(radios[0]?.getAttribute('aria-checked')).toBe('true');
		expect(container.querySelectorAll('[data-pakki-caption="true"]').length).toBe(2);
		expect(container.querySelector('em')?.textContent).toBe('Slot:A');

		act(() => {
			(radios[2] as HTMLElement).click();
		});
		expect(onChange).not.toHaveBeenCalled();

		act(() => {
			(radios[1] as HTMLElement).click();
		});
		expect(onChange).toHaveBeenCalledWith('a');
	});

	it('mounts sliding radio indicator across checked options while preserving native checked state', () => {
		setPakkiMotionEnabledGetter(() => true);
		const el = window.document.createElement('div');
		window.document.body.appendChild(el);
		containers.push(el);
		const root = createRoot(el);
		roots.push(root);

		vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (this.getAttribute('role') === 'radiogroup') {
				return { left: 0, top: 0, width: 320, height: 48, right: 320, bottom: 48, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
			}
			if (this.getAttribute('role') === 'radio') {
				const radios = Array.from(this.parentElement?.querySelectorAll('[role="radio"]') ?? []);
				const idx = Math.max(0, radios.indexOf(this));
				return {
					left: idx * 100,
					top: 0,
					width: 90,
					height: 44,
					right: idx * 100 + 90,
					bottom: 44,
					x: idx * 100,
					y: 0,
					toJSON: () => ({}),
				} as DOMRect;
			}
			return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
		});

		const options = [
			{ value: 'first', label: 'First' },
			{ value: 'second', label: 'Second' },
		];

		act(() => {
			root.render(createElement(PakkiRadios<string>, { value: 'first', options }));
		});
		const indicator = el.querySelector('[data-pakki-radio-indicator="true"]') as HTMLElement | null;
		expect(indicator).not.toBeNull();
		expect(indicator?.style.transform).toContain('translate3d(0px, 0px, 0)');
		expect((el.querySelectorAll('input[type="radio"]')[0] as HTMLInputElement).checked).toBe(true);

		act(() => {
			root.render(createElement(PakkiRadios<string>, { value: 'second', options }));
		});
		const updated = el.querySelector('[data-pakki-radio-indicator="true"]') as HTMLElement | null;
		expect(updated?.style.transform).toContain('translate3d(100px, 0px, 0)');
		expect((el.querySelectorAll('input[type="radio"]')[0] as HTMLInputElement).checked).toBe(false);
		expect((el.querySelectorAll('input[type="radio"]')[1] as HTMLInputElement).checked).toBe(true);
	});

	it('computes bidirectional PakkiRange highlights, ticks, keyboard steps, and double-click', () => {
		const onChange = vi.fn();
		const onThumbDoubleClick = vi.fn();
		const container = mount(
			createElement(PakkiRange, {
				min: -50,
				max: 50,
				step: 10,
				value: -20,
				showTicks: true,
				onChange,
				onThumbDoubleClick,
				ariaLabel: 'Contrast offset',
			}),
		);

		const slider = container.querySelector('[role="slider"]') as HTMLDivElement;
		expect(slider.getAttribute('aria-valuenow')).toBe('-20');
		expect(container.querySelectorAll('[style*="left:"]').length).toBeGreaterThanOrEqual(11);

		const leftHighlight = container.querySelector('[style*="left: 30%"][style*="width: 20%"]');
		expect(leftHighlight).not.toBeNull();

		act(() => {
			slider.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
		});
		expect(onChange).toHaveBeenCalledWith(-10);

		act(() => {
			slider.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
		});
		expect(onChange).toHaveBeenLastCalledWith(-50);

		act(() => {
			slider.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
			window.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
			slider.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
			window.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
		});
		expect(onThumbDoubleClick).toHaveBeenCalledOnce();
	});
});

describe('PakkiFolder, PakkiInfo, PakkiLoading', () => {
	it('lazily mounts PakkiFolder body on expand and fires opened/closed callbacks', () => {
		setPakkiMotionEnabledGetter(() => false);
		const onOpened = vi.fn();
		const onClosed = vi.fn();

		const container = mount(
			createElement(PakkiFolder, {
				label: 'Advanced',
				caption: 'Settings folder caption',
				suffix: '3 items',
				header: createElement('div', { 'data-testid': 'folder-sub-header' }, 'SubHeader'),
				footer: createElement('div', { 'data-testid': 'folder-sub-footer' }, 'SubFooter'),
				onOpened,
				onClosed,
			}, createElement('div', { 'data-testid': 'folder-content' }, 'Body Content')),
		);

		expect(container.querySelector('[data-testid="folder-content"]')).toBeNull();
		const headerBtn = container.querySelector('[data-testid="folder-header"]') as HTMLButtonElement;

		act(() => {
			headerBtn.click();
		});
		expect(container.querySelector('[data-testid="folder-content"]')).not.toBeNull();
		expect(container.querySelector('[data-testid="folder-sub-header"]')).not.toBeNull();
		expect(container.querySelector('[data-testid="folder-sub-footer"]')).not.toBeNull();
		expect(onOpened).toHaveBeenCalledOnce();

		act(() => {
			headerBtn.click();
		});
		expect(onClosed).toHaveBeenCalledOnce();
		expect(container.querySelector('[aria-expanded="false"]')).not.toBeNull();
	});

	it('renders PakkiInfo warn/closable and PakkiLoading accessibility variants', () => {
		const onClose = vi.fn();
		const container = mount(
			createElement('div', null,
				createElement(PakkiInfo, { warn: true, closable: true, onClose }, 'Caution text'),
				createElement(PakkiLoading, { inline: true, mini: true, isStatic: true }),
			),
		);

		expect(container.querySelector('i.ti-alert-triangle')).not.toBeNull();
		expect(container.textContent).toContain('Caution text');
		act(() => {
			(container.querySelector('button') as HTMLButtonElement).click();
		});
		expect(onClose).toHaveBeenCalledOnce();

		const status = container.querySelector('[role="status"]');
		expect(status?.getAttribute('aria-live')).toBe('polite');
		expect(container.querySelectorAll('svg circle').length).toBe(2);
	});
});
