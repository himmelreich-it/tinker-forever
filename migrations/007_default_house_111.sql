-- The default auction house is EU Alliance house 111: a test listing posted in
-- game (December 2026) showed up there and in no other EU house. Only a
-- database still on the old default, house 110 alone, is moved.
update settings set value = '[{"id": 111, "name": "Alliance"}]' where key = 'houses' and value = '[{"id": 110, "name": "Alliance"}]'::jsonb;
