const https = require('https');
const http  = require('http');

const CORS = {
  'Access-Control-Allow-Origin' : '*',
  'Access-Control-Allow-Headers': 'Authorization,Content-Type,x-wp-site',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
};

// ✅ إصلاح SSL: agent مخصص يتجاهل أخطاء الشهادة
const httpsAgent = new https.Agent({ rejectUnauthorized: false });

module.exports = async (req, res) => {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    Object.entries(CORS).forEach(([k,v]) => res.setHeader(k, v));
    return res.status(204).end();
  }

  const h    = req.headers || {};
  const site = (h['x-wp-site'] || process.env.WP_URL || '').replace(/\/+$/, '');

  if (!site) {
    Object.entries(CORS).forEach(([k,v]) => res.setHeader(k, v));
    res.setHeader('Content-Type','application/json');
    return res.status(400).json({ error: 'x-wp-site header missing' });
  }

  // تنظيف المسار: احذف /api/wp من البداية
  const rawPath = (req.url || '').replace(/^\/api\/wp/, '') || '/';
  const target  = site + rawPath;

  // بناء headers الطلب
  const reqH = {
    'Accept'    : 'application/json',
    'User-Agent': 'Mozilla/5.0 VercelProxy/1.0',
  };
  try { reqH['Host'] = new URL(site).hostname; } catch(e){}

  if (h['authorization'])  reqH['Authorization']  = h['authorization'];
  if (h['content-type'])   reqH['Content-Type']   = h['content-type'];
  else                     reqH['Content-Type']   = 'application/json';

  // قراءة body
  const bodyStr = await new Promise((resolve) => {
    let data = '';
    req.on('data', chunk => data += chunk);
    req.on('end', () => resolve(data || null));
  });
  if (bodyStr) reqH['Content-Length'] = String(Buffer.byteLength(bodyStr));

  return new Promise((resolve) => {
    try {
      const u   = new URL(target);
      const lib = u.protocol === 'https:' ? https : http;

      const reqOpts = {
        hostname : u.hostname,
        port     : u.port || (u.protocol === 'https:' ? 443 : 80),
        path     : u.pathname + u.search,
        method   : req.method,
        headers  : reqH,
        timeout  : 28000,
        agent    : u.protocol === 'https:' ? httpsAgent : undefined,
      };

      const proxyReq = lib.request(reqOpts, (proxyRes) => {
        const buf = [];
        proxyRes.on('data', c => buf.push(c));
        proxyRes.on('end', () => {
          const body = Buffer.concat(buf).toString();
          const ct2  = proxyRes.headers['content-type'] || 'application/json';
          Object.entries(CORS).forEach(([k,v]) => res.setHeader(k, v));
          res.setHeader('Content-Type', ct2);
          if (proxyRes.headers['x-wp-total'])      res.setHeader('x-wp-total',      proxyRes.headers['x-wp-total']);
          if (proxyRes.headers['x-wp-totalpages']) res.setHeader('x-wp-totalpages', proxyRes.headers['x-wp-totalpages']);
          if (proxyRes.headers['x-wp-nonce'])      res.setHeader('x-wp-nonce',      proxyRes.headers['x-wp-nonce']);
          res.status(proxyRes.statusCode).end(body);
          resolve();
        });
      });

      proxyReq.on('timeout', () => {
        proxyReq.destroy();
        Object.entries(CORS).forEach(([k,v]) => res.setHeader(k, v));
        res.status(504).json({ error: 'timeout', target });
        resolve();
      });

      proxyReq.on('error', (e) => {
        Object.entries(CORS).forEach(([k,v]) => res.setHeader(k, v));
        res.status(502).json({ error: e.message, code: e.code, target });
        resolve();
      });

      if (bodyStr) proxyReq.write(bodyStr);
      proxyReq.end();

    } catch (e) {
      Object.entries(CORS).forEach(([k,v]) => res.setHeader(k, v));
      res.status(500).json({ error: e.message, target });
      resolve();
    }
  });
};
