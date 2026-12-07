const { spawn } = require('node:child_process');
const { createApplication } = require('./server/application.cjs');
const port = Number(process.env.PORT || 4319);
const host = process.env.HOST || '127.0.0.1';
const { server } = createApplication();
server.listen(
  port,
  host,
  /* 服务开始监听后输出访问地址，在 Windows 且未禁用自动打开时启动浏览器。 */ () => {
    const url = 'http://127.0.0.1:' + port;
    console.log('知野已启动：' + url);
    if (process.platform === 'win32' && !process.argv.includes('--no-open'))
      spawn('explorer.exe', [url], { windowsHide: true });
  },
);
server.on(
  'error',
  /* 记录服务监听失败的原因，并设置失败退出状态。 */ (error) => {
    console.error('启动失败：' + error.message);
    process.exitCode = 1;
  },
);
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, /* 收到退出信号后关闭 HTTP 服务，停止接受新连接。 */ () => server.close());
