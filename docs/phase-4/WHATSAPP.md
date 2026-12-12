# Sending codes and links over WhatsApp

The API sends through the WhatsApp Business Platform (Cloud API) when `SMS_PROVIDER=whatsapp`. Code: `apps/api/src/auth/sms.ts`.

## 1. Templates to create in WhatsApp Manager

Language: Arabic, `ar_EG` (one language for all templates: `WHATSAPP_LANGUAGE` in `apps/api/wrangler.jsonc`). The names must match, or set the matching `WHATSAPP_*_TEMPLATE` variable. They live on the `wuzzafny` messaging account, the one that owns the sending number.

| Name                   | Category                         | Body                                                                                                           | Variable         |
| ---------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------- |
| `wuzzafny_otp`         | Authentication, copy-code button | Meta's fixed text                                                                                              | the sign-in code |
| `interview_invitation` | Utility                          | `عندك دعوة لمقابلة شغل. اختار الميعاد وأكّده من هنا: {{1}} ولو مش مناسب ليك تقدر تعتذر من نفس الصفحة.`          | the link         |
| `interview_absence`    | Utility                          | `الشركة سجلت إنك ماحضرتش المقابلة. لو عندك رد، ابعته خلال 48 ساعة من هنا: {{1}} ردك مش هيأثر على حصة التقديم.` | the link         |
| `job_offer`            | Utility                          | `عندك عرض شغل. شوف التفاصيل ورد من هنا: {{1}} العرض ليه ميعاد انتهاء.`                                         | the link         |
| `interview_cancelled`  | Utility                          | `الشركة لغت ميعاد المقابلة اللي كنت أكدته. هيتواصلوا معاك لو فيه ميعاد جديد.`                                  | none             |

The sign-in template already exists as `wuzzafny_otp` (approved), so `WHATSAPP_OTP_TEMPLATE` points at it instead of `login_code`. The other four do not exist yet: only sign-in codes are used for now. Create them in WhatsApp Manager before interviews or offers go over WhatsApp; until then those messages fail softly (section 3).

## 2. Secrets

From `apps/api`, typed by the owner (never in git or chat):

```
npx wrangler secret put WHATSAPP_TOKEN            # a permanent System User token with whatsapp_business_messaging
npx wrangler secret put WHATSAPP_PHONE_NUMBER_ID  # WhatsApp Manager > API setup
```

## 3. Switch on

After both secrets exist, set `"SMS_PROVIDER": "whatsapp"` in `apps/api/wrangler.jsonc` (with `WHATSAPP_LANGUAGE` and `WHATSAPP_OTP_TEMPLATE` beside it) and merge. Setting it before the secrets exist stops the API from starting.

It does not need the other templates. A notice whose template does not exist or is not approved yet fails softly: the interview or the offer is still saved and the response says `sms: failed`. So sign-in codes can go live first.

A failed sign-in code is not shown to the caller (the answer is the same whether the number is registered or not). Look for `sms_send_failed` and its `reason` in Workers Logs (`npx wrangler tail hiring-api-preview`). The reason ends with Meta's error code: `132001` means the template name or language does not match `WHATSAPP_OTP_TEMPLATE` and `WHATSAPP_LANGUAGE`; `190` means the token is wrong or expired.

## Not covered

Delivery receipts (webhooks) are not read: a message Meta accepts is recorded as sent.
