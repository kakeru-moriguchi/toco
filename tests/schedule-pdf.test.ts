import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { NextRequest } from 'next/server';
import { rehearsalDb } from './helpers/rehearsalDb';
import { schedulePdfModel, schedulePdfFilename, scheduleTime, tournamentSchedulePdfModel, schedulePdfRows } from '../src/lib/schedulePdfModel';
import { createSchedulePdf } from '../src/lib/schedulePdf';
import { planBracket } from '../src/lib/bracket';
import type { TournamentState } from '../src/lib/types';

test('tournament-wide schedule PDFs combine divisions and preserve court/time order, breaks, scope and authentication', async () => {
  const local = await rehearsalDb();
  const previous = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY, secret: process.env.ADMIN_SESSION_SECRET };
  process.env.NEXT_PUBLIC_SUPABASE_URL = local.url;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'rehearsal-only';
  process.env.ADMIN_SESSION_SECRET = 'rehearsal-only';
  try {
    const { getState, ensureLeagues, regenerateLeagueMatches } = await import('../src/lib/data');
    const { createSessionToken } = await import('../src/lib/auth');
    const { GET } = await import('../src/app/api/admin/schedule/pdf/route');
    const { rows: [t] } = await local.db.query<{ id: string }>(`insert into tournaments(name,event_date,venue,courts,schedule_blocks) values('TOCO PDF検証大会','2026-12-20','清武体育館',array['1','2','3','4','5','6','7','8'],'[{"label":"レクリエーション","start_time":"13:00","end_time":"13:30"}]') returning id`);
    const token = await createSessionToken();
    const states: TournamentState[] = [];
    const request = (d: string, auth = true) => new NextRequest(`http://127.0.0.1/api/admin/schedule/pdf?tournament_id=${t.id}&division_id=${d}`, { headers: auth ? { Cookie: `rb_admin=${token}` } : {} });
    for (const [index, spec] of [{ name: '初中級部門', leagues: 4 }, { name: '中上級部門', leagues: 2 }, { name: '50歳以上', leagues: 1 }].entries()) {
      const { rows: [d] } = await local.db.query<{ id: string }>('insert into divisions(tournament_id,name,league_count) values($1,$2,$3) returning id', [t.id, spec.name, spec.leagues]);
      const leagues = await ensureLeagues(t.id, d.id, spec.leagues);
      for (let i = 0; i < spec.leagues * 5; i++) await local.db.query('insert into teams(tournament_id,division_id,league_id,name) values($1,$2,$3,$4)', [t.id, d.id, leagues[Math.floor(i / 5)].id, `${spec.name}・長いチーム名の折り返しを確認するチーム${i + 1}`]);
      await regenerateLeagueMatches(t.id, d.id);
      if (index < 2) {
        await local.db.query("insert into matches(tournament_id,division_id,stage,tier_key,round,team_a_label,team_b_label,court,scheduled_at,duration_minutes,match_no) values($1,$2,'bracket','A',2,'①リーグ1位','準決勝2の勝者','8','15:45',15,80),($1,$2,'bracket','A',1,'初戦敗退者A','初戦敗退者B','8','16:00',45,81)", [t.id, d.id]);
        await local.db.query('update matches set is_consolation=true where division_id=$1 and match_no=81', [d.id]);
      }
      const state = await getState(t.id, d.id);
      states.push(state);
      // 未設定・同一枠の複数試合・別部門混入・取り消し済みをモデルでも追試する。
      state.matches[0].scheduled_at = '';
      const original = JSON.stringify(state);
      const model = schedulePdfModel(state);
      assert.equal(model.entries.length, spec.leagues * 10 + (index < 2 ? 2 : 0));
      assert.equal(model.scheduled.length + model.unassigned.length, model.entries.length);
      assert.equal(model.blocks[0].label, 'レクリエーション');
      assert.ok(model.unassigned.some(e => e.id === state.matches[0].id));
      assert.equal(model.entries.find(e => e.number === 80)?.lines[1], index < 2 ? '15:45 - 16:00（15分）' : undefined);
      const mixed = { ...state, matches: [...state.matches, { ...state.matches[0], id: 'foreign', division_id: 'another' }, { ...state.matches[0], id: 'void', consolation_void: true }] };
      assert.equal(schedulePdfModel(mixed).entries.length, model.entries.length);
      const bytes = await createSchedulePdf(state, new Date('2026-12-15T03:00:00Z'));
      const doc = await PDFDocument.load(bytes);
      assert.ok(doc.getPageCount() >= 1);
      assert.ok(doc.getPages().every(p => p.getWidth() > p.getHeight()));
      assert.ok(doc.getTitle()?.includes(spec.name));
      assert.equal(JSON.stringify(state), original);
      if (process.env.WRITE_SCHEDULE_SAMPLES === '1') {
        await mkdir('tmp/pdfs', { recursive: true });
        await writeFile(`tmp/pdfs/schedule-${index}.pdf`, bytes);
      }
      const before = await local.db.query('select id,court,scheduled_at,sets,approval_status from matches order by id');
      assert.equal((await GET(request(d.id, false))).status, 401);
      const response = await GET(request(d.id));
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('Content-Type'), 'application/pdf');
      assert.match(response.headers.get('Content-Disposition')!, /filename\*=UTF-8''/);
      assert.match(response.headers.get('Cache-Control')!, /no-store/);
      assert.ok((await response.arrayBuffer()).byteLength > 1000);
      // 部門の指定・選択状態によらず大会全体を出力する。
      const regardlessOfSelection = await GET(request('00000000-0000-0000-0000-000000000001'));
      assert.equal(regardlessOfSelection.status, 200);
      assert.match(regardlessOfSelection.headers.get('Content-Disposition')!, /%E5%85%A8%E4%BD%93/);
      assert.deepEqual(await local.db.query('select id,court,scheduled_at,sets,approval_status from matches order by id'), before);
    }
    const all = tournamentSchedulePdfModel(states);
    assert.equal(all.entries.length, 74);
    assert.equal(all.scheduled.length + all.unassigned.length, 74);
    assert.equal(all.blocks.length, 1);
    assert.deepEqual(schedulePdfRows(all).map(r => r.number), Array.from({ length: all.times.length + all.blocks.length }, (_, i) => i + 1));
    assert.ok(all.courts.includes('8'));
    const sameTimeBreak = { ...all, blocks: [{ label: '休憩', start_time: all.clock(all.times[0]), end_time: '10:00' }] };
    assert.equal(schedulePdfRows(sameTimeBreak)[0].block.startsWith('休憩'), true);
    assert.equal(schedulePdfRows(sameTimeBreak)[1].number, 2);
    for (const state of states) assert.ok(all.entries.some(e => e.divisionId === state.division.id && e.lines[0].includes(`【${state.division.name}】`)));
    for (const time of all.times) assert.equal(all.scheduled.filter(e => e.start === time).length, states.flatMap(s => schedulePdfModel(s).scheduled).filter(e => e.start === time).length);
    const disabled = { ...states[0], division: { ...states[0].division, id: 'disabled', is_active: false } };
    assert.equal(tournamentSchedulePdfModel([...states, disabled]).entries.length, 74);
    assert.throws(() => tournamentSchedulePdfModel([states[0], { ...states[1], tournament: { ...states[1].tournament, id: 'other' } }]), /別大会/);
    assert.throws(() => tournamentSchedulePdfModel([states[0], states[0]]), /重複/);
    const allPdf = await createSchedulePdf(states, new Date('2026-12-15T03:00:00Z'));
    assert.match((await PDFDocument.load(allPdf)).getTitle()!, /全体/);
    assert.ok((await PDFDocument.load(allPdf)).getPages().every(p => Math.abs(p.getWidth() - 1190.55) < 1 && Math.abs(p.getHeight() - 841.89) < 1));
    await verifyCompactOverview(states);
    if (process.env.WRITE_SCHEDULE_SAMPLES === '1') await writeFile('tmp/pdfs/schedule-overall.pdf', allPdf);
    assert.equal((await GET(new NextRequest(`http://127.0.0.1/api/admin/schedule/pdf?tournament_id=invalid`, { headers: { Cookie: `rb_admin=${token}` } }))).status, 400);
    assert.equal(scheduleTime('9:00'), scheduleTime('09:00'));
    assert.equal(scheduleTime('09:75'), null);
    assert.equal(scheduleTime('unknown'), null);
    assert.ok(!schedulePdfFilename('大会/1', '初中級:部門').includes('/'));
  } finally {
    for (const [key, value] of Object.entries({ NEXT_PUBLIC_SUPABASE_URL: previous.url, SUPABASE_SERVICE_ROLE_KEY: previous.key, ADMIN_SESSION_SECRET: previous.secret })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await local.close();
  }
});

