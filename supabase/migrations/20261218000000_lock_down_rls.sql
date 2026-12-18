-- =====================================================================
-- Cyblime Cycling BK — RLS lockdown
--
-- Fixes found while auditing the repo (Dec 2026):
--   1. Any signed-in user could make themselves admin
--      (user_profiles UPDATE/INSERT had no check on the role column).
--   2. Almost every table used `auth.uid() IS NOT NULL`, so any member
--      could edit or delete every event, route, blog post, forum post,
--      other people's notifications, points, tickets, etc.
--   3. Site CMS (page_content), Instagram/Strava settings were writable
--      by any member, so the public site could be defaced.
--   4. Every member could read every member's email via user_profiles.
--
-- Safe to run more than once. Run in Supabase SQL editor (or `supabase db push`).
-- Tables that don't exist in your project are skipped.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Columns the app uses but the live DB may be missing
-- ---------------------------------------------------------------------
DO $$ BEGIN
  IF to_regclass('public.team_challenges') IS NOT NULL THEN
    ALTER TABLE public.team_challenges ADD COLUMN IF NOT EXISTS team_members text[] DEFAULT '{}';
  END IF;
  IF to_regclass('public.challenges') IS NOT NULL THEN
    ALTER TABLE public.challenges ADD COLUMN IF NOT EXISTS participant_count integer DEFAULT 0;
  END IF;
  IF to_regclass('public.blog_posts') IS NOT NULL THEN
    ALTER TABLE public.blog_posts ADD COLUMN IF NOT EXISTS view_count integer DEFAULT 0;
    ALTER TABLE public.blog_posts ADD COLUMN IF NOT EXISTS published boolean DEFAULT true;
  END IF;
  IF to_regclass('public.forum_posts') IS NOT NULL THEN
    ALTER TABLE public.forum_posts ADD COLUMN IF NOT EXISTS reply_count integer DEFAULT 0;
    ALTER TABLE public.forum_posts ADD COLUMN IF NOT EXISTS last_activity timestamptz DEFAULT now();
  END IF;
  IF to_regclass('public.events') IS NOT NULL THEN
    ALTER TABLE public.events ADD COLUMN IF NOT EXISTS status text DEFAULT 'published';
  END IF;
  IF to_regclass('public.routes') IS NOT NULL THEN
    ALTER TABLE public.routes ADD COLUMN IF NOT EXISTS is_public boolean DEFAULT true;
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_email()
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT lower(coalesce(auth.jwt() ->> 'email', ''))
$$;

-- SECURITY DEFINER so it can read user_profiles without tripping RLS recursion.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_profiles
    WHERE user_id = auth.uid() AND role = 'admin'
  )
$$;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated;

-- Stamp created_by with the caller's email; non-admins can't spoof it.
CREATE OR REPLACE FUNCTION public.stamp_created_by()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.created_by IS NULL OR NOT public.is_admin() THEN
      NEW.created_by := public.current_email();
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    NEW.created_by := OLD.created_by;  -- ownership never changes
  END IF;
  RETURN NEW;
END $$;

-- Drop every existing policy on a table (names in the old files were inconsistent).
CREATE OR REPLACE FUNCTION pg_temp.drop_policies(t text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE p record;
BEGIN
  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = t LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.has_col(t text, c text)
RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = t AND column_name = c)
$$;

-- ---------------------------------------------------------------------
-- 1. user_profiles — close the privilege escalation
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_profile_role()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- auth.uid() is NULL for service-role / SQL editor: allow those.
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.role := 'user';
    NEW.user_id := auth.uid();
  ELSE
    NEW.role := OLD.role;
    NEW.user_id := OLD.user_id;
    NEW.email := OLD.email;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_profile_role ON public.user_profiles;
