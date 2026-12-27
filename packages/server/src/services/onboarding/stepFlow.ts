/** Onboarding 可选能力步骤的顺序解析。 */
import { ONBOARDING_STEPS } from './types.js'
import type { OnboardingStep } from './types.js'

/** 影响 onboarding 可选步骤的能力状态。 */
export interface OnboardingStepCapabilities {
  feishuBound: boolean
}

/** 返回当前步骤之后首个满足能力条件的步骤。 */
export function resolveNextOnboardingStep(
  currentStep: OnboardingStep,
  capabilities: OnboardingStepCapabilities,
): OnboardingStep | null {
  const currentIndex = ONBOARDING_STEPS.indexOf(currentStep)
  if (currentIndex < 0) return null

  for (const candidate of ONBOARDING_STEPS.slice(currentIndex + 1)) {
    if (
      (candidate === 'feishu_manage_permission' || candidate === 'feishu_group_collaboration')
      && !capabilities.feishuBound
    ) continue
    return candidate
  }
  return null
}
