/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

type Job<V> = { value: V; timer: NodeJS.Timeout };

export class CollapsedQueue<K, V> {
	private jobs = new Map<K, Job<V>>();
	constructor(private timeout: number, private collapse: (oldValue: V, newValue: V) => V, private perform: (key: K, value: V) => Promise<void>) {}

	enqueue(key: K, value: V) {
		const old = this.jobs.get(key);
		if (old) {
			this.jobs.set(key, { ...old, value: this.collapse(old.value, value) });
		} else {
			const timer = setTimeout(() => {
				const job = this.jobs.get(key)!;
				this.jobs.delete(key);
				this.perform(key, job.value);
			}, this.timeout);
			this.jobs.set(key, { value, timer });
		}
	}

	async performAllNow() {
		const entries = [...this.jobs.entries()];
		this.jobs.clear();
		for (const [, job] of entries) clearTimeout(job.timer);
		await Promise.allSettled(entries.map(([k, job]) => this.perform(k, job.value)));
	}
}
