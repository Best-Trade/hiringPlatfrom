# Batch 14: the company's team

Screen: the team and permissions part of `docs/product/source/1-Core/screens/Settings`.

| # | Criterion |
|---|-----------|
| E33-E35 | The owner sees the team and invites a recruiter or department manager; a used email and the plan's limit are explained. |
| E85 | The invite answers with a one-time password link (72 hours) that the owner passes on; it never appears in the address. |

Inviting again someone who never set a password replaces their link. An account with a password, or of another company,
is refused.

**Database:** migration 028 adds `app.team_members()` and `app.invite_team_member()`. It must be applied to Preview before
the screen works there.

Not here: changing a member's role or disabling them, and the settings tabs for hiring stages and notifications.
