#!/bin/sh
set -eu
umask 077
case "$REDIS_PASSWORD" in ''|*[!0-9a-f]*) exit 1 ;; esac
test "${#REDIS_PASSWORD}" -ge 32
case "$QUEUE_PREFIX" in ''|*[!A-Za-z0-9_-]*) exit 1 ;; esac
test "${#QUEUE_PREFIX}" -le 64

health_password=${REDIS_HEALTH_PASSWORD:-}
if [ -z "$health_password" ]; then
  health_password=$(printf 'endercharts-redis-health-v1:%s' "$REDIS_PASSWORD" | sha256sum | cut -d ' ' -f 1)
fi
case "$health_password" in *[!0-9a-f]*) exit 1 ;; esac
test "${#health_password}" -ge 32
test "$health_password" != "$REDIS_PASSWORD"

root=/run/endercharts-tls
install -d -m 0700 -o redis -g redis "$root"
install -m 0600 -o redis -g redis /config/endercharts-tls/redis.key "$root/redis.key"
install -m 0644 -o redis -g redis /config/endercharts-tls/redis.crt "$root/redis.crt"
printf '%s' "$health_password" > "$root/health-password"
printf '%s\n' \
  'bind 0.0.0.0' 'port 0' 'tls-port 6379' "tls-cert-file $root/redis.crt" "tls-key-file $root/redis.key" \
  'tls-auth-clients no' 'appendonly yes' 'maxmemory-policy noeviction' "aclfile $root/users.acl" \
  > "$root/redis.conf"

# BullMQ 5 uses Lua and blocking sorted sets with keys under its queue prefix.
queue_commands='+auth +hello +ping +quit +info +client|setname +client|setinfo +eval +evalsha +script|load +script|exists +multi +exec +discard +bzpopmin +del +exists +get +hdel +hexists +hget +hgetall +hincrby +hlen +hmget +hmset +hset +incr +lindex +llen +lpop +lpos +lpush +lrange +lrem +lset +ltrim +persist +pexpire +pttl +rename +rpop +rpoplpush +rpush +sadd +scard +set +sismember +smembers +srem +type +xadd +xlen +xread +xrange +xrevrange +xtrim +zadd +zcard +zcount +zpopmin +zrange +zrangebyscore +zrem +zremrangebyrank +zremrangebyscore +zrevrange +zrevrangebyscore +zscore'
printf '%s\n' \
  'user default off resetpass resetkeys resetchannels -@all' \
  "user endercharts-health on >$health_password resetkeys resetchannels -@all +ping +info" \
  "user endercharts-worker on >$REDIS_PASSWORD resetkeys ~$QUEUE_PREFIX:* resetchannels -@all $queue_commands" \
  > "$root/users.acl"
chown redis:redis "$root/redis.conf" "$root/users.acl"
exec docker-entrypoint.sh redis-server "$root/redis.conf"
