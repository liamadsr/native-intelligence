-- 750: signing up by text with a link instead of a code.
--
-- A stranger's first text is asked what their business is called; the answer
-- gets a link, and the button on its page makes the account
-- (web/src/lib/sms/signup.ts). The pending row (457) now holds that name, what
-- else they wrote, and where the tap got to. code_hash holds the hash of the
-- link's token. No policy changes: service role only, as before.

SET LOCAL lock_timeout = '5s';

alter table public.phone_signup_code
  add column if not exists business_name text null,
  add column if not exists said text null,
  add column if not exists claimed_at timestamptz null,
  add column if not exists signed_up_at timestamptz null;

alter table public.phone_signup_code drop constraint if exists phone_signup_code_words_length;
alter table public.phone_signup_code
  add constraint phone_signup_code_words_length
  check (char_length(business_name) <= 60 and char_length(said) <= 600) not valid;
alter table public.phone_signup_code validate constraint phone_signup_code_words_length;

create index if not exists phone_signup_code_hash_idx on public.phone_signup_code (code_hash);

comment on table public.phone_signup_code is
  'A pending sign-up by text for a number nobody linked (457, 750): the hash of its link''s token, the business''s name and what else they wrote, and expiry. Also the per-number send ledger. Service role only (no client policy on purpose).';
comment on column public.phone_signup_code.claimed_at is 'When the link''s button was tapped (750). consumed_at alone means a newer text replaced it.';
comment on column public.phone_signup_code.signed_up_at is 'When the account was made (750). `said` is cleared then.';
