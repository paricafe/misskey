/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useRef } from 'react';
import { i18n, tr } from '@/core/i18n.js';
import type { PakkiSoundEventKey, PakkiSoundPreset } from '@/core/pref-defaults.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { Button, SectionCard, Select, Slider, Switch } from '@/ui/index.js';
import { InfoBanner } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';

const SOUND_EVENTS: { key: PakkiSoundEventKey; label: string }[] = [
	{ key: 'note', label: 'New timeline note' },
	{ key: 'myNote', label: 'Note posted' },
	{ key: 'reply', label: 'New reply' },
	{ key: 'renote', label: 'New renote' },
	{ key: 'reaction', label: 'New reaction' },
	{ key: 'chat', label: 'Chat message' },
	{ key: 'notification', label: 'Notification' },
];

const SOUND_PRESET_OPTIONS: { value: PakkiSoundPreset; label: string }[] = [
	{ value: 'none', label: 'Silent (None)' },
	{ value: 'blip', label: 'Soft Blip' },
	{ value: 'pop', label: 'Crisp Pop' },
	{ value: 'chime', label: 'Warm Chime' },
	{ value: 'bell', label: 'Glass Bell' },
	{ value: 'soft', label: 'Gentle Tone' },
	{ value: 'ping', label: 'Bright Ping' },
];

const TONE_PROFILES: Record<Exclude<PakkiSoundPreset, 'none'>, { freq: number; endFreq: number; type: OscillatorType; dur: number }> = {
	blip: { freq: 620, endFreq: 780, type: 'sine', dur: 0.11 },
	pop: { freq: 440, endFreq: 720, type: 'triangle', dur: 0.09 },
	chime: { freq: 784, endFreq: 1046, type: 'sine', dur: 0.24 },
	bell: { freq: 988, endFreq: 1318, type: 'sine', dur: 0.28 },
	soft: { freq: 523, endFreq: 587, type: 'sine', dur: 0.16 },
	ping: { freq: 880, endFreq: 1175, type: 'triangle', dur: 0.18 },
};

export const SoundsSection = memo(() => {
	const soundEnabled = usePref('pakkiSoundEnabled');
	const masterVolume = usePref('pakkiSoundMasterVolume');
	const soundEvents = usePref('pakkiSoundEvents');
	const audioCtxRef = useRef<AudioContext | null>(null);

	const previewPreset = (preset: PakkiSoundPreset) => {
		if (preset === 'none' || typeof window === 'undefined' || !window.AudioContext) return;
		const profile = TONE_PROFILES[preset];
		const ctx = audioCtxRef.current ?? new window.AudioContext();
		audioCtxRef.current = ctx;
		if (ctx.state === 'suspended') {
			void ctx.resume();
		}
		const now = ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = profile.type;
		osc.frequency.setValueAtTime(profile.freq, now);
		osc.frequency.exponentialRampToValueAtTime(profile.endFreq, now + profile.dur);
		const peak = Math.max(0.02, Math.min(0.6, masterVolume * 0.35));
		gain.gain.setValueAtTime(0.001, now);
		gain.gain.exponentialRampToValueAtTime(peak, now + 0.015);
		gain.gain.exponentialRampToValueAtTime(0.0001, now + profile.dur);
		osc.connect(gain);
		gain.connect(ctx.destination);
		osc.start(now);
		osc.stop(now + profile.dur + 0.02);
	};

	return (
		<div className={styles.stack}>
			<InfoBanner icon="volume">
				Pakki synthesizes lightweight WebAudio cues directly in your browser without external audio fetches.
			</InfoBanner>

			<SectionCard title={tr(i18n.ts.sounds, 'Master Audio')} icon="volume">
				<div className={styles.stack}>
					<Switch
						label="Enable Pakki Sound Effects"
						checked={soundEnabled}
						onChange={(next) => commitPref('pakkiSoundEnabled', next)}
					/>
					<Slider
						label={tr(i18n.ts.volume, 'Master Volume')}
						min={0}
						max={1}
						step={0.05}
						value={masterVolume}
						disabled={!soundEnabled}
						formatValue={(v) => `${Math.round(v * 100)}%`}
						onChange={(next) => commitPref('pakkiSoundMasterVolume', next)}
					/>
				</div>
			</SectionCard>

			<SectionCard title="Event Cues" icon="music">
				<div className={styles.stack}>
					{SOUND_EVENTS.map((ev) => {
						const preset = soundEvents[ev.key] ?? 'none';
						return (
							<div key={ev.key} className={styles.listRow}>
								<div style={{ flex: 1, minWidth: 180 }}>
									<Select
										label={ev.label}
										value={preset}
										disabled={!soundEnabled}
										options={SOUND_PRESET_OPTIONS}
										onChange={(next) => commitPref('pakkiSoundEvents', { ...soundEvents, [ev.key]: next })}
									/>
								</div>
								<Button
									size="sm"
									icon="player-play"
									disabled={!soundEnabled || preset === 'none'}
									onClick={() => previewPreset(preset)}
								>
									{tr(i18n.ts.preview, 'Test')}
								</Button>
							</div>
						);
					})}
				</div>
			</SectionCard>
		</div>
	);
});
