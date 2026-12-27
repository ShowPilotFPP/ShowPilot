#!/usr/bin/env bash
# check.sh OLD_IMAGE NEW_IMAGE [volume|bind] [stop|kill]
# Fills a ShowPilot on OLD, moves its data to NEW (as `docker compose pull &&
# up -d` does), then back to OLD, checking nothing is lost on the way.
# ENGINES=1 also checks voices, ffmpeg and the tunnel program; LYRICS=1 lyrics too.
set -euo pipefail
OLD=$1 NEW=$2 KIND=${3:-volume} END=${4:-stop}
here=$(cd "$(dirname "$0")" && pwd)
c=sp-check-$$ ; v=sp-check-data-$$ ; b=$(mktemp -d)
if [ "$KIND" = bind ]; then mkdir "$b/data"; sudo chown 1000:1000 "$b/data"; data=$b/data; else data=$v; fi
cleanup() { code=$?; [ $code = 0 ] || docker logs --tail 60 "$c" 2>&1 || true; docker rm -f "$c" >/dev/null 2>&1 || true; docker volume rm "$v" >/dev/null 2>&1 || true; sudo rm -rf "$b"; exit $code; }
trap cleanup EXIT
run() {  # image: start it and wait until Docker calls it healthy
  docker run -d --name "$c" -e SHOWPILOT_NO_INSTALL_COUNT=1 -v "$data:/app/data" "$1" >/dev/null
  for _ in $(seq 90); do
    s=$(docker inspect -f '{{.State.Health.Status}}' "$c"); [ "$s" = healthy ] && return
    [ "$(docker inspect -f '{{.State.Running}}' "$c")" = true ] || break
    sleep 1
  done
  echo "$1 did not become healthy ($s)"; return 1
}
end() { if [ "$1" = kill ]; then docker kill "$c" >/dev/null; else docker stop "$c" >/dev/null; fi; docker rm "$c" >/dev/null; }
inside() { docker exec -i -w /app "${@:2}" "$c" node - < "$here/$1"; }
copy() { docker run --rm -u 0 --entrypoint sh -v "$data:/from:ro" -v "$b:/to" "$NEW" -c "rm -rf /to/$1; cp -a /from /to/$1"; }
compare() { copy after; docker run --rm -u 0 --entrypoint node -w /app -v "$b:/w" -v "$here:/t:ro" "$NEW" /t/compare.js "/w/$1" /w/after; }

echo "== $OLD -> $NEW ($KIND, $END)"
run "$OLD"
inside seed.js ${ENGINES:+-e SEED_VOICE=1}
end "$END"; copy before
run "$NEW"; inside verify.js; end stop
compare before
if [ -n "${ENGINES:-}" ]; then
  run "$NEW"; inside engines.js ${LYRICS:+-e CHECK_LYRICS=1}; end stop
fi
if [ "${BACK:-1}" = 1 ]; then echo "== back to $OLD"; run "$OLD"; inside verify.js; end stop; compare before; fi
echo "ALL PASSED: $OLD -> $NEW ($KIND, $END)"
