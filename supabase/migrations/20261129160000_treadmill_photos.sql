-- En bild per löpband (2026-11-29, begärt): så att det syns vilket band som
-- menas när man väljer det för ett pass. Bilden förminskas i telefonen
-- innan den skickas (cirka 1280 px, JPEG).
--
-- Banden är gruppens, inte en löpares: alla inloggade ser alla band och
-- deras bilder. Bara den som skapat bandet byter bilden, samma regel som
-- för bandet självt.

alter table treadmills add column photo_path text;

insert into storage.buckets (id, name, public)
values ('treadmill-photos', 'treadmill-photos', false)
on conflict (id) do nothing;

create policy "treadmill-photos: inloggade läser"
  on storage.objects for select to authenticated
  using (bucket_id = 'treadmill-photos');

create policy "treadmill-photos: bandets skapare laddar upp"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'treadmill-photos'
    and exists (select 1 from treadmills t
                where t.id::text = (storage.foldername(name))[1] and t.created_by = auth.uid())
  );

create policy "treadmill-photos: bandets skapare byter"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'treadmill-photos'
    and exists (select 1 from treadmills t
                where t.id::text = (storage.foldername(name))[1] and t.created_by = auth.uid())
  );

create policy "treadmill-photos: bandets skapare tar bort"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'treadmill-photos'
    and exists (select 1 from treadmills t
                where t.id::text = (storage.foldername(name))[1] and t.created_by = auth.uid())
  );
