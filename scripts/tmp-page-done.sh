#!/bin/bash
# One-off: prints one line per new finished page of an order (status, preview PNG, next pages) and writes the preview.
cd "$(dirname "$0")/.." || exit 1
order=$1; prefix=$2; last=${3:-$(sqlite3 storage/app.sqlite "select max(id) from scene_results where order_id='$order'")}
mkdir -p out/order-test/ayah/done
while true; do
  rows=$(sqlite3 -separator '|' storage/app.sqlite "select id, replace(scene_id,'$prefix',''), status, path, substr(coalesce(flagged_instances,''),1,220) from scene_results where order_id='$order' and id>$last order by id" 2>/dev/null)
  if [ -n "$rows" ]; then
    while IFS='|' read -r id pg st path fl; do
      last=$id
      img="$PWD/out/order-test/ayah/done/$pg-$id.png"
      sips -Z 1600 "$path" --out "$img" </dev/null >/dev/null 2>&1 || img="(preview failed)"
      nx=$(./node_modules/.bin/tsx scripts/tmp-next.ts "$order" </dev/null 2>/dev/null)
      cost=$(sqlite3 storage/app.sqlite "select printf('%.2f',actual_cost) from orders where id='$order'" </dev/null)
      echo "PAGE $pg $st | img $img | $nx | \$$cost | $fl"
    done <<< "$rows"
  fi
  sleep 20
done
