"use client";

import { useMemo, useState } from "react";
import { AdminShell, Toast } from "@/components/AdminShell";
import { useTournamentState } from "@/lib/useTournamentState";
import { adminPost } from "@/lib/adminApi";
import { LoadingBlock, StatusBadge } from "@/components/ui";
import { matchGroupName, sideName, sortMatches } from "@/lib/view";
import { divisionCourts } from "@/lib/divisionFormat";
import { schedulePdfFilename } from "@/lib/schedulePdfModel";

export default function AdminSchedulePage() {
  const { state, loading, refresh } = useTournamentState("admin");
  const [busy, setBusy] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: "ok" | "error" } | null>(null);
  const [stage, setStage] = useState<"league" | "bracket">("league");
  const [startTime, setStartTime] = useState("");
  const [drafts, setDrafts] = useState<Record<string, { court?: string; scheduled_at?: string; match_no?: string; duration_minutes?: string }>>({});
  const [courtFilter, setCourtFilter] = useState<string>("all");
  const [manualLeagueId, setManualLeagueId] = useState("");
  const [manualTeamAId, setManualTeamAId] = useState("");
  const [manualTeamBId, setManualTeamBId] = useState("");
  const [manualMatchNo, setManualMatchNo] = useState("");
  const [manualTime, setManualTime] = useState("");
  const [manualCourt, setManualCourt] = useState("");

  const notify = (msg: string, tone: "ok" | "error" = "ok") => {
    setToast({ msg, tone });
    setTimeout(() => setToast(null), 3000);
  };

  const downloadPdf = async () => {
    if (!state || Object.keys(drafts).length) return;
    setGeneratingPdf(true);
    try {
      const response = await fetch(`/api/admin/schedule/pdf?${new URLSearchParams({ tournament_id: state.tournament.id, division_id: state.division.id })}`, { cache: 'no-store' });
      if (!response.ok) {
        const json = await response.json().catch(() => ({}));
        throw new Error(json.error ?? 'PDFを生成できませんでした。もう一度お試しください。');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = schedulePdfFilename(state.tournament.name, state.division.name);
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      notify('進行表PDFを生成しました');
    } catch (error) { notify(error instanceof Error ? error.message : 'PDFを生成できませんでした。', 'error'); }
    finally { setGeneratingPdf(false); }
  };

  const call = async (path: string, body: unknown, message: string): Promise<boolean> => {
    setBusy(true);
    try {
      await adminPost(path, body);
      await refresh();
      notify(message);
      return true;
    } catch (e) {
      notify(e instanceof Error ? e.message : "失敗しました", "error");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveDrafts = async (ids?: string[]) => {
    const targets = ids ?? Object.keys(drafts);
    const updates = targets.flatMap((id) => {
      const draft = drafts[id];
      return draft ? [{ id, ...draft }] : [];
    });
    if (updates.length === 0) {
      notify("変更した項目がありません", "error");
      return;
    }
    const saved = await call(
      "/api/admin/matches",
      { action: "bulk_schedule", updates },
      updates.length === 1 ? "保存しました" : `${updates.length}試合をまとめて保存しました`
    );
    if (saved) {
      setDrafts((current) => {
        const next = { ...current };
        targets.forEach((id) => delete next[id]);
        return next;
      });
    }
  };

  const allMatches = useMemo(() => (state ? sortMatches(state.matches) : []), [state]);
  const qualifyingLeagueList = useMemo(
    () => (state ? state.leagues.filter((league) => league.tier_key === null) : []),
    [state]
  );
  const selectedLeagueId = manualLeagueId || qualifyingLeagueList[0]?.id || "";
  const selectableTeams = useMemo(
    () => (state ? state.teams.filter((team) => team.league_id === selectedLeagueId) : []),
    [state, selectedLeagueId]
  );
  const nextMatchNo = useMemo(
    () => allMatches.reduce((largest, match) => Math.max(largest, match.match_no), 0) + 1,
    [allMatches]
  );

  const createManualMatch = async () => {
    if (!selectedLeagueId) {
      notify("先に「チーム・リーグ分け」でリーグを用意してください", "error");
      return;
    }
    if (!manualTeamAId || !manualTeamBId) {
      notify("対戦する2チームを選んでください", "error");
      return;
    }
    if (manualTeamAId === manualTeamBId) {
      notify("異なる2チームを選んでください", "error");
      return;
    }

    const matchNo = manualMatchNo.trim() || String(nextMatchNo);
    const saved = await call(
      "/api/admin/matches",
      {
        action: "create",
        league_id: selectedLeagueId,
        team_a_id: manualTeamAId,
        team_b_id: manualTeamBId,
        match_no: matchNo,
        scheduled_at: manualTime,
        court: manualCourt || (state ? divisionCourts(state.division, state.tournament)[0] : "") || "",
      },
      "第" + matchNo + "試合を作成しました"
    );
    if (saved) {
      setManualTeamAId("");
      setManualTeamBId("");
      setManualMatchNo(String(Number(matchNo) + 1));
    }
  };

  /** コート名の一覧（進行表がコート別になったので、ここでも絞り込めるようにする） */
  const courtList = useMemo(() => {
    const set = new Set(allMatches.map((m) => m.court.trim()).filter(Boolean));
    return [...set].sort((a, b) => {
      const na = Number(a);
      const nb = Number(b);
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return a.localeCompare(b, "ja");
    });
  }, [allMatches]);

  const matches = useMemo(
    () => (courtFilter === "all" ? allMatches : allMatches.filter((m) => m.court.trim() === courtFilter)),
    [allMatches, courtFilter]
  );

  return (
    <AdminShell
      title="進行表の編集"
      description="試合の順番・開始時間・コート番号を調整できます。参加者の画面にもそのまま反映されます。"
    >
      {loading && !state && <LoadingBlock />}

      {state && (
        <div className="space-y-4">
          <section className="card space-y-3 p-4">
            <h2 className="text-sm font-black text-court-800">部門別の進行表PDF</h2>
            <p className="text-xs leading-relaxed text-ink-600">
              {state.division.name}の全試合を、時間とコートの一覧にまとめます。予選・決勝ラウンド・コンソレーションを含み、コートの絞り込みに関係なく出力します。
            </p>
            <button className="btn-primary w-full sm:w-auto" disabled={busy || generatingPdf || allMatches.length === 0 || Object.keys(drafts).length > 0} onClick={downloadPdf}>
              {generatingPdf ? 'PDFを生成中…' : 'この部門の進行表PDFを生成'}
            </button>
            {Object.keys(drafts).length > 0 && <p className="text-xs font-bold text-ink-600">未保存の変更があります。保存してからPDFを生成してください。</p>}
            {allMatches.length === 0 && <p className="text-xs text-ink-500">対戦カードを作成するとPDFを生成できます。</p>}
          </section>
          <section className="card space-y-3 p-4">
            <h2 className="text-sm font-black text-court-800">時間とコートの自動割り当て</h2>
            <p className="text-xs text-ink-500">
              現在の設定：開始 {state.tournament.start_time} / 予選1試合 {state.tournament.minutes_per_match}分 / コート{" "}
              {divisionCourts(state.division, state.tournament).join("・")}（部門別設定）
            </p>
            <div className="grid gap-2 sm:grid-cols-3">
              <select className="field" value={stage} onChange={(e) => setStage(e.target.value as "league" | "bracket")}>
                <option value="league">リーグ戦</option>
                <option value="bracket">決勝トーナメント</option>
              </select>
              <input
                className="field"
                placeholder={`開始時刻（未入力なら ${state.tournament.start_time}）`}
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
              <button
                className="btn-primary"
                disabled={busy}
                onClick={() => {
                  const hasSchedule = state.matches.some((match) =>
                    (stage === "league" ? match.stage === "league" && match.tier_key === null : !(match.stage === "league" && match.tier_key === null)) &&
                    Boolean(match.scheduled_at || match.court)
                  );
                  if (hasSchedule && !confirm("作成済みの進行表を上書きします。手動調整した時刻・コートも置き換わります。続けますか？")) return;
                  void call(
                    "/api/admin/actions",
                    { action: "auto_schedule", stage, startTime: startTime || undefined, confirmOverwrite: hasSchedule },
                    "自動で割り当てました"
                  );
                }}
              >
                自動で割り当てる
              </button>
            </div>
            <p className="text-xs text-ink-500">
              同じチームが重ならないように、コートへ順番に割り当てます。手直しは下の一覧から行えます。
            </p>
            <p className="rounded-xl bg-court-50 px-3 py-2 text-xs text-ink-700">
              参加者の進行表は<strong>コート別の順番</strong>で表示されます（予定時刻は表示されません）。
              下の「時刻」は主催者の手元用です。空欄でも問題ありません。
            </p>
          </section>

          <section className="card space-y-3 border-2 border-court-300 p-4">
            <div>
              <h2 className="text-sm font-black text-court-800">対戦カードを最初から手動で作成</h2>
              <p className="mt-1 text-xs leading-relaxed text-ink-600">
                リーグと対戦する2チームを選び、試合番号・時刻・コートを指定して1試合ずつ追加できます。
              </p>
            </div>

            <label className="text-xs font-bold text-court-800">
              リーグ
              <select
                className="field mt-1"
                value={selectedLeagueId}
                onChange={(e) => {
                  setManualLeagueId(e.target.value);
                  setManualTeamAId("");
                  setManualTeamBId("");
                }}
              >
                {qualifyingLeagueList.length === 0 && <option value="">リーグがありません</option>}
                {qualifyingLeagueList.map((league) => (
                  <option key={league.id} value={league.id}>
                    {league.name}リーグ
                  </option>
                ))}
              </select>
            </label>

            <div className="grid gap-2 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
              <label className="text-xs font-bold text-court-800">
                チームA
                <select
                  className="field mt-1"
                  value={manualTeamAId}
                  onChange={(e) => setManualTeamAId(e.target.value)}
                >
                  <option value="">選んでください</option>
                  {selectableTeams.map((team) => (
                    <option key={team.id} value={team.id} disabled={team.id === manualTeamBId}>
                      {team.name}
                    </option>
                  ))}
                </select>
              </label>
              <span className="hidden pb-3 text-center text-xs font-black text-ink-500 sm:block">vs</span>
              <label className="text-xs font-bold text-court-800">
                チームB
                <select
                  className="field mt-1"
                  value={manualTeamBId}
                  onChange={(e) => setManualTeamBId(e.target.value)}
                >
                  <option value="">選んでください</option>
                  {selectableTeams.map((team) => (
                    <option key={team.id} value={team.id} disabled={team.id === manualTeamAId}>
                      {team.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {selectedLeagueId && selectableTeams.length < 2 && (
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
                このリーグにはチームが2組以上ありません。「チーム・リーグ分け」で先に所属を設定してください。
              </p>
            )}

            <div className="grid grid-cols-3 gap-2">
              <label className="text-xs font-bold text-court-800">
                試合番号
                <input
                  className="field mt-1 h-11 text-center tabular-nums"
                  inputMode="numeric"
                  placeholder={String(nextMatchNo)}
                  value={manualMatchNo}
                  onChange={(e) => setManualMatchNo(e.target.value.replace(/[^0-9]/g, ""))}
                />
              </label>
              <label className="text-xs font-bold text-court-800">
                時刻
                <input
                  className="field mt-1 h-11 text-center"
                  type="time"
                  value={manualTime}
                  onChange={(e) => setManualTime(e.target.value)}
                />
              </label>
              <label className="text-xs font-bold text-court-800">
                コート
                <input
                  className="field mt-1 h-11 text-center"
                  list="manual-court-options"
                  placeholder={divisionCourts(state.division, state.tournament)[0] || "1"}
                  value={manualCourt}
                  onChange={(e) => setManualCourt(e.target.value)}
                />
                <datalist id="manual-court-options">
                  {divisionCourts(state.division, state.tournament).map((court) => (
                    <option key={court} value={court} />
                  ))}
                </datalist>
              </label>
            </div>

            <button
              className="btn-primary w-full"
              disabled={busy || selectableTeams.length < 2 || !manualTeamAId || !manualTeamBId}
              onClick={createManualMatch}
            >
              {busy ? "作成中…" : "この対戦カードを追加"}
            </button>
          </section>

          <section className="card space-y-3 border border-court-200 p-4">
            <div>
              <h2 className="text-sm font-black text-court-800">作成済みの進行表を手動で変更</h2>
              <p className="mt-1 text-xs leading-relaxed text-ink-600">
                下の試合ごとに、試合番号・開始時刻・コートを直接変更できます。
                変更した項目はまとめて保存できます。
              </p>
            </div>
            <button
              className="btn-primary w-full"
              disabled={busy || Object.keys(drafts).length === 0}
              onClick={() => saveDrafts()}
            >
              {Object.keys(drafts).length === 0
                ? "変更するとまとめて保存できます"
                : `変更した ${Object.keys(drafts).length}試合をまとめて保存`}
            </button>
          </section>

          {courtList.length > 0 && (
            <div className="scroll-x -mx-1 flex gap-2 px-1">
              <button
                onClick={() => setCourtFilter("all")}
                className={`btn btn-sm shrink-0 ${
                  courtFilter === "all"
                    ? "bg-court-700 text-white"
                    : "bg-white text-court-800 ring-1 ring-court-200"
                }`}
              >
                全コート
              </button>
              {courtList.map((c) => (
                <button
                  key={c}
                  onClick={() => setCourtFilter(c)}
                  className={`btn btn-sm shrink-0 ${
                    courtFilter === c
                      ? "bg-court-700 text-white"
                      : "bg-white text-court-800 ring-1 ring-court-200"
                  }`}
                >
                  コート{c}
                </button>
              ))}
            </div>
          )}

          <ul className="space-y-2">
            {matches.map((m, i) => {
              const d = drafts[m.id] ?? {};
              return (
                <li key={m.id} className="card space-y-2 p-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-court-700">
                    <span className="text-ink-500">{matchGroupName(m, state)}</span>
                    <span className="ml-auto">
                      <StatusBadge status={m.status} approvalStatus={m.approval_status} />
                    </span>
                  </div>
                  <p className="text-sm font-bold">
                    {sideName(m, "a", state.teams)}
                    <span className="mx-2 text-ink-500">vs</span>
                    {sideName(m, "b", state.teams)}
                  </p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <label className="text-xs font-bold text-court-800">
                      試合番号
                      <input
                        className="field mt-1 h-11 text-center tabular-nums"
                        inputMode="numeric"
                        value={d.match_no ?? String(m.match_no)}
                        onChange={(e) =>
                          setDrafts((s) => ({ ...s, [m.id]: { ...d, match_no: e.target.value.replace(/[^0-9]/g, "") } }))
                        }
                      />
                    </label>
                    <label className="text-xs font-bold text-court-800">
                      時間（分）
                      <input
                        className="field mt-1 h-11 text-center"
                        inputMode="numeric"
                        value={d.duration_minutes ?? String(m.duration_minutes ?? state.tournament.minutes_per_match)}
                        onChange={(e) => setDrafts((s) => ({ ...s, [m.id]: { ...d, duration_minutes: e.target.value.replace(/[^0-9]/g, "") } }))}
                      />
                    </label>
                    <label className="text-xs font-bold text-court-800">
                      時刻
                      <input
                        className="field mt-1 h-11 text-center"
                        placeholder="09:00"
                        value={d.scheduled_at ?? m.scheduled_at}
                        onChange={(e) =>
                          setDrafts((s) => ({ ...s, [m.id]: { ...d, scheduled_at: e.target.value } }))
                        }
                      />
                    </label>
                    <label className="text-xs font-bold text-court-800">
                      コート
                      <input
                        className="field mt-1 h-11 text-center"
                        value={d.court ?? m.court}
                        onChange={(e) => setDrafts((s) => ({ ...s, [m.id]: { ...d, court: e.target.value } }))}
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="btn-primary btn-sm"
                      disabled={busy || !drafts[m.id]}
                      onClick={() => saveDrafts([m.id])}
                    >
                      この試合を保存
                    </button>
                    {/* コートで絞り込んでいるときは、そのコート内の隣と入れ替える */}
                    <button
                      className="btn-ghost btn-sm"
                      disabled={busy || i === 0}
                      onClick={() =>
                        call(
                          "/api/admin/matches",
                          { action: "move", id: m.id, targetId: matches[i - 1]?.id },
                          "順番を変更しました"
                        )
                      }
                    >
                      ↑ 前へ
                    </button>
                    <button
                      className="btn-ghost btn-sm"
                      disabled={busy || i === matches.length - 1}
                      onClick={() =>
                        call(
                          "/api/admin/matches",
                          { action: "move", id: m.id, targetId: matches[i + 1]?.id },
                          "順番を変更しました"
                        )
                      }
                    >
                      ↓ 後へ
                    </button>
                    {m.stage === "league" && m.tier_key === null && (
                      <button
                        className="btn-danger btn-sm ml-auto"
                        disabled={
                          busy ||
                          m.status !== "pending" ||
                          m.score_a !== null ||
                          m.score_b !== null ||
                          m.sets.length > 0
                        }
                        title={
                          m.status === "pending" && m.score_a === null && m.score_b === null && m.sets.length === 0
                            ? "この試合を削除"
                            : "結果を取り消して待機中に戻すと削除できます"
                        }
                        onClick={async () => {
                          const label =
                            "第" +
                            m.match_no +
                            "試合「" +
                            sideName(m, "a", state.teams) +
                            " vs " +
                            sideName(m, "b", state.teams) +
                            "」";
                          if (!confirm(label + "を削除しますか？\nこの操作は元に戻せません。")) return;
                          const deleted = await call(
                            "/api/admin/matches",
                            { action: "delete", id: m.id },
                            "試合を削除しました"
                          );
                          if (deleted) {
                            setDrafts((current) => {
                              const next = { ...current };
                              delete next[m.id];
                              return next;
                            });
                          }
                        }}
                      >
                        削除
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
            {matches.length === 0 && (
              <li className="card p-6 text-center text-sm text-ink-500">
                試合がありません。「対戦・結果」ページで対戦カードを作成してください。
              </li>
            )}
          </ul>

          {Object.keys(drafts).length > 0 && (
            <div className="sticky bottom-4 z-20">
              <button className="btn-primary w-full shadow-lg" disabled={busy} onClick={() => saveDrafts()}>
                {busy ? "保存中…" : `変更した ${Object.keys(drafts).length}試合をまとめて保存`}
              </button>
            </div>
          )}
        </div>
      )}
      <Toast message={toast?.msg ?? null} tone={toast?.tone} />
    </AdminShell>
  );
}
