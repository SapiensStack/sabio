/**
 * 返回 sabio 服务的 public base URL（不带末尾 /）。
 *
 * SABIO_HOST 为必填，必须是完整公网访问地址，包含 protocol、ip/hostname。
 * 标准 http/https 端口可以省略。
 */
export function getPublicBaseUrl(): string {
  const host = process.env.SABIO_HOST?.trim().replace(/\/+$/, '')
  if (!host) throw new Error('SABIO_HOST is not set')
  if (!/^https?:\/\//i.test(host)) {
    throw new Error('SABIO_HOST 必须配置完整公网访问地址，包含 protocol、ip/hostname')
  }

  const url = new URL(host)
  if (url.pathname !== '/' || url.search || url.hash) {
    throw new Error('SABIO_HOST 必须配置为不包含 path、query、hash 的公网 base URL')
  }
  return host
}
