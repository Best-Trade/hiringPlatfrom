export const dynamic = 'force-dynamic';
export async function GET() { return Response.json({ ok: true, rt: typeof (globalThis as any).WebSocketPair }); }
