#!/bin/zsh
# Waits for the v5 book to finish, then moves the order to story v6 + settings v7 and re-renders the flagged pages.
cd "/Users/saleh-jor17/Desktop/Saleh/Sard/Sard Stories/Sard-Stories"
DB=storage/app.sqlite; O=ord-ce88e7cb
until [ "$(sqlite3 $DB "select count(*) from order_scenes where order_id='$O' and scene_id not in (select scene_id from scene_results where order_id='$O')")" = "0" ]; do sleep 15; done
echo "v5 book finished"
cp $DB storage/app.sqlite.before-v6.bak
# Unchanged pages: v6 is byte-identical to v5 except page 13's zones, so carry their v5 results over (cost 0, not counted twice).
sqlite3 $DB "
insert into scene_results (order_id, scene_id, status, path, flagged_instances, cost_usd, outside_union_identical, created_at)
select order_id, replace(scene_id,'-v5-','-v6-'), status, path, flagged_instances, 0, outside_union_identical, created_at
from scene_results r where order_id='$O' and scene_id like '%-v5-%'
  and id = (select max(id) from scene_results where order_id='$O' and scene_id=r.scene_id)
  and replace(scene_id,'world-cup-dream-68e198-v5-','') not in ('p1','p11','p13','p23','p29','p31');
update order_scenes set scene_id=replace(scene_id,'-v5-','-v6-') where order_id='$O';
update orders set story_version=6, settings_version=7 where id='$O';
select 'linked', count(*), sum(scene_id in (select id from scenes)) from order_scenes where order_id='$O';
select 'order', story_version, settings_version from orders where id='$O';"
echo "order moved to v6 / settings v7"
