/** 外部插件实现统一清单。 */
import type { ExternalPlugin } from '../core/types.js'
import { feishuDirectoryPlugin } from './feishuDirectory.js'

/** 当前启用的外部插件；新增 provider 时在此显式注册。 */
export const externalPlugins: readonly ExternalPlugin[] = [feishuDirectoryPlugin]
