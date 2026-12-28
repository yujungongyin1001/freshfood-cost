# 宠物鲜食成本测算

网页版鲜食成本测算工具（食材按占比录入，自动反推克重与成本），配一个飞书中转服务（Cloudflare Worker）。多人打开同一个网址填写，数据直接读写飞书多维表格。

## 线上页面

- 网页：https://4mj2vqhqtjbqa.doubao.link/app/app_17kk5bc5e92
- 飞书多维表格：https://my.feishu.cn/base/SkO7bmXOkaLYxlsrcgIcCidNnGf

## 结构

- `index.html` —— 前端页面（单文件）
- `worker/feishu-worker.js` —— 中转服务，持有飞书凭证，替网页调飞书 API
- `wrangler.toml` —— 根目录配置，供 Cloudflare 一键部署 / CI 使用

## 为什么必须有个中转

飞书开放平台不允许浏览器直接调：`open.feishu.cn` 的 OPTIONS 预检返回 404（没有 CORS），
且 `app_secret` 绝不能出现在网页里。所以：网页 →(JSON)→ Worker →(带凭证)→ 飞书。

## 部署 Worker（免费，3 分钟）

1. 登录 https://dash.cloudflare.com → Workers & Pages → Create → Worker，命名 `freshfood-cost`。
2. 把 `worker/feishu-worker.js` 全部内容粘进编辑器，Deploy。
3. Settings → Variables and Secrets 加 7 个变量（均选 Secret）：

| 变量名 | 值 |
| --- | --- |
| `FEISHU_APP_ID` | 飞书应用 App ID（cli_ 开头） |
| `FEISHU_APP_SECRET` | 飞书应用 App Secret |
| `BASE_TOKEN` | `SkO7bmXOkaLYxlsrcgIcCidNnGf` |
| `T_RECIPES` | `tbl7xJBGjbJE4MlI` |
| `T_INGREDIENTS` | `tblozO9RfDdLQ64M` |
| `T_PARAMS` | `tbloAdcS1gcObvDd` |
| `ACCESS_KEY` | 自定义口令，建议必设，否则任何知道地址的人都能写表 |

4. 拿到 Worker 地址（形如 `https://xxx.workers.dev`），打开网页 →「参数设置」→「数据源」：
   - 接口地址：填 Worker 地址
   - 访问口令：填 `ACCESS_KEY` 的值
   - 点「保存并连接」，状态变「已连接」即成功（此配置存在各自浏览器本地，可多人各自配一次，
     或直接把带参数的网址发给他们：`?api=https://xxx.workers.dev&k=口令`）。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/data` | 读全部（食谱 + 食材 + 参数） |
| POST | `/recipe` | 新增/更新食谱 `{rid?, name, note, items:[{name,pct}]}` |
| POST | `/ingredient` | 新增/更新食材 `{rid?, name, sams, hema}` |
| DELETE | `/recipe/:rid` | 删除食谱 |
| DELETE | `/ingredient/:rid` | 删除食材 |

## 安全

- `app_secret` 只存在 Cloudflare 环境变量里，仓库和网页都不含凭证。
- 务必设 `ACCESS_KEY`，Worker 会对所有请求校验 `?k=`。