CREATE TRIGGER trg_guard_profile_role
  BEFORE INSERT OR UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_role();

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
SELECT pg_temp.drop_policies('user_profiles');
CREATE POLICY profiles_select ON public.user_profiles FOR SELECT
  USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY profiles_insert ON public.user_profiles FOR INSERT
  WITH CHECK (user_id = auth.uid());
CREATE POLICY profiles_update ON public.user_profiles FOR UPDATE
  USING (user_id = auth.uid() OR public.is_admin())
  WITH CHECK (user_id = auth.uid() OR public.is_admin());
CREATE POLICY profiles_delete ON public.user_profiles FOR DELETE
  USING (public.is_admin());

-- ---------------------------------------------------------------------
-- 2. Policy builder
--    mode 'admin'   : public read, admin-only write (site content)
--    mode 'owned'   : public read, any member creates, owner/admin edit
--    mode 'private' : owner/admin read + write (tickets, rsvps)
--    mode 'mine'    : rows keyed by user_email; owner/admin only
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pg_temp.apply(t text, mode text, public_read text DEFAULT 'true')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE owner_pred text;
BEGIN
  IF to_regclass('public.' || t) IS NULL THEN
    RAISE NOTICE 'skip %: table not found', t; RETURN;
  END IF;

  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  PERFORM pg_temp.drop_policies(t);

  IF pg_temp.has_col(t, 'created_by') THEN
    owner_pred := 'lower(created_by) = public.current_email()';
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN created_by SET DEFAULT public.current_email()', t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_stamp_created_by ON public.%I', t);
    EXECUTE format('CREATE TRIGGER trg_stamp_created_by BEFORE INSERT OR UPDATE ON public.%I
                    FOR EACH ROW EXECUTE FUNCTION public.stamp_created_by()', t);
  ELSIF pg_temp.has_col(t, 'user_id') THEN
    owner_pred := 'user_id = auth.uid()';
  ELSIF pg_temp.has_col(t, 'user_email') THEN
    owner_pred := 'lower(user_email) = public.current_email()';
  ELSE
    owner_pred := 'false';
  END IF;

  IF mode = 'admin' THEN
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT USING (%s)', t||'_read', t, public_read);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin())', t||'_admin', t);

  ELSIF mode = 'owned' THEN
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT USING ((%s) OR %s OR public.is_admin())', t||'_read', t, public_read, owner_pred);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (true)', t||'_insert', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE USING (%s OR public.is_admin()) WITH CHECK (%s OR public.is_admin())', t||'_update', t, owner_pred, owner_pred);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE USING (%s OR public.is_admin())', t||'_delete', t, owner_pred);

  ELSIF mode = 'private' THEN
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT USING (%s OR public.is_admin())', t||'_read', t, owner_pred);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (true)', t||'_insert', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE USING (%s OR public.is_admin()) WITH CHECK (%s OR public.is_admin())', t||'_update', t, owner_pred, owner_pred);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE USING (%s OR public.is_admin())', t||'_delete', t, owner_pred);

  ELSIF mode = 'mine' THEN
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT USING ((%s) OR %s OR public.is_admin())', t||'_read', t, public_read, owner_pred);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (%s OR public.is_admin())', t||'_insert', t, owner_pred);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE USING (%s OR public.is_admin()) WITH CHECK (%s OR public.is_admin())', t||'_update', t, owner_pred, owner_pred);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE USING (%s OR public.is_admin())', t||'_delete', t, owner_pred);
  END IF;
END $$;

-- Site content: admin-only writes
SELECT pg_temp.apply('page_content',       'admin');
SELECT pg_temp.apply('site_settings',      'admin');
SELECT pg_temp.apply('testimonials',       'admin');
SELECT pg_temp.apply('challenges',         'admin');
SELECT pg_temp.apply('team_challenges',    'admin');
SELECT pg_temp.apply('unlockable_content', 'admin');
SELECT pg_temp.apply('instagram_settings', 'admin');
SELECT pg_temp.apply('strava_settings',    'admin');

