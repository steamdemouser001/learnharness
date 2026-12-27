import { liveStudyNotes, updateStudyNote } from '@/src/server';

export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json(liveStudyNotes());
}

export async function PUT(request: Request) {
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== 'string' || typeof body.previous !== 'string' || typeof body.note !== 'string' || body.note.length > 2000)
    return new Response(null, { status: 400 });
  return new Response(null, { status: updateStudyNote(body.id, body.previous, body.note) });
}
