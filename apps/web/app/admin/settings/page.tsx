import { getSettings } from '../../../lib/admin';
import { loadForAdmin } from '../../../lib/admin-page';
import { SETTING_LABELS } from '../../../lib/labels';
import { Outcome } from '../outcome';
import { saveSettingAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'إعدادات المنصة — منصة التوظيف بالدليل', robots: { index: false, follow: false } };

export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const all = await loadForAdmin('/admin/settings', getSettings);
  const numbers = Object.entries(all ?? {}).filter((e): e is [string, number] => typeof e[1] === 'number');
  return (
    <main>
      <h1>إعدادات المنصة</h1>
      <p className="hint">التعديل لمشرف أول بس، وبيتسجل في سجل العمليات.</p>
      <Outcome sp={sp} done="الإعداد اتحفظ." />
      {!all ? (
        <p className="error" role="alert">
          مقدرناش نحمّل الإعدادات دلوقتي. جرّب تاني.
        </p>
      ) : (
        <ul className="plain">
          {numbers.map(([key, value]) => (
            <li key={key} className="job">
              <form action={saveSettingAction} className="form">
                <input type="hidden" name="key" value={key} />
                <label htmlFor={key}>{SETTING_LABELS[key] ?? key}</label>
                <input id={key} name="value" type="text" inputMode="numeric" dir="ltr" defaultValue={value} required />
                <button className="button secondary" type="submit">
                  احفظ
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
