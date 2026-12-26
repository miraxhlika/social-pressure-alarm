import type { CheckpointAttention } from '../types/alarm';
import { getMinGraceSeconds } from './attention-plan';
import { formatGracePeriodLabel } from './checkpoint-templates';

/**
 * How long there is to check in. Saved in seconds, chosen in minutes. No React
 * Native imports so Deno can test it.
 */

const WINDOW_PRESETS = [120, 300, 600, 900] as const;

/** `saved` is what the checkpoint opened with. One of 90 seconds stays a choice, because minutes can't say it. */
export function getWindowChoices(attention: CheckpointAttention, saved: number) {
  const isOdd = Number.isInteger(saved) && saved % 60 !== 0;

  return [...WINDOW_PRESETS, ...(isOdd ? [saved] : [])]
    .filter((seconds) => seconds >= getMinGraceSeconds(attention))
    .sort((left, right) => left - right)
    .map((seconds) => ({ seconds, label: formatGracePeriodLabel(seconds) }));
}

/** What the minutes field shows. Empty when it isn't a whole number of them. */
export function showWindowMinutes(windowSeconds: string) {
  const seconds = Number.parseInt(windowSeconds, 10);
  return Number.isFinite(seconds) && seconds % 60 === 0 ? String(seconds / 60) : '';
}

/** Typed minutes, as the form keeps them. Anything but figures is dropped. */
export function readWindowMinutes(text: string) {
  const digits = text.replace(/\D/g, '');
  return digits ? String(Number(digits) * 60) : '';
}

function count(value: number, unit: string) {
  return `${value} ${unit}${value === 1 ? '' : 's'}`;
}

/** In a sentence: "10 minutes", "2 hours and 30 minutes". */
export function describeWindow(seconds: number) {
  const hours = seconds >= 7200 ? Math.floor(seconds / 3600) : 0;
  const minutes = Math.floor((seconds - hours * 3600) / 60);
  const parts = [
    hours ? count(hours, 'hour') : '',
    minutes ? count(minutes, 'minute') : '',
    seconds % 60 ? count(seconds % 60, 'second') : '',
  ].filter(Boolean);

  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] ?? '';
}
