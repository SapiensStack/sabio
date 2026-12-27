/**
 * Channel 模块统一出口
 *
 * 使用方只需：
 *   import { ChannelRouter, feishuAdapter } from '../channel/index.js'
 *   import type { ChannelAdapter, Channel } from '../channel/index.js'
 */

import { ChannelRouter } from './core/channelRouter.js'
import { FeishuChannelAdapter, feishuAdapter } from './providers/feishu/index.js'

export * from './core/types.js'
export { ChannelRouter }
export { IdentityMapper }          from './core/identityMapper.js'
export { FeishuWSManager }         from './providers/feishu/index.js'
export { FeishuChannelAdapter, feishuAdapter }

/** 全局渠道路由器实例。 */
export const channelRouter = new ChannelRouter(
  new Map([['feishu', feishuAdapter]])
)
