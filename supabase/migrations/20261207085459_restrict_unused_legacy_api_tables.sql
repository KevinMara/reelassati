-- Prevent direct client access to the unused legacy workspace tables.
-- The live editor stores workspaces in Sites; the Vercel support API uses separate tables.
set local lock_timeout = '4s';

revoke all on table
  public.ai_jobs,
  public.analytics,
  public.brand_kits,
  public.clients,
  public.coaching_insights,
  public.content_library,
  public.goals,
  public.interview_sessions,
  public.platform_connections,
  public.publishing_schedule,
  public.referrals,
  public.scripts,
  public.users,
  public.voice_notes
from public, anon, authenticated;

revoke all on sequence
  public.ai_jobs_id_seq,
  public.analytics_id_seq,
  public.brand_kits_id_seq,
  public.clients_id_seq,
  public.coaching_insights_id_seq,
  public.content_library_id_seq,
  public.goals_id_seq,
  public.interview_sessions_id_seq,
  public.platform_connections_id_seq,
  public.publishing_schedule_id_seq,
  public.referrals_id_seq,
  public.scripts_id_seq,
  public.users_id_seq,
  public.voice_notes_id_seq
from public, anon, authenticated;

drop policy if exists allow_all_ai_jobs on public.ai_jobs;
drop policy if exists allow_all_analytics on public.analytics;
drop policy if exists allow_all_brand_kits on public.brand_kits;
drop policy if exists allow_all_clients on public.clients;
drop policy if exists allow_all_coaching on public.coaching_insights;
drop policy if exists allow_all_content_library on public.content_library;
drop policy if exists allow_all_goals on public.goals;
drop policy if exists allow_all_interview on public.interview_sessions;
drop policy if exists allow_all_platform_connections on public.platform_connections;
drop policy if exists allow_all_publishing_schedule on public.publishing_schedule;
drop policy if exists allow_all_referrals on public.referrals;
drop policy if exists allow_all_scripts on public.scripts;
drop policy if exists allow_all_users on public.users;
drop policy if exists allow_all_voice_notes on public.voice_notes;
