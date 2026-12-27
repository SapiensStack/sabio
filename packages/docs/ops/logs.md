# 日志

开发模式下日志直接输出到终端。

生产模式下通过 pm2 查看日志：

```bash
pm2 logs sabio
pm2 logs sabio --lines 200
```

默认日志路径：

| 类型 | 路径 |
| --- | --- |
| 标准输出 | `/tmp/sabio-server.log` |
| 错误日志 | `/tmp/sabio-server-error.log` |
