# Sending codes and links over WhatsApp

The API sends through the WhatsApp Business Platform (Cloud API) when `SMS_PROVIDER=whatsapp`. Code: `apps/api/src/auth/sms.ts`.

## 1. Templates to create in WhatsApp Manager

Language: Arabic (`ar`). The names must match, or set the matching `WHATSAPP_*_TEMPLATE` variable.

| Name                   | Category                         | Body                                                                                                           | Variable         |
| ---------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------- |
| `login_code`           | Authentication, copy-code button | Meta's fixed text                                                                                              | the sign-in code |
| `interview_invitation` | Utility                          | `عندك دعوة لمقابلة شغل. اختار الميعاد وأكّده من هنا: {{1}} ولو مش مناسب ليك تقدر تعتذر من نفس الصفحة.`          | the link         |
| `interview_absence`    | Utility                          | `الشركة سجلت إنك ماحضرتش المقابلة. لو عندك رد، ابعته خلال 48 ساعة من هنا: {{1}} ردك مش هيأثر على حصة التقديم.` | the link         |
| `job_offer`            | Utility                          | `عندك عرض شغل. شوف التفاصيل ورد من هنا: {{1}} العرض ليه ميعاد انتهاء.`                                         | the link         |
| `interview_cancelled`  | Utility                          | `الشركة لغت ميعاد المقابلة اللي كنت أكدته. هيتواصلوا معاك لو فيه ميعاد جديد.`                                  | none             |

## 2. Secrets

From `apps/api`, typed by the owner (never in git or chat):

```
npx wrangler secret put WHATSAPP_TOKEN            # a permanent System User token with whatsapp_business_messaging
npx wrangler secret put WHATSAPP_PHONE_NUMBER_ID  # WhatsApp Manager > API setup
```

## 3. Switch on

After both secrets exist, set `"SMS_PROVIDER": "whatsapp"` in `apps/api/wrangler.jsonc` and merge. Setting it before the
secrets exist stops the API from starting.

## Not covered

Delivery receipts (webhooks) are not read: a message Meta accepts is recorded as sent.
