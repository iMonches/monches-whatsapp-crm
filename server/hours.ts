import { all, get, run } from './db.js';
import { jsonParse, nowIso } from './lib.js';

export const WEEKDAYS = [
  { day: 1, label: 'Segunda-feira' }, { day: 2, label: 'Terça-feira' }, { day: 3, label: 'Quarta-feira' },
  { day: 4, label: 'Quinta-feira' }, { day: 5, label: 'Sexta-feira' }, { day: 6, label: 'Sábado' }, { day: 0, label: 'Domingo' },
];

export function getSetting<T = any>(orgId: string, key: string, fallback: T): T {
  const row = get<{ value: string }>('SELECT value FROM settings WHERE org_id = ? AND key = ?', orgId, key);
  return row ? jsonParse<T>(row.value, fallback) : fallback;
}

export function setSetting(orgId: string, key: string, value: any) {
  run(
    `INSERT INTO settings (org_id, key, value, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(org_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    orgId, key, JSON.stringify(value), nowIso(),
  );
}

export function getTimezone(orgId: string): string {
  return getSetting(orgId, 'timezone', 'America/Sao_Paulo');
}

export function getHoursConfig(orgId: string) {
  return all('SELECT * FROM business_hours WHERE org_id = ? ORDER BY day_of_week', orgId);
}

function zonedParts(date: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    day: weekdayMap[parts.weekday] ?? date.getUTCDay(),
    time: `${parts.hour}:${parts.minute}`,
    date: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

export function businessStatus(orgId: string, date = new Date()) {
  const tz = getTimezone(orgId);
  const local = zonedParts(date, tz);
  const holiday = get('SELECT name FROM holidays WHERE org_id = ? AND date = ?', orgId, local.date);
  if (holiday) return { open: false, reason: `Feriado: ${holiday.name}`, local, tz };
  const row = get<any>('SELECT * FROM business_hours WHERE org_id = ? AND day_of_week = ?', orgId, local.day);
  if (!row || !row.is_open) return { open: false, reason: 'Dia sem expediente', local, tz };
  if (local.time < row.open_time || local.time >= row.close_time) return { open: false, reason: 'Fora do horário de funcionamento', local, tz };
  if (row.break_start && row.break_end && local.time >= row.break_start && local.time < row.break_end) {
    return { open: false, reason: 'Intervalo de almoço', local, tz };
  }
  return { open: true, reason: 'Dentro do horário de funcionamento', local, tz };
}

export function describeHours(orgId: string): string {
  const rows = getHoursConfig(orgId);
  if (!rows.length) return 'Horário comercial não configurado.';
  const lines = WEEKDAYS.map(({ day, label }) => {
    const r = rows.find((x: any) => x.day_of_week === day);
    if (!r || !r.is_open) return `${label}: fechado`;
    const br = r.break_start && r.break_end ? ` (intervalo ${r.break_start}–${r.break_end})` : '';
    return `${label}: ${r.open_time}–${r.close_time}${br}`;
  });
  const holidays = all<any>('SELECT date, name FROM holidays WHERE org_id = ? ORDER BY date', orgId);
  const tz = getTimezone(orgId);
  return `Fuso horário: ${tz}. ${lines.join('; ')}.${holidays.length ? ' Feriados: ' + holidays.map((h) => `${h.date} (${h.name})`).join(', ') + '.' : ''}`;
}
