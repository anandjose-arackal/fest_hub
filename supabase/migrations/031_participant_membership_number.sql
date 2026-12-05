-- Optional membership number captured at registration (after date of birth).
ALTER TABLE public.participants ADD COLUMN IF NOT EXISTS membership_number text;
