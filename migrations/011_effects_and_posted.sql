-- What an item does, as its tooltip says: [{"trigger": "use", "text": "…"}, …].
-- Null means unknown (not looked up, or ForeverDB doesn't know); [] means none.
-- Looked up again on a new game build.
alter table items add column effects jsonb;
alter table items add column effects_build text;
alter table items add column effects_checked_at timestamptz;

-- Units newly put on the auction house since the previous snapshot. Null for
-- snapshots taken before this was kept.
alter table ah_sales_est add column posted_qty int;

-- sales_window_s, when the snapshot recorded posted_qty (an item without a sales
-- row then had nothing posted); null for older snapshots: there it is unknown.
alter table ah_snapshots add column posted_window_s int;
