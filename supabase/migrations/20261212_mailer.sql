-- Mailer: client offer emails (consent, sends, events, offers, settings).
-- Run by hand in the Supabase SQL editor.

-- Consent history, append-only. The newest row per email wins.
CREATE TABLE IF NOT EXISTS public.email_consents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,                 -- lowercased, trimmed
  client_id TEXT,                      -- Mindbody client id, when known
  status TEXT NOT NULL CHECK (status IN ('yes', 'no')),
  source TEXT NOT NULL,                -- signin | portal | desk_qr | mailchimp | mindbody_no | unsubscribe | bounce | complaint | admin
  wording TEXT,                        -- exact consent text shown
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_email_consents_email_at ON public.email_consents (email, at DESC);

-- One row per planned/sent email; the unique key makes planning idempotent.
CREATE TABLE IF NOT EXISTS public.email_sends (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  client_id TEXT NOT NULL,
  flow TEXT NOT NULL,                  -- birthday | second_visit | winback
  step INT NOT NULL,
  period TEXT NOT NULL,                -- e.g. year for birthday, '0' for one-time flows
  offer_code TEXT,
  holdout BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'queued', -- queued | sent | failed | skipped | holdout
  skip_reason TEXT,
  resend_id TEXT,
  scheduled_for TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (client_id, flow, step, period)
);
CREATE INDEX IF NOT EXISTS idx_email_sends_status_scheduled ON public.email_sends (status, scheduled_for);
CREATE INDEX IF NOT EXISTS idx_email_sends_email_sent ON public.email_sends (email, sent_at);
-- The safety pause and the admin numbers look sends up by Resend's id.
CREATE INDEX IF NOT EXISTS idx_email_sends_resend_id ON public.email_sends (resend_id);

-- Resend webhook events (delivered, opened, clicked, bounced, complained...).
CREATE TABLE IF NOT EXISTS public.email_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  resend_id TEXT NOT NULL,
  type TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL,
  url TEXT,                            -- not written: a click's link can be a bearer gift-card link
  UNIQUE (resend_id, type, at)
);
-- The safety pause reads the week's bounces and complaints.
CREATE INDEX IF NOT EXISTS idx_email_events_type_at ON public.email_events (type, at);

-- Offer codes. promotion_id is a plain uuid (no foreign key on purpose).
CREATE TABLE IF NOT EXISTS public.email_offers (
  code TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('personal', 'campaign')),
  flow TEXT,
  offer_name TEXT NOT NULL,
  weekdays INT[] NOT NULL DEFAULT '{1,2,3,4}', -- JS getDay(), 0 = Sunday
  valid_until DATE NOT NULL,
  first_visit_only BOOLEAN NOT NULL DEFAULT false,
  promotion_id UUID,
  client_id TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- A shared campaign code can be used once per client.
CREATE TABLE IF NOT EXISTS public.email_offer_uses (
  code TEXT NOT NULL REFERENCES public.email_offers (code),
  client_id TEXT NOT NULL,
  appointment_id BIGINT,
  used_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (code, client_id)
);

CREATE TABLE IF NOT EXISTS public.mailer_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- Every flow ships switched off. A re-run never overwrites the owner's settings.
INSERT INTO public.mailer_settings (key, value) VALUES
  ('birthday', '{"enabled": false, "offer": {"offerName": "", "shortText": "", "validDays": 30, "weekdays": [1,2,3,4], "serviceId": null}}'::jsonb),
  ('second_visit', '{"enabled": false, "offer": {"offerName": "", "shortText": "", "validDays": 30, "weekdays": [1,2,3,4], "serviceId": null}}'::jsonb),
  ('winback', '{"enabled": false, "offer": {"offerName": "", "shortText": "", "validDays": 30, "weekdays": [1,2,3,4], "serviceId": null}}'::jsonb),
  ('global', '{"paused": false, "pausedReason": null, "winbackCatchupUntil": null, "mailchimpSyncedAt": null}'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Existing tables
-- mb_clients.id is TEXT; promotions.id is UUID.
ALTER TABLE public.mb_clients ADD COLUMN IF NOT EXISTS promo_email_ok BOOLEAN;
ALTER TABLE public.promotions ADD COLUMN IF NOT EXISTS hidden BOOLEAN NOT NULL DEFAULT false;
-- JS getDay() values (0 = Sunday); NULL = any day.
ALTER TABLE public.promotions ADD COLUMN IF NOT EXISTS weekdays INT[];

ALTER TABLE public.email_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_sends ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_offer_uses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mailer_settings ENABLE ROW LEVEL SECURITY;
-- Service-role only (no policies): the crons and routes use the service key.
