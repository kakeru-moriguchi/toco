import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { rehearsalDb } from './helpers/rehearsalDb';
import type { Match, SetScore } from '../src/lib/types';

test('two-set knockout results pass reporting, rejection, approval, progression and admin correction without changing league rules', async () => {
  const local = await rehearsalDb();
  const previous = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY, secret: process.env.ADMIN_SESSION_SECRET };
  process.env.NEXT_PUBLIC_SUPABASE_URL = local.url;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'rehearsal-only';
  process.env.ADMIN_SESSION_SECRET = 'rehearsal-only-secret';
  try {
    const { hashTeamPin } = await import('../src/lib/teamResultAuth');
    const { POST: report } = await import('../src/app/api/matches/[id]/report/route');
    const { POST: admin } = await import('../src/app/api/admin/matches/route');
    const { createSessionToken } = await import('../src/lib/auth');
    const token = await createSessionToken();
    const { rows: [tournament] } = await local.db.query<{ id: string }>("insert into tournaments(name,sets_to_win) values('トーナメントの2セット先取検証',3) returning id");
    const read = async (id: string) => (await local.db.query<Match>('select * from matches where id=$1', [id])).rows[0];
    const post = (id: string, body: object) => report(new NextRequest(`http://127.0.0.1/api/matches/${id}/report`, { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
    const winA: SetScore = { a: 11, b: 5 }, winB: SetScore = { a: 7, b: 11 };
    for (const name of ['初中級部門', '中上級部門', '50+']) {
      const { rows: [division] } = await local.db.query<{ id: string }>('insert into divisions(tournament_id,name,sets_to_win,consolation_enabled) values($1,$2,2,false) returning id', [tournament.id, name]);
      const teams: string[] = [];
      for (let i = 0; i < 4; i++) {
        const { rows: [team] } = await local.db.query<{ id: string }>('insert into teams(tournament_id,division_id,name) values($1,$2,$3) returning id', [tournament.id, division.id, `${name}${i + 1}`]);
        teams.push(team.id);
        await local.db.query('insert into team_result_credentials(team_id,pin_hash) values($1,$2)', [team.id, hashTeamPin(i === 0 ? '0123' : '4567')]);
      }
      const insertMatch = async (stage: string, a: string | null, b: string | null, round: number | null, index: number | null, tier: string | null = null) => {
        const { rows: [match] } = await local.db.query<Match>('insert into matches(tournament_id,division_id,stage,team_a_id,team_b_id,round,bracket_index,tier_key) values($1,$2,$3,$4,$5,$6,$7,$8) returning *', [tournament.id, division.id, stage, a, b, round, index, tier]);
        return match;
      };
      const league = await insertMatch('league', teams[0], teams[1], null, null);
      const deniedLeague = await post(league.id, { team_id: teams[0], pin: '0123', sets: [winA, winA] });
      assert.equal(deniedLeague.status, 400);
      assert.match((await deniedLeague.json()).error, /すべて入力/);
      assert.equal((await read(league.id)).approval_status, 'none');
      assert.equal((await post(league.id, { team_id: teams[0], pin: '0123', sets: [winA, winA, winB] })).status, 200);
      assert.equal((await post(league.id, { action: 'approve', team_id: teams[1], pin: '4567' })).status, 200);
      const leagueBefore = await read(league.id);
      if (name === '50+') continue;

      // 決勝ラウンドの総当たりもリーグ形式なので、2-0では送信できない。
      const roundRobin = await insertMatch('league', teams[2], teams[3], null, null, 'round-robin');
      assert.equal((await post(roundRobin.id, { team_id: teams[2], pin: '4567', sets: [winA, winA] })).status, 400);

      const final = await insertMatch('bracket', null, null, 2, 0, 'upper');
      const semi = await insertMatch('bracket', teams[0], teams[1], 1, 0, 'upper');
      const otherSemi = await insertMatch('bracket', teams[2], teams[3], 1, 1, 'upper');
      await local.db.query("update matches set next_match_id=$1,next_slot='a' where id=$2", [final.id, semi.id]);
      await local.db.query("update matches set next_match_id=$1,next_slot='b' where id=$2", [final.id, otherSemi.id]);
      const submit = (sets: SetScore[]) => post(semi.id, { team_id: teams[0], pin: '0123', sets });
      assert.equal((await submit([winA, winB])).status, 400);
      assert.equal((await submit([winA, winA, winB])).status, 400);
      assert.equal((await submit([winA, winA])).status, 200);
      assert.equal((await read(semi.id)).score_a, null);
      assert.equal((await read(final.id)).team_a_id, null);
      assert.equal((await post(semi.id, { action: 'approve', team_id: teams[0], pin: '0123' })).status, 400);
      assert.equal((await post(semi.id, { action: 'reject', team_id: teams[1], pin: '4567', reason: '第2セットは11-8です' })).status, 200);
      assert.equal((await read(semi.id)).approval_status, 'rejected');
      assert.equal((await submit([winA, { a: 11, b: 8 }])).status, 200);
      assert.equal((await post(semi.id, { action: 'approve', team_id: teams[1], pin: '4567' })).status, 200);
      const approved = await read(semi.id);
      assert.equal(approved.status, 'done');
      assert.equal(approved.approval_status, 'approved');
      assert.equal(approved.score_a, 22);
      assert.equal(approved.score_b, 13);
      assert.equal(approved.sets.length, 2);
      assert.equal(approved.winner_team_id, teams[0]);
      assert.equal((await read(final.id)).team_a_id, teams[0]);
      const correct = (id: string) => admin(new NextRequest('http://127.0.0.1/api/admin/matches', {
        method: 'POST', headers: { Cookie: `rb_admin=${token}`, 'X-Tournament-Id': tournament.id, 'X-Division-Id': division.id },
        body: JSON.stringify({ action: 'result', id, sets: [winB, winB] }),
      }));
      assert.equal((await correct(league.id)).status, 400);
      assert.equal((await correct(semi.id)).status, 200);
      assert.equal((await read(semi.id)).winner_team_id, teams[1]);
      assert.equal((await read(final.id)).team_a_id, teams[1]);
      assert.deepEqual(await read(league.id), leagueBefore);

      // リリース前から保存されている3ゲーム結果は削除・再入力なしで承認できる。
      const legacySets = [winA, winA, winA];
      await local.db.query("update matches set approval_status='pending',pending_sets=$1::jsonb,pending_score_a=33,pending_score_b=15,pending_winner_team_id=$2 where id=$3", [JSON.stringify(legacySets), teams[2], otherSemi.id]);
      assert.equal((await post(otherSemi.id, { action: 'approve', team_id: teams[3], pin: '4567' })).status, 200);
      assert.deepEqual((await read(otherSemi.id)).sets, legacySets);
      assert.equal((await read(final.id)).team_b_id, teams[2]);
    }
  } finally {
    for (const [key, value] of Object.entries({ NEXT_PUBLIC_SUPABASE_URL: previous.url, SUPABASE_SERVICE_ROLE_KEY: previous.key, ADMIN_SESSION_SECRET: previous.secret })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await local.close();
  }
});
