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
  const divisionId = req.nextUrl.searchParams.get('division_id');
  const uuid = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
  if (!tournamentId || !divisionId || !uuid.test(tournamentId) || !uuid.test(divisionId)) return fail('大会と部門を選び直してください。');
  try {
    const state = await getState(tournamentId, divisionId, true);
    if (state.tournament.id !== tournamentId || state.division.id !== divisionId) return fail('対象の部門が見つかりません。選び直してください。', 404);
    const bytes = await createSchedulePdf(state);
    return new NextResponse(Buffer.from(bytes), { headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="schedule.pdf"; filename*=UTF-8''${encodeURIComponent(schedulePdfFilename(state.tournament.name, state.division.name))}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    } });
  } catch (error) { return fail(errorMessage(error)); }
}
