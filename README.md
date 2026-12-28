# 宠物鲜食成本测算

网页版鲜食成本测算工具 + 飞书中转服务（Cloudflare Worker）。
多人打开同一个网址填写，数据直接读写飞书多维表格。

## 结构

- `index.html` —— 前端页面（单文件，可直接用 GitHub Pages 打开）
- `worker/feishu-worker.js` —— 中转服务，持有飞书凭证，替网页调飞书 API
- `worker/wrangler.toml` —— Worker 配置

## 为什么需要中转

飞书开放平台不允许浏览器直接调用（预检请求返回 404，没有 CORS），
而且 app_secret 绝不能出现在网页里。所以：网页 →(JSON)→ Worker →(带凭证)→ 飞书。

## 部署 Worker（免费，约 3 分钟）

1. 注册/登录 Cloudflare → Workers & Pages → Create → Worker。
2. 把 `worker/feishu-worker.js` 全部内容粘进去，Deploy。
3. 在 Settings → Variables and Secrets 里加 7 个变量（都选 Secret），详见部署说明。
4. 拿到 Worker 地址（形如 `https://xxx.workers.dev`），打开网页 →「参数设置」→「数据源」填进去 → 保存并连接。

也可以在地址后带参数直接连：`index.html?api=https://xxx.workers.dev&k=你的口令`

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/data` | 读全部（食谱 + 食材 + 参数） |
| POST | `/recipe` | 新增/更新食谱 `{rid?, name, note, items:[{name,pct}]}` |
| POST | `/ingredient` | 新增/更新食材 `{rid?, name, sams, hema}` |
| DELETE | `/recipe/:rid` | 删除食谱 |
| DELETE | `/ingredient/:rid` | 删除食材 |

## 安全

- app_secret 只存在 Cloudflare 环境变量里，仓库和网页都不含凭证。
- 建议设 `ACCESS_KEY`，否则任何知道 Worker 地址的人都能写你的表。
