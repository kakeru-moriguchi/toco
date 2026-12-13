import assert from "node:assert/strict";
import test from "node:test";
import { normalizeSets, playsAllGames, totalPoints, validatePendingSets, validateSets } from "../src/lib/score";

test("single-set result selects the winner and totals points", () => {
  const result = validateSets([{ a: 11, b: 7 }], 1);
  assert.equal(result.ok, true);
  assert.equal(result.winner, "a");
  assert.deepEqual(result.totalPoints, { a: 11, b: 7 });
});

test("three-game format requires all games and counts the game winner", () => {
  assert.equal(validateSets([{ a: 11, b: 7 }, { a: 11, b: 5 }], 2).ok, false);
  const result = validateSets([{ a: 11, b: 7 }, { a: 8, b: 11 }, { a: 11, b: 9 }], 2);
  assert.equal(result.ok, true);
  assert.equal(result.winner, "a");
  assert.deepEqual(result.setsWon, { a: 2, b: 1 });
  assert.deepEqual(result.totalPoints, { a: 30, b: 27 });
});

test("invalid and negative score input is normalized safely", () => {
  const sets = normalizeSets([{ a: -2, b: 11 }, null, { a: "7", b: "5" }, { a: "x", b: 1 }]);
  assert.deepEqual(sets, [{ a: 0, b: 11 }, { a: 7, b: 5 }]);
  assert.deepEqual(totalPoints(sets), { a: 7, b: 16 });
  assert.equal(validateSets([{ a: 10, b: 10 }], 1).ok, false);
});

test("knockout matches accept 2-0, 0-2, 2-1 and 1-2 while leagues still require all three games", () => {
  assert.equal(playsAllGames(2, 'bracket'), false);
  assert.equal(playsAllGames(2, 'league'), true);
  const winA = { a: 11, b: 7 }, winB = { a: 6, b: 11 };
  for (const [sets, winner] of [
    [[winA, winA], 'a'], [[winB, winB], 'b'],
    [[winA, winB, winA], 'a'], [[winB, winA, winB], 'b'],
  ] as const) {
    const check = validateSets([...sets], 2, 'bracket');
    assert.equal(check.ok, true);
    assert.equal(check.winner, winner);
    assert.deepEqual(check.totalPoints, totalPoints([...sets]));
  }
  assert.equal(validateSets([winA, winA], 2, 'league').ok, false);
  assert.equal(validateSets([winA, winA, winA], 2, 'league').ok, true);
  assert.equal(validateSets([winA, winA], 2).ok, false);
  assert.equal(validateSets([winA, winB], 2, 'bracket').ok, false);
  assert.equal(validateSets([winA], 2, 'bracket').ok, false);
  assert.equal(validateSets([winA, { a: 8, b: 8 }], 2, 'bracket').ok, false);
  assert.match(validateSets([winA, winA, winB], 2, 'bracket').error!, /第3セットは不要/);
  assert.match(validateSets([winB, winB, winA], 2, 'bracket').error!, /第3セットは不要/);
  assert.equal(validateSets([winA], 1, 'bracket').ok, true);
  assert.equal(validateSets([winA, winA], 3, 'bracket').ok, false);
  assert.equal(validateSets([winA, winA, winA], 3, 'bracket').ok, true);
});

test("legacy pending three-game knockout results remain approvable without allowing new extra sets", () => {
  const legacy = [{ a: 11, b: 5 }, { a: 11, b: 7 }, { a: 8, b: 11 }];
  assert.equal(validateSets(legacy, 2, 'bracket').ok, false);
  assert.equal(validatePendingSets(legacy, 2, 'bracket').ok, true);
  assert.deepEqual(validatePendingSets(legacy, 2, 'bracket').totalPoints, { a: 30, b: 23 });
  assert.equal(validatePendingSets([{ a: 11, b: 5 }, { a: 11, b: 7 }], 2, 'league').ok, false);
  assert.equal(validatePendingSets([{ a: 11, b: 5 }, { a: 11, b: 7 }, { a: 9, b: 9 }], 2, 'bracket').ok, false);
});

