# Phase 4, batch 5: password setup link (company staff)

Criteria first. The platform sends a new company employee a one-time link, `/staff/setup/{token}`
(`organization.service.ts`). The page uses `POST /auth/staff/password-setup`; `WEB_BASE_URL` of the API must point at the web app.

- **E41 Set it.** Password typed twice; success leads to the company sign-in with a notice. The page is not indexed and sends no referrer.
- **E42 Rules.** At least 10 characters and the two must match, said before sending; nothing typed is lost.
- **E43 Bad link.** A used or expired link shows the API's Arabic message on save (the API cannot check a link without using it);
  a malformed address says the link is not right.
