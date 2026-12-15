import { PDFDocument, PageSizes, rgb, type PDFFont } from 'pdf-lib';
import { divisionTiers } from './divisionFormat';
import { formatDate } from './view';
import { schedulePdfRows, type tournamentSchedulePdfModel } from './schedulePdfModel';
import type { TournamentState } from './types';

type Model = ReturnType<typeof tournamentSchedulePdfModel>;
type Entry = Model['entries'][number];
const palette = ['F58360', '7FA8D1', 'F5D753', '59BA92', 'ADD36D', '67BED8', 'D392CF', 'F5B748', 'A187CC', '69B5DA'];
const color = (hex: string) => rgb(...hex.match(/../g)!.map(s => parseInt(s, 16) / 255) as [number, number, number]);
const ink = color('263746'), grid = color('AAB0B4'), white = rgb(1, 1, 1), gray = color('EDEFF0');

/** A3横の全体表。実データのみを描画し、時刻や組み合わせを推測・更新しない。 */
export function drawScheduleOverview(doc: PDFDocument, font: PDFFont, states: TournamentState[], model: Model, now: Date) {
  const [height, width] = PageSizes.A3;
  const margin = 32, leftWidth = 674, rightX = margin + leftWidth + 18, rightWidth = width - rightX - margin;
  const bottom = height - 48, leading = 8.5, fontSize = 7.5;
  const supported = new Set(font.getCharacterSet());
  const wrap = (value: string, w: number, size = fontSize): string[] => {
    // eslint-disable-next-line no-control-regex -- PDF命令に制御文字を渡さない。
    const clean = value.replace(/[\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim();
    const lines: string[] = []; let line = '';
    for (const char of clean) {
      if (!supported.has(char.codePointAt(0)!)) throw new Error(`PDFで表示できない文字「${char}」があります。チーム名などの表記を確認してください。`);
      if (line && font.widthOfTextAtSize(line + char, size) > w) { lines.push(line); line = ''; }
      line += char;
    }
    lines.push(line); return lines;
  };
  let page = doc.addPage([width, height]);
  const text = (s: string, x: number, top: number, size = fontSize) => page.drawText(s, { x, y: height - top - size, font, size, color: ink });
  const box = (x: number, top: number, w: number, h: number, fill = white) => page.drawRectangle({ x, y: height - top - h, width: w, height: h, color: fill, borderColor: grid, borderWidth: 0.45 });
  const line = (x1: number, y1: number, x2: number, y2: number) => page.drawLine({ start: { x: x1, y: height - y1 }, end: { x: x2, y: height - y2 }, color: ink, thickness: 0.65 });
  const center = (s: string, x: number, top: number, w: number, h: number, size = fontSize) => text(s, x + (w - font.widthOfTextAtSize(s, size)) / 2, top + (h - size) / 2 - 1, size);
  const groups = [...new Map(model.entries.map(e => [e.groupKey, e])).values()];
  const groupColors = new Map(groups.map((e, i) => [e.groupKey, color(palette[i % palette.length])]));
  let tableTop = 0;
  function heading(section: string) {
    page.drawRectangle({ x: 0, y: height - 6, width, height: 6, color: color('F88A45') });
    text('TOCO / EVENT OPERATIONS', margin, 22, 9);
    let top = 40;
    for (const s of wrap(states[0].tournament.name, width - 2 * margin, 19)) { text(s, margin, top, 19); top += 24; }
    text(section, margin, top + 3, 12); top += 23;
    for (const s of wrap([formatDate(states[0].tournament.event_date?.slice(0, 10) ?? null), states[0].tournament.venue].filter(Boolean).join(' / '), width - 2 * margin, 9)) { text(s, margin, top, 9); top += 13; }
    text(`全${model.entries.length}試合 / 左列は上からの進行順 / 保存済みの時刻・対戦を表示`, margin, top, 8);
    tableTop = top + 22;
  }
  heading('大会全体 進行表 / 全部門・コート共用');
  let tableY = tableTop, sideY = tableTop;
  function newPage(section: string) {
    page = doc.addPage([width, height]); heading(section); tableY = tableTop;
  }
  function headers(courts: string[]) {
    box(margin, tableY, 36, 24, ink);
    const cw = (leftWidth - 36) / courts.length;
    // コート名が長いときも文字を切らずに表示する。
    const h = Math.max(24, ...courts.map(c => wrap(`コート${c}`, cw - 8, 8).length * 10 + 8));
    box(margin, tableY, 36, h, ink);
    courts.forEach((c, i) => {
      const x = margin + 36 + cw * i;
      box(x, tableY, cw, h, ink);
      wrap(`コート${c}`, cw - 8, 8).forEach((s, j) => page.drawText(s, { x: x + 4, y: height - tableY - 5 - 8 - j * 10, font, size: 8, color: white }));
    }); tableY += h;
    return cw;
  }
  const rows = schedulePdfRows(model);
  const entryHeading = (e: Entry) => `第${e.number} / ${e.groupName.replace(/トーナメント/g, '').replace(/コンソレーション/g, 'コンソレ').trim()}`;
  const entryLines = (e: Entry, cw: number) => [
    ...wrap(entryHeading(e), cw - 8),
    ...wrap(`${model.clock(e.start!)} / ${e.duration}分`, cw - 8),
    ...wrap(`${e.lines[2]} vs ${e.lines[4]}`, cw - 8),
  ];
  for (let index = 0; index < model.courts.length; index += 8) {
    if (index > 0) newPage('大会全体 進行表 / コートの続き');
    const courts = model.courts.slice(index, index + 8);
    let cw = headers(courts);
    for (const row of rows) {
      const cells = row.block ? [wrap(row.block, leftWidth - 46)] : courts.map(c => model.scheduled.filter(e => e.start === row.time && e.court === c).flatMap((e, i) => [
        ...(i ? [{ value: '', entry: e, band: false }] : []),
        ...entryLines(e, cw).map((value, j) => ({ value, entry: e, band: j < wrap(entryHeading(e), cw - 8).length })),
      ]));
      if (row.block) {
        const lines = cells[0] as string[];
        const h = Math.max(24, lines.length * leading + 10);
        if (tableY + h > bottom) { newPage('大会全体 進行表 / 続き'); cw = headers(courts); }
        box(margin, tableY, 36, h, gray); center(String(row.number), margin, tableY, 36, h, 9);
        box(margin + 36, tableY, leftWidth - 36, h, gray);
        lines.forEach((s, j) => text(s, margin + 42, tableY + 5 + j * leading)); tableY += h;
        continue;
      }
      const columns = cells as { value: string; entry: Entry; band: boolean }[][];
      const count = Math.max(1, ...columns.map(c => c.length));
      let offset = 0;
      // 同時刻に複数の試合や長いチーム名があっても欠落させない。
      if (tableY + count * leading + 10 > bottom && count * leading + 10 < bottom - tableTop - 24) { newPage('大会全体 進行表 / 続き'); cw = headers(courts); }
      while (offset < count) {
        const capacity = Math.floor((bottom - tableY - 10) / leading);
        if (capacity < 1 || bottom - tableY < 32) { newPage('大会全体 進行表 / 続き'); cw = headers(courts); continue; }
        const length = Math.min(count - offset, capacity), h = Math.max(32, length * leading + 10);
        box(margin, tableY, 36, h); center(`${row.number}${offset ? ' 続' : ''}`, margin, tableY, 36, h, 9);
        columns.forEach((column, c) => {
          const x = margin + 36 + c * cw; box(x, tableY, cw, h);
          const slice = column.slice(offset, offset + length);
          if (!column.length) center('-', x, tableY, cw, h);
          slice.forEach((s, j) => {
            if (s.band) page.drawRectangle({ x: x + 0.5, y: height - tableY - 4 - (j + 1) * leading, width: cw - 1, height: leading, color: groupColors.get(s.entry.groupKey)! });
            text(s.value, x + 4, tableY + 4 + j * leading);
          });
        });
        tableY += h; offset += length;
        if (offset < count) { newPage('大会全体 進行表 / 続き'); cw = headers(courts); }
      }
    }
  }
  // 凡例とトーナメントは右欄へ。入りきらない場合は別ページへ続ける。
  page = doc.getPages()[0];
  function sideSpace(h: number) {
    if (sideY + h > bottom) { newPage('大会全体 進行表 / 部門・組み合わせの続き'); sideY = tableTop; }
  }
  sideSpace(18); text('部門・リーグ / 決勝ラウンドの色分け', rightX, sideY, 10); sideY += 22;
  const cardWidth = (rightWidth - 12) / 2;
  for (let i = 0; i < groups.length; i += 2) {
    const legends = groups.slice(i, i + 2).map(e => {
    const state = states.find(s => s.division.id === e.divisionId)!;
    const group = e.match.stage === 'league' && !e.match.tier_key ? `${state.leagues.find(l => l.id === e.match.league_id)?.name ?? ''}リーグ` : divisionTiers(state.division, state.tournament).find(t => t.key === e.match.tier_key)?.name ?? e.groupName;
    const label = `${e.divisionName} / ${group}`;
    return { e, lines: wrap(label, cardWidth - 12, 8) };
    });
    const h = Math.max(...legends.map(l => l.lines.length)) * 10 + 8;
    sideSpace(h);
    legends.forEach(({ e, lines }, col) => {
      const x = rightX + col * (cardWidth + 12);
      box(x, sideY, cardWidth, h, groupColors.get(e.groupKey));
      lines.forEach((s, j) => text(s, x + 6, sideY + 4 + j * 10, 8));
    }); sideY += h + 3;
  }
  sideY += 12;
  let columnY = [sideY, sideY];
  function cardSpace(h: number) {
    let col = columnY[0] <= columnY[1] ? 0 : 1;
    if (columnY[col] + h > bottom) {
      newPage('大会全体 進行表 / 部門・組み合わせの続き');
      columnY = [tableTop, tableTop]; col = 0;
    }
    const x = rightX + col * (cardWidth + 12), y = columnY[col];
    columnY[col] += h + 10;
    return { x, y };
  }
  for (const state of states.filter(s => s.division.is_active)) {
    for (const tier of state.division.finals_enabled ? divisionTiers(state.division, state.tournament) : []) {
      const matches = model.entries.filter(e => e.divisionId === state.division.id && e.match.tier_key === tier.key);
      const main = matches.filter(e => e.match.stage === 'bracket' && !e.match.is_consolation && !e.match.is_third_place);
      const title = wrap(`${state.division.name} / ${tier.name}`, cardWidth - 12, 9);
      const last = Math.max(1, ...main.map(e => e.match.round ?? 1));
      const drawable = main.length > 0 && main.every(e => e.match.bracket_index !== null) && last <= 6;
      const consolation = matches.filter(e => e.match.is_consolation).map(e => `第${e.number}`).join('・');
      const third = matches.filter(e => e.match.is_third_place).map(e => `第${e.number}`).join('・');
      const notes = [consolation && `コンソレ：${consolation}`, third && `3位決定戦：${third}`].filter(Boolean).join(' / ');
      const noteLines = wrap(drawable ? notes || '保存済みの組み合わせ / 部門内の試合番号' : matches.length ? `${tier.format === 'league' ? '総当たり / ' : ''}${matches.length}試合（左表・未設定別表を参照）` : '組み合わせ未作成（保存後に再生成してください）', cardWidth - 12, 7);
      const h = title.length * 12 + (drawable ? 30 + last * 14 : 12) + noteLines.length * 9 + 8;
      const { x, y } = cardSpace(h);
      box(x, y, cardWidth, h);
      title.forEach((s, i) => text(s, x + 6, y + 4 + i * 12, 9));
      const top = y + title.length * 12 + 17;
      if (drawable) {
        const span = cardWidth - 38, left = x + 19;
        const point = (e: Entry) => ({ x: left + ((e.match.bracket_index! + 0.5) / 2 ** (last - (e.match.round ?? 1))) * span, y: top + (last - (e.match.round ?? 1)) * 14 });
        for (const e of main) {
          const p = point(e);
          text(`第${e.number}`, p.x - 9, p.y - 9, 6);
          for (const [slot, direction] of [['a', -1], ['b', 1]] as const) {
            const child = main.find(c => c.match.next_match_id === e.id && c.match.next_slot === slot);
            if (child) { const q = point(child); line(p.x, p.y, q.x, p.y); line(q.x, p.y, q.x, q.y - 1); }
            else { const dx = span / 2 ** (last - (e.match.round ?? 1) + 2); line(p.x, p.y, p.x + direction * dx, p.y); line(p.x + direction * dx, p.y, p.x + direction * dx, p.y + 10); }
          }
        }
      }
      noteLines.forEach((s, i) => text(s, x + 6, y + h - noteLines.length * 9 - 5 + i * 9, 7));
    }
    if (!state.division.finals_enabled) {
      const lines = wrap(`${state.division.name}：リーグ戦の結果で最終順位を決定`, cardWidth - 12, 9);
      const { x, y } = cardSpace(lines.length * 12 + 12);
      lines.forEach((s, i) => text(s, x + 6, y + i * 12, 9));
    }
  }
  if (model.unassigned.length) {
    newPage('時刻・コート未設定の試合 / 設定後に再生成してください');
    for (const e of model.unassigned) {
      const lines = e.lines.flatMap(s => wrap(s, width - 2 * margin - 16, 9));
      let offset = 0;
      while (offset < lines.length) {
        const capacity = Math.floor((bottom - tableY - 12) / 12);
        if (capacity < 1) { newPage('時刻・コート未設定の試合 / 続き'); continue; }
        const length = Math.min(lines.length - offset, capacity), h = length * 12 + 12;
        box(margin, tableY, width - 2 * margin, h);
        lines.slice(offset, offset + length).forEach((s, i) => text(s, margin + 8, tableY + 6 + i * 12, 9)); tableY += h; offset += length;
      }
    }
  }
  const timestamp = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'short', hour12: false }).format(now);
  doc.getPages().forEach((p, i, pages) => {
    p.drawText(`生成 ${timestamp} JST / A3横 / ${i + 1} / ${pages.length}ページ / 未設定${model.unassigned.length}試合`, { x: margin, y: 22, font, size: 8, color: ink });
  });
}
