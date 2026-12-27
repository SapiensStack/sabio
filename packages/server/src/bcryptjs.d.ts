/**
 * bcryptjs v2.4.3 类型声明
 * 原因：bcryptjs@2.4.3 不包含内置类型，@types/bcryptjs@3 是一个错误的 stub，
 * 实际只有更新版本才自带类型，故手动声明常用接口。
 */
declare module 'bcryptjs' {
  /**
   * 同步生成哈希值
   * @param data 原始字符串
   * @param saltOrRounds salt 字符串或 rounds 数量
   */
  export function hashSync(data: string, saltOrRounds: string | number): string

  /**
   * 同步比对密码与哈希
   * @param data 原始字符串
   * @param encrypted 已哈希字符串
   */
  export function compareSync(data: string, encrypted: string): boolean

  /**
   * 生成 salt
   * @param rounds 轮次，默认 10
   */
  export function genSaltSync(rounds?: number): string

  export function hash(data: string, saltOrRounds: string | number): Promise<string>
  export function compare(data: string, encrypted: string): Promise<boolean>
}
