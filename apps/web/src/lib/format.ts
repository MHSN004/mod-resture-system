import { formatPKR } from '@mrs/shared-types';

export const pkr = (paisa: number | null | undefined) => formatPKR(Math.round(paisa ?? 0));

/** Paisa → rupees number for form inputs. */
export const toRupees = (paisa: number) => Math.round(paisa) / 100;

export function time(d: string | Date): string {
  return new Date(d).toLocaleTimeString('en-PK', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Karachi' });
}

export function dateTime(d: string | Date): string {
  return new Date(d).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Karachi' });
}

export function day(d: string | Date): string {
  return new Date(d).toLocaleDateString('en-PK', { dateStyle: 'medium', timeZone: 'Asia/Karachi' });
}

/** "5 min" since a time (kitchen ticket age). */
export function ago(d: string | Date, now = Date.now()): string {
  const mins = Math.max(0, Math.floor((now - new Date(d).getTime()) / 60_000));
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

export const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 1 : 0)}%`;

export function label(s: string | null | undefined): string {
  if (!s) return '';
  return s
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function todayPk(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
}
