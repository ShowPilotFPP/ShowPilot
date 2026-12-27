#!/usr/bin/env bash
# restore-check.sh IMAGE
# Restores a backup from another kind of server (other port, other database
# path) into a fresh container. It must come back on its own port with the
# show, logins and show token, and keep them when the container is replaced.
set -euo pipefail
IMG=$1 TOKEN=restored-token-0123456789
here=$(cd "$(dirname "$0")" && pwd)
c=sp-restore-$$ ; a=sp-restore-a-$$ ; b=sp-restore-b-$$ ; f=$(mktemp)
cleanup() { code=$?; [ $code = 0 ] || docker logs --tail 60 "$c" 2>&1 || true; docker rm -f "$c" >/dev/null 2>&1 || true; docker volume rm "$a" "$b" >/dev/null 2>&1 || true; rm -f "$f"; exit $code; }
trap cleanup EXIT
answers() { for _ in $(seq 60); do curl -sf -m 3 http://127.0.0.1:3199/health >/dev/null && return; sleep 1; done; echo "nothing answers on the published port"; return 1; }
run() { docker run -d --name "$c" --restart unless-stopped -p 3199:3100 -e SHOWPILOT_NO_INSTALL_COUNT=1 -v "$1:/app/data" "$IMG" >/dev/null; answers; }
inside() { docker exec -i -w /app "${@:2}" "$c" node - < "$here/$1"; }

run "$a"; inside seed.js
for kind in config none; do
  echo "== backup $([ $kind = config ] && echo 'with the old server'"'"'s config.js' || echo 'without a config.js')"
  docker volume rm "$b" >/dev/null 2>&1 || true
  inside restore.js -e EXPORT=$TOKEN $([ $kind = none ] && printf "%s %s" -e NO_CONFIG=1 || true) > "$f"
  docker rm -f "$c" >/dev/null
  run "$b"
  docker exec -i "$c" sh -c 'cat > /tmp/b.json' < "$f"
  inside restore.js -e BACKUP_FILE=/tmp/b.json
  for _ in $(seq 30); do [ "$(docker inspect -f '{{.RestartCount}}' "$c")" -ge 1 ] && break; sleep 1; done
  answers; inside verify.js -e EXPECT_TOKEN=$TOKEN
  docker rm -f "$c" >/dev/null; run "$b"; inside verify.js -e EXPECT_TOKEN=$TOKEN   # the image is replaced
  docker rm -f "$c" >/dev/null; run "$a"
done
echo "RESTORE CHECK PASSED"
