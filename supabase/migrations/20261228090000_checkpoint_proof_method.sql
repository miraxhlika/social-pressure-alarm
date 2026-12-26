-- How a checkpoint without a code is finished: a button, 30 steps, or an NFC tag.
-- Null means the copy comes from before there was a choice, and the app treats
-- that as the button, so existing rows need no backfill. Such a checkpoint still
-- has completion_method 'confirm', so older app versions, which never send these
-- columns, can check in too.
--
-- There is no check against completion_method on purpose. An older version can
-- change a walk to a code without touching proof_method, and that save must work.
alter table public.user_alarms
add column if not exists proof_method text,
add column if not exists proof_tag_id text;

alter table public.user_alarms
drop constraint if exists user_alarms_proof_method_check,
drop constraint if exists user_alarms_proof_tag_id_check;

alter table public.user_alarms
add constraint user_alarms_proof_method_check
check (proof_method is null or proof_method in ('confirm', 'walk', 'tag')),
-- A hash of the tag's number, never the number itself, and only with a tag.
add constraint user_alarms_proof_tag_id_check
check (
  case
    when proof_method = 'tag' then proof_tag_id is not null and proof_tag_id ~ '^tag1:[0-9a-f]{64}$'
    else proof_tag_id is null
  end
);
