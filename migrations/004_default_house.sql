-- Default auction house: EU Alliance house 110 (Normal ruleset). Which of the
-- five Alliance houses belongs to our players is still to be checked; change it
-- with `pnpm admin set-houses ID:NAME`.
update settings set value = '[{"id": 110, "name": "Alliance"}]' where key = 'houses' and value = '[]'::jsonb;