/** 20・10・5チーム、順位別5枠と6チームのBYEを含む実描画。すべてローカルの仮データ。 */
async function verifyCompactOverview(source: TournamentState[]) {
  let sequence = 0;
  const compact = source.map((state, index) => {
    const tier = (key: string, name: string) => ({ key, name, mode: 'top' as const, from_rank: 1, to_rank: 1, bottom_count: 1, format: 'bracket' as const, third_place: false });
    const tiers = index === 0 ? Array.from({ length: 5 }, (_, i) => tier(`rank${i + 1}`, `${i + 1}位トーナメント`)) : index === 1 ? [tier('upper', '上位トーナメント'), tier('lower', '下位トーナメント')] : [];
    const teams = state.teams.map((t, i) => ({ ...t, name: `チーム${i + 1}` }));
    const matches = state.matches.filter(m => m.stage === 'league').map(m => ({ ...m }));
    for (const spec of tiers) {
      const count = spec.key === 'upper' ? 6 : 4;
      const plan = planBracket(teams.slice(0, count).map((t, i) => ({ teamId: t.id, teamName: t.name, leagueName: `${i % 2}`, rankInLeague: i + 1, label: t.name })), { thirdPlaceMatch: false });
      for (const p of plan) matches.push({ ...state.matches[0], id: `${state.division.id}-${spec.key}-${p.key}`, stage: 'bracket', league_id: null, tier_key: spec.key,
        round: p.round, bracket_index: p.bracketIndex, team_a_id: p.teamAId, team_b_id: p.teamBId, team_a_label: p.teamALabel, team_b_label: p.teamBLabel,
        next_match_id: p.nextKey ? `${state.division.id}-${spec.key}-${p.nextKey}` : null, next_slot: p.nextSlot });
    }
    for (const m of matches) {
      const n = sequence++, start = 9 * 60 + 15 + 30 * Math.floor(n / 8);
      m.scheduled_at = `${String(Math.floor(start / 60)).padStart(2, '0')}:${String(start % 60).padStart(2, '0')}`;
      m.court = String(n % 8 + 1); m.match_no = n + 1;
    }
    return { ...state, teams, matches, division: { ...state.division, finals_enabled: index < 2, bracket_tiers: tiers } };
  });
  const original = JSON.stringify(compact);
  const pdf = await createSchedulePdf(compact);
  if (process.env.WRITE_SCHEDULE_SAMPLES === '1') await writeFile('tmp/pdfs/schedule-compact-overview.pdf', pdf);
  assert.equal((await PDFDocument.load(pdf)).getPageCount(), 1, '8コート・通常のチーム名はA3の1ページに収まる');
  assert.equal(JSON.stringify(compact), original, 'PDF生成は試合・部門・チームを変更しない');
  const unusedCourt = compact.map(s => ({ ...s, division: { ...s.division, courts: ['1', '2', '3', '4', '5', '6', '7', '8', '9'] } }));
  assert.ok(tournamentSchedulePdfModel(unusedCourt).courts.includes('9'), '未使用の設定済みコートも省略しない');
  assert.equal((await PDFDocument.load(await createSchedulePdf(unusedCourt))).getPageCount(), 2, '9面以上はコートを分け、進行順は共通にする');
}
