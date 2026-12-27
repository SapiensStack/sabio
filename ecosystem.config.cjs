module.exports = {
  apps: [
    {
      name: 'sabio',
      // 使用 tsx 直接运行 TypeScript 源文件，无需编译步骤
      // tsx 安装在 packages/server 的本地 node_modules 中
      // 注意：.env.prod 中的变量全部以 SABIO_ 为前缀，
      // 避免与宿主机 / 其他项目环境变量冲突。
      script: './node_modules/.bin/tsx',
      // 加载生产环境变量文件（Node.js --env-file 不会覆盖已有变量）
      args: '--env-file .env.prod src/index.ts',
      cwd: './packages/server',
      interpreter: 'none',
      env: {
        NODE_ENV: 'production',
      },
      // 崩溃自动重启
      autorestart: true,
      max_restarts: 10,
      restart_delay: 3000,
      // 日志
      out_file: '/tmp/sabio-server.log',
      error_file: '/tmp/sabio-server-error.log',
      merge_logs: true,
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
    },
  ],
}
