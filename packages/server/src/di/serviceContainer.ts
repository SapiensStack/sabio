/**
 * 全局服务容器缓存。
 *
 * 仅由应用组合根初始化；允许 channel、engine、lib 在函数执行时读取。
 */
import type { AwilixContainer } from 'awilix'
import type { AppCradle } from './types.js'

/** 当前进程唯一的服务容器实例。 */
let serviceContainer: AwilixContainer<AppCradle> | null = null

/**
 * 设置全局服务容器。
 * 仅允许应用组合根在创建完成后调用；重复设置同一实例时保持幂等。
 */
export function setServiceContainer(container: AwilixContainer<AppCradle>): void {
  if (serviceContainer && serviceContainer !== container) {
    throw new Error('[di] service container has already been set')
  }
  serviceContainer = container
}

/**
 * 返回已初始化的全局服务容器。
 * 必须在应用组合根完成 setServiceContainer() 后调用。
 */
export function getServiceContainer(): AwilixContainer<AppCradle> {
  if (!serviceContainer) {
    throw new Error('[di] service container has not been initialized')
  }
  return serviceContainer
}
