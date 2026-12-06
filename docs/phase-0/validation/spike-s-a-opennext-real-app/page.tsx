import Image from 'next/image';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { signIn } from './actions';
export const dynamic = 'force-dynamic';
export default async function Spike() {
  const { env } = getCloudflareContext();
  let plans = 'api-call-failed';
  try {
    const r = await (env as unknown as { API: { fetch(r: Request): Promise<Response> } }).API.fetch(new Request('https://api.internal/v1/plans'));
    const j = (await r.json()) as { data?: unknown[] };
    plans = `status=${r.status} plans=${Array.isArray(j.data) ? j.data.length : JSON.stringify(j).slice(0, 80)}`;
  } catch (e) { plans = `error ${(e as Error).message}`; }
  return (
    <main>
      <h1>تجربة</h1>
      <p id="api">{plans}</p>
      <Image src="/spike.png" alt="صورة" width={64} height={64} />
      <form action={signIn}><input name="name" defaultValue="tester" aria-label="الاسم" /><button type="submit" className="button">دخول</button></form>
    </main>
  );
}
