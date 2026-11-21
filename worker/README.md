# Sinkode 玩家主页读取 Worker

Cloudflare Worker：只读代理 osu! API v2，为前端提供玩家公开主页 BBCode 原文与玩家名搜索。生产地址：<https://sinkode-osu-bbcode.2690153757.workers.dev>。

## 接口

- `GET /health`：健康检查。
- `GET /osu-user?id=<数字 ID 或 @用户名>`：读取玩家公开主页原文；可选 `mode=osu|taiko|fruits|mania`，默认 `osu`。
- `GET /osu-user/search?q=<关键词>&page=<1-5>`：按玩家名搜索候选，只返回前端需要的字段。

响应不包含 access token 或 `client_secret`；Worker 只访问 `osu.ppy.sh` 的固定 API 路径。

## 本地运行

```bash
npm ci
cp .dev.vars.example .dev.vars
npm test
npm run check
npm run dev
```

Windows 下把 `cp` 换成 `Copy-Item`；然后把两个占位值替换为本机凭据。`.dev.vars` 只保存在本机，已被 `.gitignore` 忽略。

## 配置与密钥

- `OSU_CLIENT_ID` 是公开的 OAuth 应用 ID，写在 `wrangler.jsonc` 的 `vars` 中。
- `OSU_CLIENT_SECRET` 是私有密钥，只允许放在 Cloudflare Secret 或本地 `.dev.vars`，不得提交到仓库、日志或响应中。
- CORS 白名单、按 IP 限流和全局限流同样在 `wrangler.jsonc` 的 `vars` 中调整。

首次部署或更换密钥时：

```bash
npx wrangler secret put OSU_CLIENT_SECRET
npm run deploy
```

`node_modules/`、`.dev.vars` 与 `.wrangler/` 均不进入版本库。
