#!/bin/zsh
# Moves Shahm's order (ord-1d80fd3f) from Barcelona story v1 to v2 and queues the pages v2 changed or that still need work.
cd "/Users/saleh-jor17/Desktop/Saleh/Sard/Sard Stories/Sard-Stories"
DB=storage/app.sqlite; O=ord-1d80fd3f
cp $DB storage/app.sqlite.before-order-shahm-v2.bak
# Carry over unchanged pages' latest v1 results (cost 0, not counted twice).
sqlite3 $DB "
insert into scene_results (order_id, scene_id, status, path, flagged_instances, cost_usd, outside_union_identical, created_at)
select order_id, replace(scene_id,'-v1-','-v2-'), status, path, replace(flagged_instances,'-v1\"','-v2\"'), 0, outside_union_identical, created_at
from scene_results r where order_id='$O' and scene_id like '%-bb098a-v1-%'
  and id = (select max(id) from scene_results where order_id='$O' and scene_id=r.scene_id)
  and replace(scene_id,'world-cup-dream-barcelona-bb098a-v1-','') not in ('p13','p15','p17','p19','p21','p57','p59','p61','p67');
update order_scenes set scene_id=replace(scene_id,'-bb098a-v1-','-bb098a-v2-') where order_id='$O';
update orders set story_version=2 where id='$O';
select 'linked', count(*), sum(scene_id in (select id from scenes)) from order_scenes where order_id='$O';
select 'carried', count(*) from scene_results where order_id='$O' and scene_id like '%-v2-%';"
./node_modules/.bin/tsx scripts/tmp-queue-pages.ts $O 13 15 17 19 21 57 59 61 67
