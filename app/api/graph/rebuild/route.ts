import { rebuildAction, rebuildStatus } from '@/src/server';
export const dynamic = 'force-dynamic';
export function GET() {return Response.json(rebuildStatus());}
export async function POST(request:Request) {
  if (request.headers.get('x-lh-rebuild')!=='1' || request.headers.get('sec-fetch-site')==='cross-site') return new Response(null,{status:403});
  const data=await request.json().catch(()=>null);
  try {return new Response(null,{status:rebuildAction(data?.action)?202:409});}
  catch {return new Response(null,{status:409});}
}
