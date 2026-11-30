#!/bin/zsh
# Waits for pages 13 and 31 (v7), then moves the order to story v8 and queues page 29.
cd "/Users/saleh-jor17/Desktop/Saleh/Sard/Sard Stories/Sard-Stories"
DB=storage/app.sqlite; O=ord-ce88e7cb
until [ "$(sqlite3 $DB "select count(distinct scene_id) from scene_results where order_id='$O' and cost_usd>0 and scene_id in ('world-cup-dream-68e198-v7-p13','world-cup-dream-68e198-v7-p31')")" = "2" ]; do sleep 15; done
cp $DB storage/app.sqlite.before-order-v8.bak
sqlite3 $DB "
insert into scene_results (order_id, scene_id, status, path, flagged_instances, cost_usd, outside_union_identical, created_at)
select order_id, replace(scene_id,'-v7-','-v8-'), status, path, flagged_instances, 0, outside_union_identical, created_at
from scene_results r where order_id='$O' and scene_id like '%-v7-%' and scene_id not like '%-v7-p29'
  and id = (select max(id) from scene_results where order_id='$O' and scene_id=r.scene_id);
update order_scenes set scene_id=replace(scene_id,'-v7-','-v8-') where order_id='$O';
update orders set story_version=8 where id='$O';
select 'linked', count(*), sum(scene_id in (select id from scenes)) from order_scenes where order_id='$O';"
./node_modules/.bin/tsx scripts/tmp-queue-pages.ts $O 29
