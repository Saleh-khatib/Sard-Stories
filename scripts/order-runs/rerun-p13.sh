#!/bin/zsh
# Waits for the 4 queued re-renders, then moves page 13 to story v7, restarts the worker keeping attempts, and queues page 13.
cd "/Users/saleh-jor17/Desktop/Saleh/Sard/Sard Stories/Sard-Stories"
DB=storage/app.sqlite; O=ord-ce88e7cb
until [ "$(sqlite3 $DB "select count(distinct scene_id) from scene_results where order_id='$O' and cost_usd>0 and scene_id in ('world-cup-dream-68e198-v6-p11','world-cup-dream-68e198-v6-p23','world-cup-dream-68e198-v6-p29','world-cup-dream-68e198-v6-p31')")" = "4" ]; do sleep 15; done
echo "batch finished"
cp $DB storage/app.sqlite.before-order-v7.bak
# v7 differs from v6 only in page 13 (Dad's view): carry every other page's latest v6 result over (cost 0).
sqlite3 $DB "
insert into scene_results (order_id, scene_id, status, path, flagged_instances, cost_usd, outside_union_identical, created_at)
select order_id, replace(scene_id,'-v6-','-v7-'), status, path, flagged_instances, 0, outside_union_identical, created_at
from scene_results r where order_id='$O' and scene_id like '%-v6-%' and scene_id not like '%-v6-p13'
  and id = (select max(id) from scene_results where order_id='$O' and scene_id=r.scene_id);
update order_scenes set scene_id=replace(scene_id,'-v6-','-v7-') where order_id='$O';
update orders set story_version=7 where id='$O';
select 'linked', count(*), sum(scene_id in (select id from scenes)) from order_scenes where order_id='$O';"
