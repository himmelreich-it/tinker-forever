-- Fishing: per zone, the Classic chance (percent) that a cast there gives the
-- fish. Null for nodes. A fish's count is what players' addons caught there.
alter table gather_zone_counts add column chance real;
-- Fishing synced before its water was read; load it again.
delete from sync_state where key = 'foreverdb:fishing';
