# Setting up accounts and Pro ($7/month)

DataPilot runs without any of this. With these settings missing:
- everyone is on the Free plan (10 MB),
- there's no sign-in,
- the Pro card on `/pricing` says "Coming soon".

Follow these steps to switch on accounts (Supabase) and payments (Lemon Squeezy). Start Lemon Squeezy in **test mode**, so no real money moves until you're ready.

## 1. Supabase (accounts)

1. Create a free project at supabase.com.
2. **Run the table setup.** Open SQL Editor → New query, paste [`supabase/schema.sql`](../supabase/schema.sql), and click Run.
3. **Set the sign-in addresses.** Open Authentication → URL Configuration:
   - Set the Site URL to `https://datapilot-huog.vercel.app`.
   - Under Redirect URLs, add `https://datapilot-huog.vercel.app/**` and `http://localhost:3000/**`.
4. **Copy the keys.** From Project Settings → API, copy:
   - the Project URL,
   - the `anon` / publishable key (safe for the browser),
   - the `service_role` / secret key. This one is secret: the backend only, never Vercel.
5. **Optional, for real email.** Supabase's built-in email sender only sends a few emails an hour. Before you have many users, add your own SMTP under Authentication → Emails, for example from Resend or Brevo.

## 2. Lemon Squeezy (payments)

1. Create a store at lemonsqueezy.com and keep it in **Test mode** (the toggle at the bottom left).
2. **Create the product.**
   - Go to Products → New product, name it "DataPilot Pro", and pick Pricing: **Subscription**, $7, every 1 month.
   - Copy the variant ID: open the product, and the variant ID is in its URL or listing.
3. **Copy the store ID.** It's under Settings → Stores, as the number after `#`.
4. **Create an API key.** Go to Settings → API → New API key.
5. **Add the webhook.** Go to Settings → Webhooks → +:
   - URL: `https://datapilot-wq3e.onrender.com/api/billing/webhook`
   - Signing secret: any long random string. Keep a copy.
   - Events: every `subscription_*` event (created, updated, cancelled, resumed, expired, paused, unpaused).
6. **Before real payments.** Lemon Squeezy reviews your store before you can take real money. It checks:
   - your identity,
   - the website, which needs a pricing page, terms, a privacy policy and a refund policy (`/pricing`, `/terms` and `/privacy` cover these),
   - that there's a way to contact you.

## 3. Environment variables

**Render** (backend). Settings are under Environment:

| Name | Value |
| --- | --- |
| `SUPABASE_URL` | Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | service_role key |
| `LEMONSQUEEZY_API_KEY` | API key |
| `LEMONSQUEEZY_STORE_ID` | store ID |
| `LEMONSQUEEZY_VARIANT_ID` | variant ID |
| `LEMONSQUEEZY_WEBHOOK_SECRET` | webhook signing secret |
| `APP_PUBLIC_URL` | `https://datapilot-huog.vercel.app` |

The limits default to `FREE_MAX_UPLOAD_MB=10` and `PRO_MAX_UPLOAD_MB=25`. The old `MAX_UPLOAD_SIZE_MB` is ignored now, so you can delete it.

**Vercel** (frontend). Settings are under Project → Settings → Environment Variables. Redeploy after adding them.

| Name | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon / publishable key |
| `NEXT_PUBLIC_CONTACT_EMAIL` | the email shown on the Privacy and Terms pages |

## 4. Test it end to end

1. Open the site and choose Sign in → Create an account, then confirm the email.
2. Go to `/pricing` and click Upgrade to Pro. In test mode, pay with card `4242 4242 4242 4242`, any future date and any CVC.
3. You land on `/account`. Within a few seconds it should say **Pro**, and the home page should show "Max 25 MB".
4. Click "Manage subscription" and cancel. `/account` should then say "Pro until …".

**If Pro never appears,** check two places:
- Lemon Squeezy → Settings → Webhooks shows recent deliveries and their responses.
- The Render logs show the backend's side.

When everything works, switch Lemon Squeezy to live mode:
1. Recreate the product, API key and webhook in live mode.
2. Update the four `LEMONSQUEEZY_*` values on Render.
