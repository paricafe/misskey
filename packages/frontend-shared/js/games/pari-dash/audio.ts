/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Procedural Web Audio synth for Pari Cafe Dash (zero external audio files).
export class PariDashAudio {
	private ctx: AudioContext | null = null;
	private bgmTimer = 0;
	private bgmStep = 0;
	private bgmRunning = false;
	public sfxEnabled = true;
	public bgmEnabled = true;

	public unlock(): void {
		if (typeof window === 'undefined') return;
		const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
		if (!AudioCtor) return;
		if (!this.ctx) {
			try {
				this.ctx = new AudioCtor();
			} catch {
				return;
			}
		}
		if (this.ctx.state === 'suspended') {
			void this.ctx.resume().catch(() => undefined);
		}
	}

	public setBgmActive(active: boolean): void {
		if (active && this.bgmEnabled) {
			if (this.bgmRunning) return;
			this.unlock();
			this.bgmRunning = true;
			this.bgmStep = 0;
			this.scheduleBgmTick();
		} else {
			this.bgmRunning = false;
			if (this.bgmTimer) {
				window.clearTimeout(this.bgmTimer);
				this.bgmTimer = 0;
			}
		}
	}

	private scheduleBgmTick(): void {
		if (!this.bgmRunning || !this.bgmEnabled) return;
		if (this.ctx && this.ctx.state === 'running') {
			const now = this.ctx.currentTime;
			// Upbeat lavender cafe synthwave groove (138 BPM, 16th-note grid)
			const bassLine = [146.83, 146.83, 220.0, 146.83, 174.61, 174.61, 220.0, 164.81, 130.81, 130.81, 196.0, 130.81, 164.81, 196.0, 220.0, 196.0];
			const leadLine = [587.33, 0, 659.25, 0, 698.46, 0, 880.0, 0, 783.99, 0, 659.25, 0, 587.33, 659.25, 523.25, 0];
			const idx = this.bgmStep % 16;

			// Soft kick on beats 0, 4, 8, 12
			if (idx % 4 === 0) {
				this.playKick(now, 0.09);
			}
			// Bass pulse
			this.playTone(bassLine[idx]!, 'triangle', now, 0.11, 0.045, 0.005);
			// Sparkly cafe bell lead
			const lead = leadLine[idx]!;
			if (lead > 0) {
				this.playTone(lead, 'sine', now, 0.14, 0.028, 0.008);
			}
			this.bgmStep++;
		}
		this.bgmTimer = window.setTimeout(() => this.scheduleBgmTick(), 108);
	}

	private playKick(startTime: number, gainPeak: number): void {
		if (!this.ctx) return;
		const osc = this.ctx.createOscillator();
		const gain = this.ctx.createGain();
		osc.type = 'sine';
		osc.frequency.setValueAtTime(135, startTime);
		osc.frequency.exponentialRampToValueAtTime(42, startTime + 0.09);
		gain.gain.setValueAtTime(gainPeak, startTime);
		gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.1);
		osc.connect(gain);
		gain.connect(this.ctx.destination);
		osc.start(startTime);
		osc.stop(startTime + 0.11);
	}

	private playTone(
		freq: number,
		type: OscillatorType,
		startTime: number,
		duration: number,
		gainPeak: number,
		attack = 0.006,
		endFreq?: number,
	): void {
		if (!this.ctx) return;
		const osc = this.ctx.createOscillator();
		const gain = this.ctx.createGain();
		osc.type = type;
		osc.frequency.setValueAtTime(freq, startTime);
		if (endFreq !== undefined) {
			osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
		}
		gain.gain.setValueAtTime(0.0001, startTime);
		gain.gain.linearRampToValueAtTime(gainPeak, startTime + attack);
		gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
		osc.connect(gain);
		gain.connect(this.ctx.destination);
		osc.start(startTime);
		osc.stop(startTime + duration + 0.02);
	}

	public playStart(): void {
		if (!this.sfxEnabled) return;
		this.unlock();
		if (!this.ctx) return;
		const t = this.ctx.currentTime;
		this.playTone(523.25, 'triangle', t, 0.12, 0.09);
		this.playTone(659.25, 'triangle', t + 0.07, 0.14, 0.1);
		this.playTone(783.99, 'sine', t + 0.14, 0.22, 0.11);
	}

	public playNearMiss(combo: number): void {
		if (!this.sfxEnabled) return;
		this.unlock();
		if (!this.ctx) return;
		const t = this.ctx.currentTime;
		const base = 660 * Math.pow(1.06, Math.min(8, combo));
		this.playTone(base, 'sine', t, 0.12, 0.08, 0.004, base * 1.32);
		this.playTone(base * 1.5, 'triangle', t + 0.04, 0.14, 0.055);
	}

	public playMilestone(): void {
		if (!this.sfxEnabled) return;
		this.unlock();
		if (!this.ctx) return;
		const t = this.ctx.currentTime;
		[587.33, 739.99, 880, 1174.66].forEach((f, idx) => {
			this.playTone(f, 'sine', t + idx * 0.055, 0.18, 0.07);
		});
	}

	public playCrash(): void {
		if (!this.sfxEnabled) return;
		this.unlock();
		if (!this.ctx) return;
		const t = this.ctx.currentTime;
		this.playTone(220, 'sawtooth', t, 0.26, 0.12, 0.004, 58);
		this.playTone(145, 'square', t + 0.04, 0.24, 0.08, 0.004, 42);
	}

	public playNewRecord(): void {
		if (!this.sfxEnabled) return;
		this.unlock();
		if (!this.ctx) return;
		const t = this.ctx.currentTime;
		[523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
			this.playTone(f, 'triangle', t + idx * 0.07, 0.24, 0.09);
		});
	}

	public playNitroPickup(): void {
		if (!this.sfxEnabled) return;
		this.unlock();
		if (!this.ctx) return;
		const t = this.ctx.currentTime;
		this.playTone(340, 'sawtooth', t, 0.34, 0.085, 0.01, 1280);
		this.playTone(680, 'sine', t + 0.05, 0.32, 0.08, 0.01, 1760);
	}

	public playRamFlip(): void {
		if (!this.sfxEnabled) return;
		this.unlock();
		if (!this.ctx) return;
		const t = this.ctx.currentTime;
		this.playTone(180, 'triangle', t, 0.14, 0.12, 0.004, 72);
		this.playTone(760, 'sine', t + 0.02, 0.16, 0.08, 0.004, 1320);
	}

	public destroy(): void {
		this.setBgmActive(false);
		if (this.ctx) {
			void this.ctx.close().catch(() => undefined);
			this.ctx = null;
		}
	}
}
