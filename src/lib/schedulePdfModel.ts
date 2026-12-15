import { divisionCourts, divisionFinalsMinutes, divisionQualifyingMinutes } from './divisionFormat';
import { matchGroupName, sideName } from './view';
import type { TournamentState } from './types';

export function scheduleTime(value: string): number | null {
  const parts = /^(\d{1,2}):([0-5]\d)$/.exec(value.trim());
  return parts && Number(parts[1]) < 24 ? Number(parts[1]) * 60 + Number(parts[2]) : null;
}
function clock(value: number): string {
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}
export function schedulePdfFilename(tournament: string, division = '全体'): string {
  // eslint-disable-next-line no-control-regex -- ファイル名への制御文字混入を防ぐ。
  return `進行表_${tournament}_${division}`.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120) + '.pdf';
}

/** 部門ごとの表示名・試合時間を保ったまま、同じ大会のコートと時間に統合する。 */
export function tournamentSchedulePdfModel(states: TournamentState[]) {
  if (!states.length) throw new Error('対象の部門がありません。');
  const tournamentId = states[0].tournament.id;
  if (states.some(s => s.tournament.id !== tournamentId || s.division.tournament_id !== tournamentId)) throw new Error('別大会の進行表はまとめられません。');
  if (new Set(states.map(s => s.division.id)).size !== states.length) throw new Error('部門が重複しています。');
  const active = states.filter(s => s.division.is_active);
  const entries = active.flatMap(state => schedulePdfModel(state).entries.map(entry => ({ ...entry,
    divisionId: state.division.id, divisionName: state.division.name,
    lines: [`【${state.division.name}】 ${entry.lines[0]}`, ...entry.lines.slice(1)],
  }))).sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity) || a.court.localeCompare(b.court, 'ja', { numeric: true }) || a.number - b.number);
  const scheduled = entries.filter(e => e.start !== null && e.court);
  return { entries, scheduled, unassigned: entries.filter(e => e.start === null || !e.court),
    courts: [...new Set([...active.flatMap(s => divisionCourts(s.division, s.tournament).map(c => c.trim()).filter(Boolean)), ...scheduled.map(e => e.court)])].sort((a, b) => a.localeCompare(b, 'ja', { numeric: true })),
    times: [...new Set(scheduled.map(e => e.start!))].sort((a, b) => a - b),
    blocks: schedulePdfModel(states[0]).blocks, clock,
  };
}

/** PDFのための読み取り専用モデル。別大会・別部門や取り消し済み敗者戦は混ぜない。 */
export function schedulePdfModel(state: TournamentState) {
  const matches = state.matches.filter(m => m.tournament_id === state.tournament.id && m.division_id === state.division.id && !m.consolation_void);
  const scoped = { ...state, matches,
    teams: state.teams.filter(t => t.tournament_id === state.tournament.id && t.division_id === state.division.id),
    leagues: state.leagues.filter(l => l.tournament_id === state.tournament.id && l.division_id === state.division.id) };
  const entries = matches.map(m => {
    const start = scheduleTime(m.scheduled_at);
    const duration = m.duration_minutes ?? (m.stage === 'league' && !m.tier_key ? divisionQualifyingMinutes(state.division, state.tournament) : divisionFinalsMinutes(state.division, state.tournament));
    return { id: m.id, start, duration, court: m.court.trim(), number: m.match_no,
      divisionId: state.division.id, divisionName: state.division.name,
      groupKey: `${state.division.id}:${m.stage === 'league' && !m.tier_key ? m.league_id : m.tier_key}`,
      groupName: matchGroupName(m, scoped), match: m,
      lines: [`第${m.match_no}試合 / ${matchGroupName(m, scoped)}`,
        start === null ? `時刻：${m.scheduled_at || '未設定'}` : `${clock(start)} - ${clock(start + duration)}（${duration}分）`,
        sideName(m, 'a', scoped.teams), 'vs', sideName(m, 'b', scoped.teams)] };
  }).sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity) || a.number - b.number);
  const scheduled = entries.filter(e => e.start !== null && e.court);
  const unassigned = entries.filter(e => e.start === null || !e.court);
  const courts = [...new Set(scheduled.map(e => e.court))].sort((a, b) => a.localeCompare(b, 'ja', { numeric: true }));
  const times = [...new Set(scheduled.map(e => e.start!))].sort((a, b) => a - b);
  const blocks = state.tournament.schedule_blocks.filter(b => scheduleTime(b.start_time) !== null && scheduleTime(b.end_time) !== null);
  return { entries, scheduled, unassigned, courts, times, blocks, clock };
}

/** 表示上の順番だけを付ける。保存済みの時刻・試合番号は変更しない。 */
export function schedulePdfRows(model: ReturnType<typeof tournamentSchedulePdfModel>) {
  return [
    ...model.times.map(time => ({ time, block: '' })),
    ...model.blocks.map(b => ({ time: scheduleTime(b.start_time)!, block: `${b.label}（${b.start_time} - ${b.end_time}）` })),
  ].sort((a, b) => a.time - b.time || Number(Boolean(b.block)) - Number(Boolean(a.block)))
    .map((row, i) => ({ ...row, number: i + 1 }));
}
