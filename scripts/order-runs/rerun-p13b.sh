#!/bin/zsh
# Waits for page 29 (v8), then moves the order to story v9 and queues page 13.
cd "/Users/saleh-jor17/Desktop/Saleh/Sard/Sard Stories/Sard-Stories"
DB=storage/app.sqlite; O=ord-ce88e7cb
until [ "$(sqlite3 $DB "select count(*) from scene_results where order_id='$O' and cost_usd>0 and scene_id='world-cup-dream-68e198-v8-p29'")" -ge 1 ]; do sleep 15; done
cp $DB storage/app.sqlite.before-order-v9.bak
sqlite3 $DB "
insert into scene_results (order_id, scene_id, status, path, flagged_instances, cost_usd, outside_union_identical, created_at)
select order_id, replace(scene_id,'-v8-','-v9-'), status, path, flagged_instances, 0, outside_union_identical, created_at
from scene_results r where order_id='$O' and scene_id like '%-v8-%' and scene_id not like '%-v8-p13'
  and id = (select max(id) from scene_results where order_id='$O' and scene_id=r.scene_id);
update order_scenes set scene_id=replace(scene_id,'-v8-','-v9-') where order_id='$O';
update orders set story_version=9 where id='$O';
select 'linked', count(*), sum(scene_id in (select id from scenes)) from order_scenes where order_id='$O';"
./node_modules/.bin/tsx scripts/tmp-queue-pages.ts $O 13
