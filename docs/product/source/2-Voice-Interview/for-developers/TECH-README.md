# الملفات التقنية — المرحلة التانية

**مفيش ملفات داتابيز جديدة.** جداول المقابلة الصوتية (`voice_interviews`، `voice_answers`، `recording_access_log`) والرسايل (`notifications`، `interest_checks`) وتقييم الـ 90 يوم (`hire_outcomes`) كلها اتعملت في المرحلة 1 من `1-Core/for-developers/schema.sql` و`002_post_hire.sql`.

العمليات في `1-Core/for-developers/openapi.yaml`:
`getMyVoiceInterview` · `startVoiceInterview` · `submitVoiceAnswer` · `completeVoiceInterview` · `getRecordingUrl` · `answerInterestCheck` · `smsStatusWebhook` · `submitHireOutcome`

الاختبارات اللي لازم تفضل بتعدّي: P4 (التسجيلات) في `1-Core/for-developers/tests/privacy_test.sql`.

**المهمة المجدولة الجديدة:** طلب تقييم الـ 90 يوم في ميعاده (`hire_outcomes.due_at`)، ومسح التسجيلات اللي ميعادها جه إلا اللي عليها `legal_hold`.
