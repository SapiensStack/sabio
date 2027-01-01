/**
 * 应用依赖注入容器。
 * 集中维护公共容器配置和 services 直接子级模块注册。
 */
import {
  InjectionMode,
  asFunction,
  asValue,
  createContainer,
  type AwilixContainer,
} from 'awilix'
import { getVisibleUserIds } from '../utils/orgVisibility.js'
import database from '../db/index.js'
import { channelRouter } from '../channel/index.js'
import { getOidcCookieKeyMaterial } from '../config/oidc.js'
import { createAgentAdminMcpService } from '../services/agentAdminMcp.js'
import { createAgentLeaseService } from '../services/agentLease.js'
import { createAgentRestartCoordinator } from '../services/AgentRestartCoordinator.js'
import { createAgentRestartImpactService } from '../services/agentRestartImpact.js'
import { createAgentTemplateService } from '../services/agentTemplate.js'
import { agentWorkStatus } from '../services/agentWorkStatus.js'
import * as broadcastMeta from '../services/broadcastMeta.js'
import { createFeishuIdentityService } from '../services/feishuIdentity.js'
import { createFeishuMcpProxyService } from '../services/feishuMcpProxy.js'
import { createFeishuTenantTokenService } from '../services/feishuTenantToken.js'
import { createGroupService } from '../services/group.js'
import { createGroupResponseRouter } from '../services/groupResponseRouter.js'
import { createLlmService } from '../services/llm.js'
import { createMcpService } from '../services/mcpService.js'
import * as messageAttachmentFile from '../services/messageAttachmentFile.js'
import { createMessageAttachmentService } from '../services/messageAttachment.js'
import { createMessageRetentionService } from '../services/messageRetention.js'
import { createMessageService } from '../services/message.js'
import { createOnboardingService } from '../services/onboarding/index.js'
import { createOidcCookieService } from '../services/oidcCookie.js'
import { createOidcIdentityService } from '../services/oidcIdentity.js'
import { createPresetEnvVarsService } from '../services/presetEnvVars.js'
import { createSkillDependencyAnalyzer } from '../services/skillDependencyAnalyzer.js'
import { createSkillService } from '../services/skillService.js'
import { createSystemNotificationService } from '../services/systemNotification.js'
import { createTeamchatMessageContextService } from '../services/teamchatMessageContext.js'
import { createTemporaryAgentFeishuService } from '../services/temporaryAgentFeishu.js'
import { createTemporaryAgentGroupRegistryService } from '../services/temporaryAgentGroupRegistry.js'
import { createTemporaryAgentGroupService } from '../services/temporaryAgentGroup.js'
import * as temporaryTaskNotice from '../services/temporaryTaskNotice.js'
import { createUploadService } from '../services/upload.js'
import { createWfeConfigService } from '../services/wfeConfigService.js'
import * as wfeMessageContext from '../services/wfeMessageContext.js'
import { createWfeWorkflowInfoService } from '../services/wfeWorkflowInfo.js'
import { createDesktopService } from '../services/desktop.js'
import { createWsService } from '../services/wsService.js'
import type { AppCradle } from './types.js'

export type { AppCradle } from './types.js'

/** 创建并返回应用容器。全局缓存由应用组合根显式设置。 */
export function initializeAppContainer(): AwilixContainer<AppCradle> {
  const appContainer = createContainer<AppCradle>({
    injectionMode: InjectionMode.PROXY,
    strict: true,
  })

  appContainer.register({
    database: asValue(database),
    getVisibleUserIds: asValue(getVisibleUserIds),
    desktopService: asFunction(createDesktopService).singleton(),
    channelRouter: asValue(channelRouter),
    agentAdminMcp: asFunction(createAgentAdminMcpService).singleton(),
    agentLease: asFunction(createAgentLeaseService).singleton(),
    agentRestartCoordinator: asFunction(createAgentRestartCoordinator).singleton(),
    agentRestartImpact: asFunction(createAgentRestartImpactService).singleton(),
    agentTemplate: asFunction(createAgentTemplateService).singleton(),
    agentWorkStatus: asValue(agentWorkStatus),
    broadcastMeta: asValue(broadcastMeta),
    feishuIdentity: asFunction(createFeishuIdentityService).singleton(),
    feishuMcpProxy: asFunction(createFeishuMcpProxyService).singleton(),
    feishuTenantToken: asFunction(createFeishuTenantTokenService).singleton(),
    group: asFunction(createGroupService).singleton(),
    groupResponseRouter: asFunction(createGroupResponseRouter).singleton(),
    llmService: asFunction(createLlmService).singleton(),
    mcpService: asFunction(createMcpService).singleton(),
    messageAttachmentFile: asValue(messageAttachmentFile),
    messageAttachment: asFunction(createMessageAttachmentService).singleton(),
    messageRetention: asFunction(createMessageRetentionService).singleton(),
    messageService: asFunction(createMessageService).singleton(),
    onboarding: asFunction(createOnboardingService).singleton(),
    oidcCookie: asFunction(() => createOidcCookieService(getOidcCookieKeyMaterial())).singleton(),
    oidcIdentity: asFunction(createOidcIdentityService).singleton(),
    presetEnvVars: asFunction(createPresetEnvVarsService).singleton(),
    skillDependencyAnalyzer: asFunction(createSkillDependencyAnalyzer).singleton(),
    skillService: asFunction(createSkillService).singleton(),
    systemNotification: asFunction(createSystemNotificationService).singleton(),
    teamchatMessageContext: asFunction(createTeamchatMessageContextService).singleton(),
    temporaryAgentFeishu: asFunction(createTemporaryAgentFeishuService).singleton(),
    temporaryAgentGroupRegistry: asFunction(createTemporaryAgentGroupRegistryService).singleton(),
    temporaryAgentGroup: asFunction(createTemporaryAgentGroupService).singleton(),
    temporaryTaskNotice: asValue(temporaryTaskNotice),
    upload: asFunction(createUploadService).singleton(),
    wfeConfigService: asFunction(createWfeConfigService).singleton(),
    wfeMessageContext: asValue(wfeMessageContext),
    wfeWorkflowInfo: asFunction(createWfeWorkflowInfoService).singleton(),
    wsService: asFunction(createWsService).singleton(),
  })

  return appContainer
}
