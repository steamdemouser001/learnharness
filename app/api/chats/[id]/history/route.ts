import { changeChatHistory } from '@/src/server';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const input = await request.json().catch(() => null);
  return changeChatHistory(id, input);
}
