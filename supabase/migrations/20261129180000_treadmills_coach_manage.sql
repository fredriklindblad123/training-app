-- Tränarna förvaltar gruppens band (2026-11-29, begärt). Förut kunde bara
-- den som lagt in ett band ta bort det eller byta bild; testbanden var
-- inlagda av ett annat tränarkonto och gick inte att ta bort.

drop policy "treadmills: skaparen ändrar" on treadmills;
create policy "treadmills: skaparen eller en tränare ändrar"
  on treadmills for update to authenticated
  using (created_by = auth.uid()
         or exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'coach'));

drop policy "treadmills: skaparen tar bort" on treadmills;
create policy "treadmills: skaparen eller en tränare tar bort"
  on treadmills for delete to authenticated
  using (created_by = auth.uid()
         or exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'coach'));

drop policy "treadmill-photos: bandets skapare laddar upp" on storage.objects;
create policy "treadmill-photos: bandets skapare eller en tränare laddar upp"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'treadmill-photos'
    and (exists (select 1 from treadmills t
                 where t.id::text = (storage.foldername(name))[1] and t.created_by = auth.uid())
         or exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'coach'))
  );

drop policy "treadmill-photos: bandets skapare tar bort" on storage.objects;
create policy "treadmill-photos: bandets skapare eller en tränare tar bort"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'treadmill-photos'
    and (exists (select 1 from treadmills t
                 where t.id::text = (storage.foldername(name))[1] and t.created_by = auth.uid())
         or exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'coach'))
  );
