import { readFile } from 'node:fs/promises';
import path from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PageSizes, rgb } from 'pdf-lib';
import type { TournamentState } from './types';
import { formatDate } from './view';
import { schedulePdfModel, scheduleTime, tournamentSchedulePdfModel } from './schedulePdfModel';
import { drawScheduleOverview } from './scheduleOverviewPdf';

let fontBytes: Promise<Buffer> | undefined;
const ink = rgb(0.15, 0.21, 0.27), orange = rgb(0.97, 0.55, 0.28), pale = rgb(0.98, 0.96, 0.94), grid = rgb(0.83, 0.83, 0.82);

/** 日本語フォントを埋め込む。実行時の外部サービス・ブラウザ印刷には依存しない。 */
export async function createSchedulePdf(input: TournamentState | TournamentState[], now = new Date()): Promise<Uint8Array> {
  const overall = Array.isArray(input);
  const states = overall ? input : [input];
  if (!states.length) throw new Error('対象の部門がありません。');
  const state = states[0];
  const scope = overall ? '大会全体 / 全部門' : `${state.division.name} / 部門別進行表`;
  const model = overall ? tournamentSchedulePdfModel(states) : schedulePdfModel(state);
  if (!model.entries.length) throw new Error('試合がありません。先に対戦カードを作成してください。');
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  fontBytes ??= readFile(path.join(process.cwd(), 'assets/fonts/MPLUS1p-Regular.ttf')).catch(e => { fontBytes = undefined; throw e; });
  // 部分埋め込みでは日本語の一部が描画されないため、フォント全体を埋め込む。
  const font = await doc.embedFont(await fontBytes);
  if (overall) {
    drawScheduleOverview(doc, font, states.filter(s => s.division.is_active), tournamentSchedulePdfModel(states), now);
    doc.setTitle(`${state.tournament.name} / 全体 進行表`);
    doc.setCreator('TOCO');
    return doc.save();
  }
  const supported = new Set(font.getCharacterSet());
  // eslint-disable-next-line no-control-regex -- PDFのテキスト命令には制御文字を渡さない。
  const clean = (text: string) => text.replace(/[\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim();
  const wrap = (text: string, width: number, size: number): string[] => {
    const lines: string[] = []; let line = '';
    for (const char of clean(text)) {
      if (!supported.has(char.codePointAt(0)!)) throw new Error(`PDFで表示できない文字「${char}」があります。チーム名などの表記を確認してください。`);
      if (line && font.widthOfTextAtSize(line + char, size) > width) { lines.push(line); line = ''; }
      line += char;
    }
    lines.push(line); return lines;
  };
  const [height, width] = PageSizes.A4;
  const margin = 28, tableWidth = width - 2 * margin, bottom = 42, size = 9, leading = 12, padding = 7;
  let page = doc.addPage([width, height]), y = 0;
  const text = (value: string, x: number, top: number, fontSize = size, color = ink) => page.drawText(value, { x, y: top - fontSize, size: fontSize, font, color });
  let firstPage = true;
  function startPage(section: string, headers: string[], widths: number[]) {
    if (!firstPage) page = doc.addPage([width, height]);
    firstPage = false;
    page.drawRectangle({ x: 0, y: height - 6, width, height: 6, color: orange });
    y = height - 22;
    text('TOCO / SCHEDULE', margin, y, 9); y -= 20;
    for (const line of wrap(state.tournament.name, tableWidth, 17)) { text(line, margin, y, 17); y -= 23; }
    for (const line of wrap(scope, tableWidth, 13)) { text(line, margin, y, 13); y -= 19; }
    if (overall) for (const line of wrap(states.filter(s => s.division.is_active).map(s => s.division.name).join(' / '), tableWidth, 9)) { text(line, margin, y); y -= 12; }
    for (const line of wrap([formatDate(state.tournament.event_date?.slice(0, 10) ?? null), state.tournament.venue].filter(Boolean).join(' / '), tableWidth, 9)) { text(line, margin, y); y -= 12; }
    text(`全${model.entries.length}試合 / 予選・決勝・コンソレーション / 保存済みの予定`, margin, y); y -= 18;
    for (const line of wrap(section, tableWidth, 10)) { text(line, margin, y, 10); y -= 15; }
    const headerLines = headers.map((header, i) => wrap(header, widths[i] - padding * 2, 10));
    const headerHeight = Math.max(...headerLines.map(lines => lines.length)) * leading + 13;
    let x = margin;
    headerLines.forEach((lines, i) => {
      page.drawRectangle({ x, y: y - headerHeight, width: widths[i], height: headerHeight, color: ink });
      lines.forEach((line, j) => text(line, x + padding, y - 6 - j * leading, 10, rgb(1, 1, 1))); x += widths[i];
    }); y -= headerHeight;
  }
  function row(values: string[], widths: number[], nextPage: () => void, background = rgb(1, 1, 1)) {
    const columns = values.map((v, i) => v.split('\n').flatMap(line => wrap(line, widths[i] - padding * 2, size)));
    let offset = 0;
    const count = Math.max(...columns.map(c => c.length));
    const fullHeight = count * leading + padding * 2;
    if (y - fullHeight < bottom && fullHeight < 290) nextPage();
    while (offset < count) {
      let capacity = Math.floor((y - bottom - padding * 2) / leading);
      if (capacity < 1) { nextPage(); capacity = Math.floor((y - bottom - padding * 2) / leading); }
      const length = Math.min(count - offset, capacity), h = length * leading + padding * 2;
      let x = margin;
      columns.forEach((column, i) => {
        page.drawRectangle({ x, y: y - h, width: widths[i], height: h, color: background, borderColor: grid, borderWidth: 0.5 });
        column.slice(offset, offset + length).forEach((line, j) => text(line, x + padding, y - padding - j * leading));
        x += widths[i];
      });
      y -= h; offset += length;
      if (offset < count) nextPage();
    }
  }
  if (model.scheduled.length) {
    for (let index = 0; index < model.courts.length; index += 4) {
      const courts = model.courts.slice(index, index + 4);
      const widths = [56, ...courts.map(() => (tableWidth - 56) / courts.length)];
      const section = model.unassigned.length ? `時間 × コート / 未設定の${model.unassigned.length}試合は別表に記載` : '時間 × コート';
      const next = () => startPage(section, ['開始', ...courts.map(c => `コート${c}`)], widths);
      next();
      const rows = [
        ...model.times.map(time => ({ time, block: '' })),
        ...model.blocks.map(b => ({ time: scheduleTime(b.start_time)!, block: `${b.start_time} - ${b.end_time} / ${b.label}` })),
      ].sort((a, b) => a.time - b.time || Number(Boolean(b.block)) - Number(Boolean(a.block)));
      for (const item of rows) {
        if (item.block) row([model.clock(item.time), item.block], [56, tableWidth - 56], next, pale);
        else row([model.clock(item.time), ...courts.map(c => model.scheduled.filter(e => e.start === item.time && e.court === c).map(e => e.lines.join('\n')).join('\n\n') || '-')], widths, next);
      }
    }
  }
  if (model.unassigned.length) {
    const widths = [tableWidth * 0.32, tableWidth * 0.23, tableWidth * 0.45];
    const next = () => startPage('時刻・コート未設定の試合（設定後に再生成してください）', ['試合 / 区分', 'コート / 予定', '対戦'], widths);
    next();
    for (const entry of model.unassigned) row([entry.lines[0], `コート：${entry.court || '未設定'}\n${entry.lines[1]}`, entry.lines.slice(2).join('\n')], widths, next);
  }
  const timestamp = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'short', hour12: false }).format(now);
  doc.getPages().forEach((p, i, pages) => {
    p.drawText(`生成 ${timestamp} JST / ${i + 1} / ${pages.length}ページ`, { x: margin, y: 21, font, size: 8, color: ink });
  });
  doc.setTitle(`${state.tournament.name} / ${overall ? '全体' : state.division.name} 進行表`);
  doc.setCreator('TOCO');
  return doc.save();
}
