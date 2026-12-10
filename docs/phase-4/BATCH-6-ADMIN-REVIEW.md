# Phase 4, batch 6: the admin's job review

Criteria first. The API has the routes since Phase 3 batch 1 (J9, J10); without a screen no submitted job could be published.

- **E44 Sign in.** `/admin/login`: email, password and the 6-digit code of the authenticator app. An account that cannot read the
  admin queue (company staff) is signed out again. The admin session has its own httpOnly cookies.
- **E45 Session.** Admin pages need it; an expired access token is renewed with the refresh token (kept one day).
- **E46 Queue.** `/admin/jobs`: jobs in review, oldest first, with company, verification, content, requirements and the API's flags.
- **E47 Publish.** One button; the API's refusals (company not verified, plan full, no longer in review) are said in Arabic.
- **E48 Return.** A reason from a fixed list and an optional note; the company sees both on its job page.
- **E49 Not public.** No link from the public menu; pages are not indexed.
