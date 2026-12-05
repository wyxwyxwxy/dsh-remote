#!/usr/bin/env bash
# 多端点部署：把同一个 Worker 部署到多个 Cloudflare 账户，生成冗余端点。
# 用法：
#   1) 准备多个 Cloudflare 账户的 API Token，分别放在环境变量 CF_TOKEN_1 / CF_TOKEN_2 ...
#   2) ./deploy-multiregion.sh
#
# 原理：Agent 与网页都会对内置端点并发测速选最快；某个端点被阻断会自动切换。
# 即使只有一个账户，也建议至少配置 workers.dev + 自定义域两个入口。

set -e
cd "$(dirname "$0")"

echo "=== 部署主端点 (workers.dev) ==="
npx wrangler deploy

# 如果提供了额外 token，切换账户再部署（需要不同的 wrangler 账户配置）
for i in 1 2 3; do
  varname="CF_TOKEN_$i"
  token="${!varname:-}"
  if [ -n "$token" ]; then
    echo "=== 部署额外端点 $i ==="
    CLOUDFLARE_API_TOKEN="$token" npx wrangler deploy --name "dsh-remote-relay-$i"
  fi
done

echo "=== 完成 ==="
echo "把所有生成的域名填入 agent/config.json 的 endpoints 数组，"
echo "以及控制端部署目录下的 endpoint 列表。"
