#!/bin/sh
# Print the SQL that loads the old home server's user export (a CSV) into
# public.legacy_users (migration 736), for psql to run. The export holds
# people's emails: it is read from where it lies and streamed straight into
# the database, never copied into this repository or onto the server's disk.
#
#   sh scripts/import-legacy-users.sh <export.csv> \
#     | ssh <user>@<server> 'sudo docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1'
#
# Production's database is the owner's call, as a migration is (../CLAUDE.md):
# apply 736 first. It is one transaction: a bad row (an unreadable date, a
# header that is not the export's, two rows with one email) changes nothing.
# Safe to run again, and with a later export: a person is matched by their id
# on the old server and their row brought up to date, except `unsubscribed`,
# which only the unsubscribe link changes. Nobody is deleted. Ends by printing
# how many people the table holds.
set -eu

csv=${1:-}
if [ -z "$csv" ] || [ ! -r "$csv" ]; then
  echo "usage: sh scripts/import-legacy-users.sh <export.csv>  (a readable file)" >&2
  exit 2
fi

cat <<'SQL'
\set ON_ERROR_STOP on
begin;
create temp table legacy_import (
  user_id text, email text, username text, provider text, provider_id text,
  signed_up_at text, last_login text, account_type text, subscription_status text,
  stripe_customer_id text, stripe_subscription_id text,
  current_period_start text, current_period_end text,
  account_word_count text, last_sync text, total_words_used text,
  usage_records text, preferences text
) on commit drop;
-- HEADER MATCH (Postgres 15+): the first line must name these columns, in this order.
copy legacy_import from stdin with (format csv, header match);
SQL
# The rows, normalised for COPY: no UTF-8 byte-order mark before the header
# (HEADER MATCH would refuse it), Unix line endings (COPY takes the ending
# from the header line, and the \. line below is a Unix one), and a newline
# after the last row, so that \. is a line of its own: where COPY stops.
LC_ALL=C awk '{ sub(/\r$/, ""); if (NR == 1) sub(/^\357\273\277/, ""); print }' "$csv"
printf '%s\n' '\.'
cat <<'SQL'
insert into public.legacy_users
  (legacy_id, email, name, signed_up_at, last_login_at, plan, subscription_status, original)
select
  i.user_id::integer,
  lower(btrim(i.email)),
  nullif(btrim(i.username), ''),
  i.signed_up_at::timestamptz,
  nullif(btrim(i.last_login), '')::timestamptz,
  nullif(btrim(i.account_type), ''),
  nullif(btrim(i.subscription_status), ''),
  coalesce(
    (select jsonb_object_agg(f.key, f.value)
       from jsonb_each_text(to_jsonb(i)) as f(key, value)
      where nullif(btrim(f.value), '') is not null and f.value <> 'null'),
    '{}'::jsonb
  )
from legacy_import i
on conflict (legacy_id) do update set
  email = excluded.email,
  name = excluded.name,
  signed_up_at = excluded.signed_up_at,
  last_login_at = excluded.last_login_at,
  plan = excluded.plan,
  subscription_status = excluded.subscription_status,
  original = excluded.original,
  imported_at = now();
select
  (select count(*) from legacy_import) as rows_in_export,
  count(*) as legacy_users,
  count(*) filter (where unsubscribed) as unsubscribed
from public.legacy_users;
commit;
SQL
