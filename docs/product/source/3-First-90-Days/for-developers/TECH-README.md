# الملفات التقنية — المرحلة التالتة

**الداتابيز جاهزة:** `002_post_hire.sql` اتشغّل في المرحلة 1، واختباراته H1–H18 بتعدّي من ساعتها (`1-Core/for-developers/tests/post_hire_test.sql`).

| الملف | المحتوى |
|---|---|
| `openapi-post-hire.yaml` | 25 عملية لوحدة الـ 90 يوم |

**مهم:** `respond_offer` و`offer_by_token` و`open_employee_document` نوعها `SECURITY DEFINER`، وصاحبها لازم دور الـ migrations. دالة `purge_expired_employee_documents` بتتشغّل بدور `app_jobs` بس. التفاصيل في `1-Core/for-developers/TECH-SPEC-v0.6.md` (قسم «من التعيين لأول 90 يوم»).
