drop policy if exists "No direct support rate-limit access" on public.support_rate_limits;
create policy "No direct support rate-limit access"
on public.support_rate_limits
as restrictive
for all
to anon, authenticated
using (false)
with check (false);
