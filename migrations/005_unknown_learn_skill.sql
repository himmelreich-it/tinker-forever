-- Some recipes have no known learn skill in ForeverDB (26 of 196 Alchemy
-- recipes in build 1.60.1). Store that as unknown rather than guessing.
alter table recipes alter column skill_orange drop not null;
