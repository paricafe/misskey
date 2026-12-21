/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Component } from 'react';
import { recordUiBoundaryCrash } from '@@/js/telemetry/index.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiSystemIcon } from '../overlays/PakkiSystemIcon.js';
import { h } from './h.js';
import componentStyles from './pakki-components.module.scss';
import type { ErrorInfo, ReactNode } from 'react';

export type PakkiErrorBoundaryProps = {
	resetKey?: string;
	silentFallback?: boolean;
	fallback?: ReactNode;
	label?: string;
	children?: ReactNode;
};

type PakkiErrorBoundaryState = {
	error: Error | null;
};

/**
 * Isolates subtree render crashes so a single widget or route cannot blank the whole shell.
 */
export class PakkiErrorBoundary extends Component<PakkiErrorBoundaryProps, PakkiErrorBoundaryState> {
	constructor(props: PakkiErrorBoundaryProps) {
		super(props);
		this.state = { error: null };
	}

	static getDerivedStateFromError(error: Error): PakkiErrorBoundaryState {
		return { error };
	}

	componentDidCatch(error: Error, info: ErrorInfo): void {
		const stackComp = info.componentStack
			?.split('\n')
			.map((l) => l.trim())
			.find((l) => l.startsWith('at '))
			?.replace(/^at\s+/, '')
			.split(/\s+/)[0];
		const hint = this.props.label && stackComp
			? `${this.props.label}:${stackComp}`
			: (stackComp || this.props.label);
		recordUiBoundaryCrash(error, hint);
		console.error(`[PakkiErrorBoundary${this.props.label ? `:${this.props.label}` : ''}]`, error, info.componentStack);
	}

	componentDidUpdate(prevProps: Readonly<PakkiErrorBoundaryProps>): void {
		if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
			this.setState({ error: null });
		}
	}

	private readonly handleRetry = (): void => {
		this.setState({ error: null });
	};

	render(): ReactNode {
		if (!this.state.error) {
			return this.props.children;
		}
		if (this.props.silentFallback) {
			return null;
		}
		if (this.props.fallback !== undefined) {
			return this.props.fallback;
		}
		return h('div', {
			className: componentStyles.errorCard,
			role: 'alert',
			'data-pakki-error-boundary': this.props.label ?? 'route',
		},
		h('div', { className: componentStyles.errorIconWrap },
			h(PakkiSystemIcon, { type: 'error', inline: true }),
		),
		h('div', { className: componentStyles.errorTitle }, pakkiI18n.ts.somethingHappened),
		h('div', { className: componentStyles.errorDetail }, this.state.error.message || pakkiI18n.ts.error),
		h('button', {
			type: 'button',
			className: componentStyles.errorRetryBtn,
			onClick: this.handleRetry,
		}, pakkiI18n.ts.retry),
		);
	}
}
