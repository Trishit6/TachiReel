# Transactional email (Resend)

Authentication and verification email (signup codes, password reset codes) is
owned by **Clerk**. TachiReel uses **Resend** only for application email sent
from trusted Convex server functions.

## Required Convex environment

Set these on the deployment, never in `EXPO_PUBLIC_*`:

```bash
npx convex env set RESEND_API_KEY re_...
npx convex env set EMAIL_FROM "TachiReel <hello@your-verified-domain>"
npx convex env set APP_URL "https://your-web-origin"
# optional
npx convex env set EMAIL_REPLY_TO "support@your-verified-domain"
```

When `RESEND_API_KEY` or `EMAIL_FROM` is missing, `convex/email.ts` logs a
warning and skips the message. Account actions still succeed.

## Sender domain and DNS

1. Add the sending domain in the Resend dashboard.
2. Add the SPF and DKIM records Resend provides to DNS.
3. Add a DMARC record for the domain (start with `p=none`, tighten later).
4. Wait for Resend to show the domain as verified before setting `EMAIL_FROM`.
5. Use an address on that verified domain; do not use a personal mailbox.

`APP_URL` must be the real HTTPS web origin. It is used for links in welcome,
guardian-consent, support, and security emails.

## Messages sent

- Welcome email after a Convex profile is created.
- Guardian-consent request to the guardian address supplied by the minor.
- Support-ticket receipt and staff replies.
- Security notices when an administrator suspends, bans, deactivates, or
  reactivates an account.

## Delivery safety

- `convex/email.ts` retries transient Resend failures (429/5xx) up to 3 times.
- A per-recipient throttle in the `email_throttle` table allows at most 20
  messages per rolling hour.
- Response bodies from Resend are not logged, because they can echo the
  recipient address.
- Email is scheduled after the database action, so mail failure never blocks or
  rolls back the account operation.
