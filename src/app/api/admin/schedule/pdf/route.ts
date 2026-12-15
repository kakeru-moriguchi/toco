import { NextResponse, type NextRequest } from 'next/server';
import { requireAdmin, fail, errorMessage } from '@/lib/api';
import { getState } from '@/lib/data';
import { createSchedulePdf } from '@/lib/schedulePdf';
import { schedulePdfFilename } from '@/lib/schedulePdfModel';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!(await requireAdmin(req))) return fail('認証が必要です。', 401);
  const tournamentId = req.nextUrl.searchParams.get('tournament_id');
  const uuid = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
  if (!tournamentId || !uuid.test(tournamentId)) return fail('大会を選び直してください。');
  try {
    const first = await getState(tournamentId, null, true);
    if (first.tournament.id !== tournamentId) return fail('対象の大会が見つかりません。選び直してください。', 404);
    const divisions = first.divisions.filter(d => d.is_active && d.tournament_id === tournamentId);
    const states = await Promise.all(divisions.map(d => d.id === first.division.id ? first : getState(tournamentId, d.id, true)));
    if (states.some((s, i) => s.tournament.id !== tournamentId || s.division.id !== divisions[i].id)) return fail('部門が変更されました。再読み込みしてから生成してください。', 409);
    const bytes = await createSchedulePdf(states);
    return new NextResponse(Buffer.from(bytes), { headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="schedule.pdf"; filename*=UTF-8''${encodeURIComponent(schedulePdfFilename(first.tournament.name))}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    } });
  } catch (error) { return fail(errorMessage(error)); }
}
