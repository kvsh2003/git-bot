# SMTP Email Configuration Guide

Kaishi AI DevOps uses Nodemailer for responsive HTML developer notifications.

## Environment Variables

```env
SMTP_HOST=smtp.sendgrid.net
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=apikey
SMTP_PASSWORD=your-smtp-password
EMAIL_FROM="Kaishi AI DevOps <devops-bot@your-domain.com>"
EMAIL_NOTIFICATIONS_ENABLED=true
```

## Developer Email Verification Policy

- Kaishi AI DevOps **never guesses** developer emails and **never sends confidential alerts to unverified Git commit author addresses**.
- Notification recipients must have a verified email configured in **Developers** (`/developers`) or an active staff profile with a matching GitHub username.
- When no verified email exists, the notification record is logged with status `UNAVAILABLE`, and feedback is delivered solely through the GitHub PR summary comment.
- Confidential source code and secrets are omitted from all email bodies.
- Test connectivity from `/integrations` or via `npm run verify:integrations`.

