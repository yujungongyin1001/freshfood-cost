/**
 * 宠物鲜食成本测算 · 飞书中转服务（Cloudflare Worker 单文件，零依赖）
 *
 * 作用：替网页调用飞书开放平台，凭证只存在 Worker 的环境变量里，不下发到网页。
 * 接口：
 *   GET    /data                 读全部（食谱 + 食材 + 参数）
 *   POST   /recipe               新增/更新食谱 {rid?, name, note, items:[{name,pct}]}
 *   POST   /ingredient           新增/更新食材 {rid?, name, sams, hema}
 *   DELETE /recipe/:rid          删除食谱
 *   DELETE /ingredient/:rid      删除食材
 *
 * 环境变量（在 Cloudflare 后台 Settings → Variables 里加，选 Encrypt）：
 *   FEISHU_APP_ID     = cli_xxx
 *   FEISHU_APP_SECRET = xxx
 *   BASE_TOKEN        = 多维表格 app_token
 *   T_RECIPES / T_INGREDIENTS / T_PARAMS = 三张表的 table_id
 *   ACCESS_KEY        = 可选，网页要带 ?k=xxx 才能读写；不填则不校验
 */

const FEISHU = 'https://open.feishu.cn/open-apis';

/* ---------- CORS ---------- */
function cors(extra = {}) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    ...extra,
  };
}
const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), { status, headers: cors({ 'Content-Type': 'application/json; charset=utf-8', ...extra }) });

/* ---------- token 缓存（Worker 实例内） ---------- */
let tokenCache = { token: '', expireAt: 0 };

async function getToken(env) {
  const now = Date.now();
  if (tokenCache.token && tokenCache.expireAt - 5 * 60 * 1000 > now) return tokenCache.token;
  const resp = await fetch(`${FEISHU}/auth/v3/tenant_access_token/internal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ app_id: env.FEISHU_APP_ID, app_secret: env.FEISHU_APP_SECRET }),
  });
  const d = await resp.json();
  if (d.code !== 0) throw new Error(`换 token 失败 code=${d.code} ${d.msg || ''}`);
  tokenCache = { token: d.tenant_access_token || d.access_token, expireAt: now + (d.expire || 7200) * 1000 };
  return tokenCache.token;
}

async function feishu(env, method, path, body) {
  const token = await getToken(env);
  const resp = await fetch(`${FEISHU}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json; charset=utf-8', Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const d = await resp.json();
  if (d.code !== 0) throw new Error(`飞书接口 code=${d.code} ${d.msg || ''}`);
  return d.data;
}

const tablePath = (env, tableId, recordId) =>
  `/bitable/v1/apps/${env.BASE_TOKEN}/tables/${tableId}/records` + (recordId ? `/${recordId}` : '');

/* ---------- 字段归一化 ---------- */
function asText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map((x) => (x && x.text) || '').join('');
  return String(v);
}
function asNum(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isNaN(n) ? null : n;
}

async function listRecords(env, tableId) {
  const out = [];
  let pageToken = '';
  do {
    const p = tablePath(env, tableId) + '?page_size=200' + (pageToken ? `&page_token=${pageToken}` : '');
    const d = await feishu(env, 'GET', p);
    (d.items || []).forEach((it) => out.push({ rid: it.record_id, fields: it.fields || {} }));
    pageToken = d.has_more ? d.page_token : '';
  } while (pageToken);
  return out;
}

async function readAll(env) {
  const ingRows = await listRecords(env, env.T_INGREDIENTS);
  const ingredients = ingRows.map((r) => ({
    rid: r.rid,
    name: asText(r.fields['食材名称']),
    sams: asNum(r.fields['山姆单价']),
    hema: asNum(r.fields['盒马单价']),
  }));

  const recRows = await listRecords(env, env.T_RECIPES);
  const recipes = recRows.map((r) => {
    let detail = [];
    const raw = asText(r.fields['食材明细']);
    try { detail = raw ? JSON.parse(raw) : []; } catch (e) { detail = []; }
    return {
      rid: r.rid,
      name: asText(r.fields['食谱名称']),
      note: asText(r.fields['备注']),
      items: detail.map((x) => ({ name: asText(x.name), pct: Number(x.pct ?? x.qty) || 0 })),
    };
  });

  const paramRows = await listRecords(env, env.T_PARAMS);
  const params = {};
  paramRows.forEach((r) => {
    const k = asText(r.fields['参数名']);
    if (k) params[k] = asText(r.fields['参数值']);
  });

  return { recipes, ingredients, params };
}

async function upsertRecipe(env, body) {
  const { rid, name, note, items } = body;
  if (!name) throw new Error('食谱名称不能为空');
  const all = await readAll(env);
  const priceMap = {};
  all.ingredients.forEach((g) => { priceMap[g.name] = g; });
  const detail = (items || []).map((it) => {
    const g = priceMap[it.name] || {};
    return { name: it.name, pct: Number(it.pct ?? it.qty) || 0, sams: g.sams, hema: g.hema };
  });
  const fields = { '食谱名称': name, '备注': note || '', '食材明细': JSON.stringify(detail) };
  if (rid) {
    await feishu(env, 'PUT', tablePath(env, env.T_RECIPES, rid), { fields });
    return { rid };
  }
  const d = await feishu(env, 'POST', tablePath(env, env.T_RECIPES), { fields });
  return { rid: d.record_id || (d.record && d.record.record_id) };
}

async function upsertIngredient(env, body) {
  const { rid, name, sams, hema } = body;
  if (!name) throw new Error('食材名称不能为空');
  const fields = {
    '食材名称': name,
    '山姆单价': sams === null || sams === undefined || sams === '' ? null : Number(sams),
    '盒马单价': hema === null || hema === undefined || hema === '' ? null : Number(hema),
  };
  if (rid) {
    await feishu(env, 'PUT', tablePath(env, env.T_INGREDIENTS, rid), { fields });
    return { rid };
  }
  const d = await feishu(env, 'POST', tablePath(env, env.T_INGREDIENTS), { fields });
  return { rid: d.record_id || (d.record && d.record.record_id) };
}

/* ---------- 入口 ---------- */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = decodeURIComponent(url.pathname);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors() });

    // 可选访问口令：配了 ACCESS_KEY 就必须带对
    if (env.ACCESS_KEY && url.searchParams.get('k') !== env.ACCESS_KEY) {
      return json({ ok: false, msg: '访问口令不正确' }, 401);
    }

    try {
      if (request.method === 'GET' && (path === '/data' || path === '/')) {
        return json({ ok: true, ...(await readAll(env)) });
      }
      if (request.method === 'POST' && path === '/recipe') {
        return json({ ok: true, ...(await upsertRecipe(env, await request.json())) });
      }
      if (request.method === 'POST' && path === '/ingredient') {
        return json({ ok: true, ...(await upsertIngredient(env, await request.json())) });
      }
      let m;
      if ((m = path.match(/^\/recipe\/([^/]+)$/)) && request.method === 'DELETE') {
        await feishu(env, 'DELETE', tablePath(env, env.T_RECIPES, m[1]));
        return json({ ok: true });
      }
      if ((m = path.match(/^\/ingredient\/([^/]+)$/)) && request.method === 'DELETE') {
        await feishu(env, 'DELETE', tablePath(env, env.T_INGREDIENTS, m[1]));
        return json({ ok: true });
      }
      return json({ ok: false, msg: '接口不存在：' + path }, 404);
    } catch (e) {
      return json({ ok: false, msg: e.message }, 500);
    }
  },
};