-- Member content: anyone signed in can post, only the author or an admin can edit/delete
SELECT pg_temp.apply('events',        'owned', $q$status = 'published'$q$);
SELECT pg_temp.apply('routes',        'owned', 'is_public = true');
SELECT pg_temp.apply('blog_posts',    'owned', 'published = true');
SELECT pg_temp.apply('blog_comments', 'owned');
SELECT pg_temp.apply('route_comments','owned');
SELECT pg_temp.apply('forum_posts',   'owned');
SELECT pg_temp.apply('forum_replies', 'owned');
SELECT pg_temp.apply('badges',        'owned');

-- Private to the owner (and admins)
SELECT pg_temp.apply('event_rsvps',         'private');
SELECT pg_temp.apply('event_registrations', 'private');
SELECT pg_temp.apply('tickets',             'private');
SELECT pg_temp.apply('reports',             'private');

-- Per-user rows keyed by user_email
SELECT pg_temp.apply('user_points',  'mine');            -- leaderboard stays public
SELECT pg_temp.apply('achievements', 'mine');
SELECT pg_temp.apply('user_unlocks', 'mine', 'false');
SELECT pg_temp.apply('notifications','mine', 'false');

-- Notifications are sent to other members (event reminders, buddy requests),
-- so allow inserting for anyone, but only the recipient can read/clear them.
DO $$ BEGIN
  IF to_regclass('public.notifications') IS NOT NULL THEN
    DROP POLICY IF EXISTS notifications_insert ON public.notifications;
    CREATE POLICY notifications_insert ON public.notifications FOR INSERT TO authenticated WITH CHECK (true);
  END IF;
END $$;

-- Buddies: either side of the pair can see / update the request.
DO $$ BEGIN
  IF to_regclass('public.buddies') IS NOT NULL THEN
    ALTER TABLE public.buddies ENABLE ROW LEVEL SECURITY;
    PERFORM pg_temp.drop_policies('buddies');
    CREATE POLICY buddies_read ON public.buddies FOR SELECT
      USING (lower(user_email) = public.current_email() OR lower(buddy_email) = public.current_email() OR public.is_admin());
    CREATE POLICY buddies_insert ON public.buddies FOR INSERT TO authenticated
      WITH CHECK (lower(user_email) = public.current_email());
    CREATE POLICY buddies_update ON public.buddies FOR UPDATE
      USING (lower(user_email) = public.current_email() OR lower(buddy_email) = public.current_email() OR public.is_admin());
    CREATE POLICY buddies_delete ON public.buddies FOR DELETE
      USING (lower(user_email) = public.current_email() OR lower(buddy_email) = public.current_email() OR public.is_admin());
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 3. Counters members are allowed to bump on rows they don't own.
--    The app called .update() on these directly; that now needs RLS rights
--    members shouldn't have, so these RPCs do the narrow write instead.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.increment_blog_view(post_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.blog_posts SET view_count = coalesce(view_count, 0) + 1
  WHERE id = post_id AND published = true;
$$;

CREATE OR REPLACE FUNCTION public.join_challenge(challenge_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.challenges SET participant_count = coalesce(participant_count, 0) + 1
  WHERE id = challenge_id AND auth.uid() IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.join_team(team_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.team_challenges
     SET team_members = array_append(coalesce(team_members, '{}'), public.current_email())
   WHERE id = team_id
     AND auth.uid() IS NOT NULL
     AND NOT (public.current_email() = ANY (coalesce(team_members, '{}')));
$$;

CREATE OR REPLACE FUNCTION public.bump_forum_reply(post_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.forum_posts
     SET reply_count = coalesce(reply_count, 0) + 1, last_activity = now()
   WHERE id = post_id AND auth.uid() IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.increment_blog_view(uuid), public.join_challenge(uuid),
                       public.join_team(uuid), public.bump_forum_reply(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_blog_view(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.join_challenge(uuid), public.join_team(uuid),
                          public.bump_forum_reply(uuid) TO authenticated;
