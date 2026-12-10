-- Treatments the owner offers for two in the booking panel ("Disponible en pareja").
alter table public.treatment_settings
  add column if not exists couples_enabled boolean not null default false;
