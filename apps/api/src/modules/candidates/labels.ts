/** Arabic names of consent purposes, as candidates see them. Keys mirror the app.consent_purpose enum. */
export const PURPOSE_AR: Record<string, string> = {
  application_processing: 'معالجة طلبات التقديم',
  voice_recording: 'تسجيل الصوت',
  company_talent_pool: 'بنك المواهب لشركة',
  job_alerts: 'تنبيهات الوظايف',
  telegram_channel: 'قناة تيليجرام',
  cross_company_sharing: 'المشاركة بين الشركات',
  hire_badge: 'شارة التعيين',
};
export const CONSENT_PURPOSES = Object.keys(PURPOSE_AR) as [string, ...string[]];
