#!/bin/zsh
# Moves Kian's order (ord-e742d43c) from the Christmas story v1 to v3 (Dana's hair masks on p34-62) and re-runs every flagged page.
cd "/Users/saleh-jor17/Desktop/Saleh/Sard/Sard Stories/Sard-Stories"
DB=storage/app.sqlite; O=ord-e742d43c; P=dana-and-the-stolen-christmas-st-de863f
cp $DB storage/app.sqlite.before-order-kian-v3.bak
FLAGGED=($(sqlite3 $DB "select replace(scene_id,'$P-v1-p','') from scene_results r where order_id='$O' and status<>'done' and id=(select max(id) from scene_results where order_id='$O' and scene_id=r.scene_id)"))
# Pages that passed keep their v1 result (cost 0, not counted twice).
sqlite3 $DB "
insert into scene_results (order_id, scene_id, status, path, flagged_instances, cost_usd, outside_union_identical, created_at)
select order_id, replace(scene_id,'-v1-','-v3-'), status, path, flagged_instances, 0, outside_union_identical, created_at
from scene_results r where order_id='$O' and scene_id like '$P-v1-%' and status='done'
  and id = (select max(id) from scene_results where order_id='$O' and scene_id=r.scene_id);
update order_scenes set scene_id=replace(scene_id,'$P-v1-','$P-v3-') where order_id='$O';
update orders set story_version=3, status='running' where id='$O';
select 'linked', count(*), sum(scene_id in (select id from scenes)) from order_scenes where order_id='$O';
select 'carried', count(*) from scene_results where order_id='$O' and scene_id like '%-v3-%';"
./node_modules/.bin/tsx scripts/tmp-queue-pages.ts $O ${FLAGGED[@]}
