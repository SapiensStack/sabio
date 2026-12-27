/**
 * useApiError
 *
 * 将服务端返回的 error_code 映射为本地化错误文案。
 *
 * 用法：
 *   const { apiErrorMessage } = useApiError()
 *
 *   try {
 *     await api.post(...)
 *   } catch (e) {
 *     someRef.value = apiErrorMessage(e)
 *   }
 */
import { useI18n } from 'vue-i18n'

export function useApiError() {
  const { t, te } = useI18n()

  /**
   * 从捕获到的 Error 对象中提取本地化错误文案。
   *
   * 优先用 error_code 查 i18n，找不到则 fallback 到 error.message。
   */
  function apiErrorMessage(err: unknown): string {
    if (!(err instanceof Error)) return t('common.operationFailed')
    const code = (err as Error & { error_code?: string }).error_code
    if (code) {
      const key = `apiError.${code}`
      if (te(key)) return t(key)
    }
    return err.message || t('common.operationFailed')
  }

  return { apiErrorMessage }
}