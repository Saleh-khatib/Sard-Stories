#!/bin/zsh
# Waits for page 45 (v10), then moves the order to story v11: same results, but pictures 59 and 61 swapped places.
cd "/Users/saleh-jor17/Desktop/Saleh/Sard/Sard Stories/Sard-Stories"
DB=storage/app.sqlite; O=ord-ce88e7cb; P=world-cup-dream-68e198
until [ "$(sqlite3 $DB "select count(*) from scene_results where order_id='$O' and scene_id='$P-v10-p45'")" -ge 1 ]; do sleep 15; done
cp $DB storage/app.sqlite.before-order-v11.bak
sqlite3 $DB "
insert into scene_results (order_id, scene_id, status, path, flagged_instances, cost_usd, outside_union_identical, created_at)
select order_id,
  case scene_id when '$P-v10-p59' then '$P-v11-p61' when '$P-v10-p61' then '$P-v11-p59' else replace(scene_id,'-v10-','-v11-') end,
  status, path, flagged_instances, 0, outside_union_identical, created_at
from scene_results r where order_id='$O' and scene_id like '%-v10-%'
  and id = (select max(id) from scene_results where order_id='$O' and scene_id=r.scene_id);
update order_scenes set scene_id=replace(scene_id,'-v10-','-v11-') where order_id='$O';
update orders set story_version=11 where id='$O';
update orders set status=case when (select count(*) from order_scenes os join scene_results r on r.id=(select max(id) from scene_results where order_id=os.order_id and scene_id=os.scene_id) where os.order_id='$O' and r.status<>'done')=0 then 'done' else 'flagged' end where id='$O';
select 'linked', count(*), sum(scene_id in (select id from scenes)) from order_scenes where order_id='$O';
select 'status', status, story_version from orders where id='$O';
select scene_id, substr(path, -40) from scene_results where order_id='$O' and scene_id in ('$P-v11-p59','$P-v11-p61');"
