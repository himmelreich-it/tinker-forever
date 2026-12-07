-- First Aid bandages, built in so cloth → bandage → vendor flips work without a
-- ForeverDB key, as the Python prototype's hand-written recipe list did. Skill
-- levels are Classic values (yellow/green/grey unknown). A ForeverDB sync of
-- First Aid replaces these rows. Safe to run again (leaving sample mode does).

insert into items (id, name) values
  (2589, 'Linen Cloth'), (2592, 'Wool Cloth'), (4306, 'Silk Cloth'), (4338, 'Mageweave Cloth'), (14047, 'Runecloth'),
  (1251, 'Linen Bandage'), (2581, 'Heavy Linen Bandage'), (3530, 'Wool Bandage'), (3531, 'Heavy Wool Bandage'),
  (6450, 'Silk Bandage'), (6451, 'Heavy Silk Bandage'), (8544, 'Mageweave Bandage'), (8545, 'Heavy Mageweave Bandage'),
  (14529, 'Runecloth Bandage'), (14530, 'Heavy Runecloth Bandage')
on conflict (id) do nothing;

insert into recipes (id, profession, name, item_id, skill_orange, skill_source) values
  (3275, 'first-aid', 'Linen Bandage', 1251, 1, 'classic'),
  (3276, 'first-aid', 'Heavy Linen Bandage', 2581, 40, 'classic'),
  (3277, 'first-aid', 'Wool Bandage', 3530, 80, 'classic'),
  (3278, 'first-aid', 'Heavy Wool Bandage', 3531, 115, 'classic'),
  (7928, 'first-aid', 'Silk Bandage', 6450, 150, 'classic'),
  (7929, 'first-aid', 'Heavy Silk Bandage', 6451, 180, 'classic'),
  (10840, 'first-aid', 'Mageweave Bandage', 8544, 210, 'classic'),
  (10841, 'first-aid', 'Heavy Mageweave Bandage', 8545, 240, 'classic'),
  (18629, 'first-aid', 'Runecloth Bandage', 14529, 260, 'classic'),
  (18630, 'first-aid', 'Heavy Runecloth Bandage', 14530, 290, 'classic')
on conflict (id) do nothing;

insert into recipe_reagents (recipe_id, item_id, quantity) values
  (3275, 2589, 1), (3276, 2589, 2), (3277, 2592, 1), (3278, 2592, 2), (7928, 4306, 1),
  (7929, 4306, 2), (10840, 4338, 1), (10841, 4338, 2), (18629, 14047, 1), (18630, 14047, 2)
on conflict do nothing;

insert into recipe_sources (recipe_id, kind, cost_source, note)
select r.id, 'trainer', 'classic', 'First Aid trainer (Classic data)' from recipes r
where r.profession = 'first-aid' and not exists (select 1 from recipe_sources s where s.recipe_id = r.id);
