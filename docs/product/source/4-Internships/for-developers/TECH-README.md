# الملفات التقنية — المرحلة الرابعة

| الملف | المحتوى |
|---|---|
| `003_internships.sql` | 11 جدول للتدريب + بوابة النشر والقبول والمكافآت والبلاغات والإطلاق |
| `openapi-internships.yaml` | 29 عملية |
| `tests/internships_test.sql` | I1–I11 |

## التشغيل على الداتابيز اللي شغالة من المرحلة 1

```bash
psql -d recruit -v ON_ERROR_STOP=1 -f 003_internships.sql
psql -d recruit -v ON_ERROR_STOP=1 -f tests/internships_test.sql   # ALL INTERNSHIP TESTS PASSED
```

اتجرّب بالترتيب ده (`schema` + `002` الأول، وبعدين `003`) وكل الاختبارات عدّت.
