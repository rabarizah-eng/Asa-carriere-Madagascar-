-- Asa & Carrière Madagascar : dépôt de candidature avec consentement.
-- Garder le bucket candidate-documents en mode PRIVATE.

alter table public.candidates enable row level security;
grant insert on table public.candidates to anon;

drop policy if exists "Public can submit consented candidates" on public.candidates;
create policy "Public can submit consented candidates"
on public.candidates for insert to anon
with check (consent_given = true);

drop policy if exists "Public can upload candidate CVs" on storage.objects;
create policy "Public can upload candidate CVs"
on storage.objects for insert to anon
with check (
  bucket_id = 'candidate-documents'
  and (storage.foldername(name))[1] = 'candidates'
);

-- Aucune lecture publique des candidats ou des CV n'est autorisée ici.
-- L'accès administrateur sera ajouté après mise en place de l'authentification.
