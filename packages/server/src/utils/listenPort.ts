export function getListenPort(): number {
  const raw = process.env.SABIO_PORT?.trim() || '3100'
  const port = Number(raw)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error('SABIO_PORT 必须配置为有效的服务监听端口')
  }
  return port
}
