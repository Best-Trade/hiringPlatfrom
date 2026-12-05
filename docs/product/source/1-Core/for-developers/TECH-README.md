# الملفات التقنية — المرحلة الأولى

| الملف | المحتوى |
|---|---|
| `schema.sql` | الأساس: الجداول والقيود والعزل (RLS) والصلاحيات. فيه كمان جداول المقابلة الصوتية اللي المرحلة 2 هتستخدمها |
| `002_post_hire.sql` | جداول «أول 90 يوم» + `hire_result` والـ view اللي لوحة التحكم بتقرا منه. **بيتشغّل دلوقتي** علشان اللوحة، والجداول بتفضل فاضية لحد المرحلة 3 |
| `openapi.yaml` | الـ API الأساسي (81 عملية). المرحلة 1 بتبني العمليات المكتوبة في `ACCEPTANCE-CRITERIA.md` بس |
| `tests/` | T1–T10، P1–P4، S1–S5، H1–H18 |
| `TECH-SPEC-v0.6.md` | المواصفات التقنية الكاملة: عقد سياق الجلسة، حالات الطلب، المهام المجدولة |

## التشغيل (اتجرّب بالترتيب ده على PostgreSQL 16)

```bash
createdb recruit
psql -d recruit -v ON_ERROR_STOP=1 -f schema.sql
psql -d recruit -v ON_ERROR_STOP=1 -f 002_post_hire.sql
psql -d recruit -v ON_ERROR_STOP=1 -f tests/isolation_and_rules_test.sql   # PASS T1…T10
psql -d recruit -v ON_ERROR_STOP=1 -f tests/privacy_test.sql               # ALL PRIVACY TESTS PASSED
psql -d recruit -v ON_ERROR_STOP=1 -f tests/post_hire_test.sql             # ALL POST-HIRE TESTS PASSED
```

### 004 — النمو والثقة (اشتراكات، حصة التقديم، توثيق، إبلاغ)
بيتشغّل بعد 002 (وبعد 003 لو المرحلة 4 متضافة). اختباراته بتتشغّل على **داتابيز فاضية لوحدها** (بيبني بياناته بنفسه، فمايتشغلش مع باقي ملفات الاختبار في نفس الداتابيز):
```bash
createdb recruit_gt
psql -d recruit_gt -v ON_ERROR_STOP=1 -f schema.sql -f 002_post_hire.sql -f 004_growth_trust.sql
psql -d recruit_gt -v ON_ERROR_STOP=1 -f tests/growth_trust_test.sql   # PASS Q1…G7
```
الـ API الجديد في `openapi-growth.yaml`.

### 005 — دخول المرشح بـ OTP
`005_otp_sessions.sql` (أكواد الدخول وجلسات التجديد). الداتابيز بتخزّن hash بس، والجداول مقفولة على `app_user` (دوال بس). اختباراتها في السيرفر: `cd ../server && npm test` (ملف `test/auth.test.ts`). **السيرفر بيشتغل بمزوّد SMS تجريبي (بيطبع الكود)، وبيرفض يشتغل على الإنتاج لحد ما المزوّد الحقيقي يتوصّل.**

`003_internships.sql` **مش هنا**. بيتضاف في المرحلة 4 على نفس الداتابيز.
