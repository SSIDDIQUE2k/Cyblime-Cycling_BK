-- Cyblime site: blog posts + videos, and a public bucket for uploaded media.
-- Run once in Supabase → SQL Editor. Safe to run again.
--
-- The website reads and writes this table only from its server, using the
-- service role key, so RLS is on with no policies: browsers can't touch it.

CREATE TABLE IF NOT EXISTS public.site_posts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind         text NOT NULL CHECK (kind IN ('blog', 'video')),
  slug         text NOT NULL UNIQUE,
  title        text NOT NULL,
  summary      text,
  body         text,
  cover_url    text,
  cover_alt    text,
  captions_url text,
  video_url    text,
  published    boolean NOT NULL DEFAULT false,
  published_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- Accessibility fields (also added here in case the table was created earlier).
ALTER TABLE public.site_posts ADD COLUMN IF NOT EXISTS cover_alt text;
ALTER TABLE public.site_posts ADD COLUMN IF NOT EXISTS captions_url text;

CREATE INDEX IF NOT EXISTS site_posts_published_idx
  ON public.site_posts (published, published_at DESC);

ALTER TABLE public.site_posts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_posts FROM anon, authenticated;

-- Public bucket for uploaded videos and cover images (50 MB per file).
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'cyblime-media', 'cyblime-media', true, 52428800,
  ARRAY['video/mp4', 'video/webm', 'video/quicktime', 'image/jpeg', 'image/png', 'image/webp', 'text/vtt']
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
