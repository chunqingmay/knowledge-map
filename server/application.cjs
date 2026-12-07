const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomBytes, createHash } = require('node:crypto');
const { MapCollection } = require('./map-collection.cjs');
const { NativeJobs } = require('./native-jobs.cjs');
const { NativeFiles } = require('./native-files.cjs');

const FILE_OPERATIONS = new Set(['folder', 'attach-folder', 'list', 'scan-folder', 'open']);
const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
};

/** 异步读取请求体并解析 JSON；超过大小限制或格式错误时抛错，空请求体返回空对象。 */
async function readJson(request, maxLength = 10000000) {
  request.setEncoding('utf8');
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > maxLength) throw new Error('数据过大');
  }
  return body ? JSON.parse(body) : {};
}

/** 按根目录、数据文件和本机模式组装服务，返回 server、store 和 jobs；创建数据目录但不自行监听端口。
 * @param options 可指定程序根目录、隔离数据文件、本机操作模式和测试替身。
 * @returns HTTP 服务、数据存储和本机任务队列；调用方负责监听及关闭。
 */
function createApplication(options = {}) {
  const root = options.root || path.resolve(__dirname, '..');
  const dataFile =
    options.dataFile || path.join(process.env.DATA_DIR || path.join(root, 'dev-data'), 'data.json');
  const mode = options.mode || process.env.NATIVE_MODE || 'local';
  const mapCollection = new MapCollection(dataFile);
  let learningRoutes;
  const sessionToken = randomBytes(24).toString('hex');
  const sessionNonce = randomBytes(18).toString('base64');
  const contentSecurityPolicy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${sessionNonce}' 'wasm-unsafe-eval'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "frame-src 'self' about:",
    'worker-src blob:',
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'",
  ].join('; ');
  const secretFile = process.env.NATIVE_TOKEN_FILE;
  const nativeSecret =
    options.nativeSecret ||
    (secretFile && fs.existsSync(secretFile) ? fs.readFileSync(secretFile, 'utf8').trim() : '');
  const jobs = new NativeJobs(nativeSecret);
  const native =
    options.native ||
    (mode === 'bridge'
      ? jobs
      : new NativeFiles({
          picker: path.join(root, 'desktop', 'FolderPicker.exe'),
          temporaryDirectory: path.join(path.dirname(dataFile), 'runtime'),
        }));

  const server = http.createServer(
    /* 校验主机和会话来源，分发健康、本机队列、地图及静态资源请求；失败统一返回 JSON 错误。 */ async (
      request,
      response,
    ) => {
      /** 以给定状态码返回不缓存的 UTF-8 JSON 响应。 */
      const send = (status, body) => {
        response.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        response.end(JSON.stringify(body));
      };
      const address = server.address();
      const acceptedHosts = new Set([`127.0.0.1:${address.port}`, `localhost:${address.port}`]);
      if (!acceptedHosts.has(request.headers.host)) return send(403, { error: '无效请求来源' });

      try {
        const url = new URL(request.url, 'http://127.0.0.1');
        if (url.pathname === '/healthz' && request.method === 'GET') {
          return send(200, {
            app: 'zhiye',
            mode,
            native: mode !== 'bridge' || jobs.connected,
            instance:
              mode === 'bridge'
                ? createHash('sha256').update(nativeSecret).digest('hex').slice(0, 16)
                : null,
          });
        }
        if (url.pathname.startsWith('/native/')) {
          if (!jobs.authenticate(request.headers)) return send(403, { error: '本机助手认证失败' });
          if (url.pathname === '/native/jobs' && request.method === 'GET')
            return send(200, jobs.poll());
          if (url.pathname === '/native/result' && request.method === 'POST') {
            jobs.finish(await readJson(request));
            return send(200, { ok: true });
          }
          return send(404, { error: '接口不存在' });
        }
        if (url.pathname.startsWith('/api/')) {
          if (request.headers['x-local-token'] !== sessionToken)
            return send(403, { error: '无效会话，请刷新页面' });
          const isGraphData = url.pathname === '/api/data' || url.pathname.startsWith('/api/learning/');
          const maxGraphBytes = 100 * 1024 * 1024;
          const input = await readJson(request, isGraphData ? maxGraphBytes : undefined);
          if (request.method === 'POST' && url.pathname.startsWith('/api/learning/')) {
            learningRoutes ??= import(pathToFileURL(path.join(__dirname, 'learning', 'routes.mjs')).href)
              .then(({ createLearningRoutes }) => createLearningRoutes({
                directory: path.dirname(dataFile), providers: options.learningProviders,
              })).catch((error) => {
                learningRoutes = null;
                throw error;
              });
            const routeLearning = await learningRoutes;
            const elementMapId = input.saveToElement === true ? request.headers['x-zhiye-map'] || mapCollection.current()?.id : undefined;
            return send(200, await routeLearning(url.pathname.slice('/api/learning/'.length), input,
              elementMapId ? () => mapCollection.storeFor(elementMapId) : undefined));
          }
          if (request.method === 'GET' && url.pathname === '/api/maps/current')
            return send(200, mapCollection.current(url.searchParams.get('map') || undefined));
          if (request.method === 'GET' && url.pathname === '/api/maps/all')
            return send(200, mapCollection.all());
          if (request.method === 'GET' && url.pathname === '/api/maps/backlinks')
            return send(200, mapCollection.backlinks(url.searchParams.get('map') || undefined));
          if (request.method === 'POST') {
            if (url.pathname === '/api/maps/list') return send(200, mapCollection.list(input.page));
            if (url.pathname === '/api/maps/create') return send(200, mapCollection.create(input.name));
            if (url.pathname === '/api/maps/open') return send(200, mapCollection.open(input.id));
            if (url.pathname === '/api/maps/delete') return send(200, mapCollection.delete(input.id));
          }
          const graphMapId = request.headers['x-zhiye-map'];
          if (url.pathname === '/api/data' && request.method === 'GET')
            return send(200, mapCollection.read(graphMapId));
          if (url.pathname === '/api/data' && request.method === 'POST') {
            mapCollection.storeFor(graphMapId).saveGraph(input);
            return send(200, { ok: true });
          }
          if (url.pathname === '/api/view-state' && request.method === 'POST') {
            mapCollection.storeFor(graphMapId).saveView(input);
            return send(200, { ok: true });
          }
          const operation = url.pathname.slice('/api/'.length);
          if (request.method === 'POST' && FILE_OPERATIONS.has(operation)) {
            const result =
              mode === 'bridge'
                ? await native.request(operation, input)
                : await native.execute(operation, input, mapCollection.fileFor(graphMapId));
            return send(200, result);
          }
          return send(404, { error: '接口不存在' });
        }

        const relative =
          url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
        const publicRoot = path.join(root, 'public');
        const file = path.resolve(publicRoot, relative);
        const pythonAssetTypes = {
          '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.zip': 'application/zip',
          '.json': 'application/json', '.txt': 'text/plain; charset=utf-8',
        };
        const extension = path.extname(file);
        const inPythonRuntime = file.startsWith(path.join(publicRoot, 'vendor', 'pyodide') + path.sep);
        const contentType = STATIC_TYPES[extension] || (inPythonRuntime ? pythonAssetTypes[extension] : undefined);
        if (!file.startsWith(`${publicRoot}${path.sep}`) || !contentType || !fs.existsSync(file)) {
          return send(404, { error: '文件不存在' });
        }
        // 图标保持二进制字节；只有首页需要文本替换，避免图片被 UTF-8 解码破坏。
        let content = fs.readFileSync(file);
        if (relative === 'index.html') {
          content = content
            .toString('utf8')
            .replace('__TOKEN__', sessionToken)
            .replace('__CSP_NONCE__', sessionNonce);
        }
        response.writeHead(200, {
          'Content-Type': contentType,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': contentSecurityPolicy,
        });
        response.end(content);
      } catch (error) {
        send(400, { error: error.message, ...(error.code === 'MAP_NOT_FOUND' ? { code: error.code } : {}) });
      }
    },
  );
  server.on('close', /* 服务关闭后拒绝并清理尚未完成的本机任务。 */ () => jobs.close());
  return { server, get store() { return mapCollection.storeFor(); }, jobs };
}

module.exports = { createApplication };
