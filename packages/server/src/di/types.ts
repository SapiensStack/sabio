/**
 * 应用依赖容器类型定义。
 *
 * 独立于容器创建和全局缓存模块，避免二者形成模块依赖环。
 */
import type { Db } from '../db/index.js'
import type { channelRouter } from '../channel/index.js'
import type { ExternalPluginServices, PluginCoreServices } from '../plugin/core/types.js'
import type { AgentAdminMcpService } from '../services/agentAdminMcp.js'
import type { AgentLeaseService } from '../services/agentLease.js'
import type { AgentRestartCoordinatorService } from '../services/AgentRestartCoordinator.js'
import type { AgentRestartImpactService } from '../services/agentRestartImpact.js'
import type { AgentTemplateService } from '../services/agentTemplate.js'
import type { AgentWorkStatusService } from '../services/agentWorkStatus.js'
import type * as broadcastMeta from '../services/broadcastMeta.js'
import type { FeishuIdentityService } from '../services/feishuIdentity.js'
import type { FeishuMcpProxyService } from '../services/feishuMcpProxy.js'
import type { FeishuTenantTokenService } from '../services/feishuTenantToken.js'
import type { GroupService } from '../services/group.js'
import type { GroupResponseRouterService } from '../services/groupResponseRouter.js'
import type { LlmService } from '../services/llm.js'
import type { McpService } from '../services/mcpService.js'
import type * as messageAttachmentFile from '../services/messageAttachmentFile.js'
import type { MessageAttachmentService } from '../services/messageAttachment.js'
import type { MessageRetentionService } from '../services/messageRetention.js'
import type { MessageService } from '../services/message.js'
import type { OnboardingService } from '../services/onboarding/index.js'
import type { OidcCookieService } from '../services/oidcCookie.js'
import type { OidcIdentityService } from '../services/oidcIdentity.js'
import type { PresetEnvVarsService } from '../services/presetEnvVars.js'
import type { SkillDependencyAnalyzerService } from '../services/skillDependencyAnalyzer.js'
import type { SkillService } from '../services/skillService.js'
import type { SystemNotificationService } from '../services/systemNotification.js'
import type { TeamchatMessageContextService } from '../services/teamchatMessageContext.js'
import type { TemporaryAgentFeishuService } from '../services/temporaryAgentFeishu.js'
import type { TemporaryAgentGroupRegistryService } from '../services/temporaryAgentGroupRegistry.js'
import type { TemporaryAgentGroupService } from '../services/temporaryAgentGroup.js'
import type * as temporaryTaskNotice from '../services/temporaryTaskNotice.js'
import type { UploadService } from '../services/upload.js'
import type { WfeConfigService } from '../services/wfeConfigService.js'
import type * as wfeMessageContext from '../services/wfeMessageContext.js'
import type { WfeWorkflowInfoService } from '../services/wfeWorkflowInfo.js'
import type { WsService } from '../services/wsService.js'

/** 应用容器中所有已注册依赖的类型定义。 */
export interface AppCradle extends PluginCoreServices, ExternalPluginServices {
  database: Db
  getVisibleUserIds: typeof import('../utils/orgVisibility.js').getVisibleUserIds
  desktopService: import('../services/desktop.js').DesktopService
  channelRouter: typeof channelRouter
  agentAdminMcp: AgentAdminMcpService
  agentLease: AgentLeaseService
  agentRestartCoordinator: AgentRestartCoordinatorService
  agentRestartImpact: AgentRestartImpactService
  agentTemplate: AgentTemplateService
  agentWorkStatus: AgentWorkStatusService
  broadcastMeta: typeof broadcastMeta
  feishuIdentity: FeishuIdentityService
  feishuMcpProxy: FeishuMcpProxyService
  feishuTenantToken: FeishuTenantTokenService
  group: GroupService
  groupResponseRouter: GroupResponseRouterService
  llmService: LlmService
  mcpService: McpService
  messageAttachmentFile: typeof messageAttachmentFile
  messageAttachment: MessageAttachmentService
  messageRetention: MessageRetentionService
  messageService: MessageService
  onboarding: OnboardingService
  oidcCookie: OidcCookieService
  oidcIdentity: OidcIdentityService
  presetEnvVars: PresetEnvVarsService
  skillDependencyAnalyzer: SkillDependencyAnalyzerService
  skillService: SkillService
  systemNotification: SystemNotificationService
  teamchatMessageContext: TeamchatMessageContextService
  temporaryAgentFeishu: TemporaryAgentFeishuService
  temporaryAgentGroupRegistry: TemporaryAgentGroupRegistryService
  temporaryAgentGroup: TemporaryAgentGroupService
  temporaryTaskNotice: typeof temporaryTaskNotice
  upload: UploadService
  wfeConfigService: WfeConfigService
  wfeMessageContext: typeof wfeMessageContext
  wfeWorkflowInfo: WfeWorkflowInfoService
  wsService: WsService
}
