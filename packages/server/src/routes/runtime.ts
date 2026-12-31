/**
 * 运行时配置接口
 *
 * GET /agent/runtime-config                  — Agno 运行时配置（agent token 认证）
 *
 * agent/runtime-config:
 *   Agent 运行时启动时调用，返回 role / instructions / additional_context / tools。
 *   入参（query）：runtime / runtime_version / image_name / image_tag
 *   tools 过滤规则：
 *     - agno 来源：按 image_name + image_tag + agno_version（即 runtime_version）过滤 agno_agent_tool_reports
 *     - mcp 来源：默认全部可用，返回 MCP Server 连接配置（供 agno MCPTools 加载）
 *     - 其他来源：TODO
 */
import type { FastifyInstance } from 'fastify'
import { isAgentRuntime } from '../config/agent.js'
import { eq, inArray, and, or, isNull } from 'drizzle-orm'
import * as semver from 'semver'
import db from '../db/index.js'
import {
  users,
  userConfigs,
  systemConfigs,
  departments,
  departmentMembers,
  agentTemplates,
  agentToolkits,
  agentToolkitFunctions,
  agnoAgentToolReports,
  mcpToolReports,
  mcpServers,
  agentSkills,
} from '../db/schema.js'
import { getVisibleDeptIds, getVisibleUserIds } from '../utils/orgVisibility.js'
import { join as pathJoin } from 'path'
import { SYSTEM_KEYS } from './configs.js'
import { DEFAULT_AGENT_LANG, ZH_AGENT_LANG } from '../config/lang.js'
import { mergeToolkitConfigs, pickToolkitConfigValues } from '../utils/toolkitConfigs.js'
import type { ConstructorParam } from '../types.js'
import type { AppCradle } from '../di/container.js'

// ── 工具函数 ─────────────────────────────────────────────

/**
 * 三级合并工作守则：系统默认 + 部门级（按树形从父到子排序） + 成员级。
 * 每个部门的守则前会标注部门名称，同一部门只计一次。
 */
function mergeRules(
  systemRules: string,
  deptById: Map<string, { id: string; name: string; parent_id?: string | null; rules?: string | null }>,
  myMemberships: Array<{ dept_id: string }>,
  myLeaderDepts: Array<{ id: string; name: string; parent_id?: string | null; rules?: string | null }>,
  memberRules: string,
  memberName: string,
): string {
  // 收集该 agent 所属的、有守则的部门（去重）
  const deptIds = new Set<string>()
  for (const m of myMemberships) {
    const dept = deptById.get(m.dept_id)
    if (dept?.rules?.trim()) deptIds.add(dept.id)
  }
  for (const d of myLeaderDepts) {
    if (d.rules?.trim()) deptIds.add(d.id)
  }

  // 按树形层级排序：计算每个部门的深度，从父到子
  function getDepth(id: string): number {
    let depth = 0
    let cur = deptById.get(id)
    while (cur?.parent_id) {
      depth++
      cur = deptById.get(cur.parent_id)
    }
    return depth
  }
  const sortedDepts = [...deptIds]
    .map(id => ({ dept: deptById.get(id)!, depth: getDepth(id) }))
    .filter(d => d.dept)
    .sort((a, b) => a.depth - b.depth)

  // 拼接
  const parts: string[] = []
  if (systemRules.trim()) {
    parts.push(systemRules.trim())
  }
  for (const { dept } of sortedDepts) {
    parts.push(`【${dept.name}】部门守则：\n${dept.rules!.trim()}`)
  }
  if (memberRules.trim()) {
    parts.push(`【${memberName}】个人守则：\n${memberRules.trim()}`)
  }
  return parts.join('\n')
}

/**
 * 比较两个版本字符串，返回值 > 0 表示 a 新，< 0 表示 b 新，0 表示相等。
 * 使用 semver.coerce 容错解析（如 "1.0" → "1.0.0"），无法解析时降级为字符串比较。
 */
function compareVersions(a: string, b: string): number {
  const av = semver.coerce(a)
  const bv = semver.coerce(b)
  if (av && bv) return semver.compare(av, bv)
  return a.localeCompare(b)
}

// ── 路由 ─────────────────────────────────────────────────

export default async function runtimeRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'upload' | 'presetEnvVars' | 'skillService' | 'credentials'> },
): Promise<void> {
  const { getSkillsDir } = options.dependencies.upload
  const { resolveAgentPresets } = options.dependencies.presetEnvVars
  const { resolveEnabledSkillIdsWithDependencies } = options.dependencies.skillService

  // ── GET /agent/runtime-config ──────────────────────────────────────────────
  // Agent 运行时启动时调用，返回运行时所需的所有配置。
  fastify.get<{
    Querystring: {
      runtime?:         string  // 运行时名称，如 agno
      runtime_version?: string  // agno 版本号，如 1.4.4
      image_name?:      string  // 镜像名（不含 registry、不含 tag）
      image_tag?:       string  // 镜像 tag
    }
  }>(
    '/agent/runtime-config',
    { onRequest: [fastify.authenticate] },
    async (req, reply) => {
      const userId = (req.user as { sub: string }).sub

      // 仅支持 agent 类型
      const user = (await db
        .select({ id: users.id, name: users.name, kind: users.kind, runtime: users.runtime, template_id: users.template_id, lang: users.lang })
        .from(users)
        .where(and(eq(users.id, userId), isNull(users.deleted_at))))[0]

      if (!user) return reply.code(404).send({ error: 'User not found' })
      if (user.kind !== 'agent') return reply.code(400).send({ error: 'Only agent users are supported' })

      const { runtime, runtime_version, image_name, image_tag } = req.query
      const requestedRuntime = runtime?.trim()
      if (requestedRuntime && user.runtime && requestedRuntime !== user.runtime) {
        return reply.code(409).send({
          error: 'RUNTIME_MISMATCH',
          message: `Agent '${user.name}' is configured with runtime '${user.runtime}', got '${requestedRuntime}'`,
        })
      }
      const effectiveRuntime = requestedRuntime || user.runtime || ''
      if (effectiveRuntime && !isAgentRuntime(effectiveRuntime)) {
        return reply.code(400).send({ error: 'Unsupported runtime' })
      }

      // ── 1. 计算可见范围 ────────────────────────────────────────────────────
      const visibleIds = await getVisibleUserIds(userId)

      // ── 2. 用户个人配置 ──────────────────────────────────────────────────────
      const userConfigRows = await db
        .select({ key: userConfigs.key, value: userConfigs.value })
        .from(userConfigs)
        .where(eq(userConfigs.user_id, userId))
      const userCfgMap = new Map(userConfigRows.map(r => [r.key, r.value]))

      // ── 3. 系统默认配置 + 模版配置 ────────────────────────────────────────────
      const sysCfgRows = await db
        .select({ key: systemConfigs.key, value: systemConfigs.value })
        .from(systemConfigs)
      const sysCfgMap = new Map(sysCfgRows.map(r => [r.key, r.value]))

      // 拉取关联的 agent 模版（如果有）
      let template: { persona: string | null; toolkits: { function_id: string }[] | null; toolkit_configs: Record<string, Record<string, any>> | null; skills: string[] | null } | null = null
      if (user.template_id) {
        const tplRows = await db
          .select({ persona: agentTemplates.persona, toolkits: agentTemplates.toolkits, toolkit_configs: agentTemplates.toolkit_configs, skills: agentTemplates.skills })
          .from(agentTemplates)
          .where(eq(agentTemplates.id, user.template_id))
        if (tplRows[0]) {
          template = { persona: tplRows[0].persona, toolkits: tplRows[0].toolkits ?? [], toolkit_configs: tplRows[0].toolkit_configs ?? null, skills: tplRows[0].skills ?? [] }
        }
      }

      // ── 4. role：人设 + 身份信息 ────────────────────────────────────────────────
      // 人设优先级：用户个人配置 > 模版配置 > 系统默认
      const persona       = userCfgMap.get('persona')
        || template?.persona
        || sysCfgMap.get(SYSTEM_KEYS.persona)
        || ''
      const initialMemory = await options.dependencies.credentials.buildInitialMemory(
        { id: user.id, name: user.name, avatar: null }, userCfgMap.get('initial_memory') || '', userCfgMap,
      )
      reply.header('Cache-Control', 'no-store')

      const allDepts = await db.select().from(departments)
      const deptById = new Map(allDepts.map(d => [d.id, d]))

      const myMemberships = await db
        .select({ dept_id: departmentMembers.dept_id, role_desc: departmentMembers.role_desc })
        .from(departmentMembers)
        .where(eq(departmentMembers.user_id, userId))

      const myLeaderDepts = allDepts.filter(d => d.leader_id === userId)
      const myLeaderDeptIds = new Set(myLeaderDepts.map(d => d.id))

      const deptRoles: Array<{
        deptName: string
        isLeader: boolean
        roleDesc: string | null
        leaderRoleDesc: string | null
      }> = []
      for (const d of myLeaderDepts) {
        deptRoles.push({ deptName: d.name, isLeader: true, roleDesc: null, leaderRoleDesc: d.leader_role_desc ?? null })
      }
      for (const m of myMemberships) {
        if (myLeaderDeptIds.has(m.dept_id)) continue
        const dept = deptById.get(m.dept_id)
        if (!dept) continue
        deptRoles.push({ deptName: dept.name, isLeader: false, roleDesc: m.role_desc ?? null, leaderRoleDesc: null })
      }

      // identitySection 只保留 Name / ID / Kind，不拼接部门信息
      const identitySection = [
        `## 身份信息`,
        ``,
        `- **Name:** ${user.name}`,
        `- **ID:** ${userId}`,
        `- **Kind:** agent`,
      ].join('\n')

      const role = [persona.trim(), identitySection.trim()].filter(Boolean).join('\n\n')

      // ── 5. instructions：三级合并工作守则 → 按行拆成数组 ──────────────
      const rules = mergeRules(
        sysCfgMap.get(SYSTEM_KEYS.rules) || '',
        deptById,
        myMemberships,
        myLeaderDepts,
        userCfgMap.get('rules_override') || '',
        user.name,
      )
      const instructions = rules
        .split('\n')
        .map((l: string) => l.replace(/^[-*#\s]+/, '').trim())
        .filter((l: string) => l.length > 0)

      // 语言偏好指令：注入到 instructions 末尾，各 agent 客户端无需自行处理
      const lang = user.lang ?? DEFAULT_AGENT_LANG
      if (lang === ZH_AGENT_LANG) {
        instructions.push('请优先使用中文回复，除非用户明确指定其他语言。')
      } else {
        instructions.push('Please respond in English as the first priority, unless the user explicitly specifies another language.')
      }

      // ── 6. additional_context：初始记忆 + 上级信息 + 部门架构 ──────────────
      // 上级信息
      const superiorsMap = new Map<string, { name: string; id: string; deptName: string; roleDesc: string | null }>()
      for (const m of myMemberships) {
        const dept = deptById.get(m.dept_id)
        if (!dept || !dept.leader_id) continue
        if (dept.leader_id === userId) continue
        if (!visibleIds.has(dept.leader_id)) continue
        if (superiorsMap.has(dept.leader_id)) continue
        const leaderUser = (await db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(eq(users.id, dept.leader_id)))[0]
        if (leaderUser) {
          superiorsMap.set(dept.leader_id, { name: leaderUser.name, id: leaderUser.id, deptName: dept.name, roleDesc: dept.leader_role_desc ?? null })
        }
      }
      const superiors = [...superiorsMap.values()]

      // 可见部门结构
      const visibleDeptIds = getVisibleDeptIds({ allDepts, myMemberships, myLeaderDepts })

      const visibleUserIds = [...visibleIds]
      const visibleMembers = visibleUserIds.length > 0
        ? await db.select({ id: users.id, name: users.name, kind: users.kind }).from(users).where(and(inArray(users.id, visibleUserIds), isNull(users.deleted_at)))
        : []
      const userNameMap = new Map<string, string>(visibleMembers.map(u => [u.id, u.name]))
      userNameMap.set(userId, user.name)

      const visibleDeptMemberRows = visibleDeptIds.size > 0
        ? await db
            .select({ dept_id: departmentMembers.dept_id, user_id: departmentMembers.user_id, role_desc: departmentMembers.role_desc })
            .from(departmentMembers)
            .where(inArray(departmentMembers.dept_id, [...visibleDeptIds]))
        : []

      const deptMemberRoleMap = new Map<string, Array<{ userId: string; roleDesc: string | null }>>()
      for (const r of visibleDeptMemberRows) {
        if (!deptMemberRoleMap.has(r.dept_id)) deptMemberRoleMap.set(r.dept_id, [])
        deptMemberRoleMap.get(r.dept_id)!.push({ userId: r.user_id, roleDesc: r.role_desc ?? null })
      }

      const visibleDepts: Array<{
        deptName: string
        leaderId: string | null
        leaderName: string | null
        leaderRoleDesc: string | null
        members: Array<{ id: string; name: string; roleDesc: string | null }>
      }> = []
      for (const deptId of visibleDeptIds) {
        const dept = deptById.get(deptId)
        if (!dept) continue
        const leaderId       = dept.leader_id ?? null
        const leaderName     = leaderId ? (userNameMap.get(leaderId) ?? null) : null
        const leaderRoleDesc = dept.leader_role_desc ?? null
        const memberEntries  = deptMemberRoleMap.get(deptId) ?? []
        const members = memberEntries
          .filter(e => userNameMap.has(e.userId))
          .map(e => ({ id: e.userId, name: userNameMap.get(e.userId)!, roleDesc: e.roleDesc }))
        visibleDepts.push({ deptName: dept.name, leaderId, leaderName, leaderRoleDesc, members })
      }

      const contextParts: string[] = []

      // 初始记忆（最高优先级，放在最前面）
      if (initialMemory.trim()) {
        contextParts.push(`## 初始记忆\n\n${initialMemory.trim()}`)
      }

      // 部门归属
      if (deptRoles.length > 0) {
        const lines = ['## 部门归属', '']
        for (const dr of deptRoles) {
          const roleStr = dr.isLeader
            ? `负责人${dr.leaderRoleDesc ? `（${dr.leaderRoleDesc}）` : ''}`
            : `成员${dr.roleDesc ? `（${dr.roleDesc}）` : ''}`
          lines.push(`- **${dr.deptName}**：${roleStr}`)
        }
        contextParts.push(lines.join('\n'))
      }

      // 可见组织架构
      if (visibleDepts.length > 0) {
        const lines = ['## 可见组织架构', '']
        for (const dept of visibleDepts) {
          lines.push(`### ${dept.deptName}`)
          if (dept.leaderId && dept.leaderName) {
            const roleStr = dept.leaderRoleDesc ? `，职责：${dept.leaderRoleDesc}` : ''
            lines.push(`- **负责人:** ${dept.leaderName}(\`${dept.leaderId}\`)${roleStr}`)
          }
          if (dept.members.length > 0) {
            lines.push(`- **成员:**`)
            for (const m of dept.members) {
              const roleStr = m.roleDesc ? `，职责：${m.roleDesc}` : ''
              lines.push(`  - ${m.name}(\`${m.id}\`)${roleStr}`)
            }
          }
          lines.push('')
        }
        contextParts.push(lines.join('\n'))
      }

      // 上级信息
      {
        const lines = ['## 上级信息', '']
        if (superiors.length === 0) {
          lines.push('_暂无上级信息(未分配部门或上级不在可见范围内)_')
        } else {
          for (const s of superiors) {
            lines.push(`### ${s.deptName} - 负责人`)
            lines.push('')
            lines.push(`- **Name:** ${s.name}`)
            lines.push(`- **ID:** ${s.id}`)
            if (s.roleDesc) lines.push(`- **职责:** ${s.roleDesc}`)
            lines.push('')
          }
        }
        contextParts.push(lines.join('\n'))
      }

      const additional_context = contextParts.join('\n\n---\n\n')

      // ── 7. 读取用户配置的 toolkit 参数值 ───────────────────────────────────────────────
      const toolkitCfgRows = await db
        .select({ value: userConfigs.value })
        .from(userConfigs)
        .where(and(eq(userConfigs.user_id, userId), eq(userConfigs.key, 'toolkit_configs')))
      const userToolkitConfigs: Record<string, Record<string, any>> = toolkitCfgRows[0]?.value
        ? JSON.parse(toolkitCfgRows[0].value)
        : {}
      const toolkitConfigs = mergeToolkitConfigs(template?.toolkit_configs, userToolkitConfigs)

      // 预设变量由 Server 统一解析后下发，Runtime 与本地预设变量合并后解析 MCP dynamic 参数。
      const preset_env_vars = await resolveAgentPresets(userId)

      // ── 8. tools：按模版勾选的 function_id[] 展开，居数到 toolkit + function 两级 ───────
      //
      // template.toolkits = function_id数组（前端勾选的函数级）
      //
      // 处理流程：
      //   1. 查出模版里勾选的 function，要求己身和所属 toolkit 都是 enabled=1
      //   2. 按 toolkit 展开成二级树（toolkit → 勾选且启用的 function）
      //   3. agno 来源：按运行时参数过滤 agno_agent_tool_reports，无匹配记录或有缺失依赖则丢弃该 toolkit
      //   4. mcp 来源：按后台支持版本列表顺序取最近上报的 server，再过滤属于该 server 且在勾选内的 function
      //
      // 统一返回结构（agno / mcp 共用）：
      //   { source, toolkit_id, toolkit_name, functions:[{name,description}], support:{...} }
      // TODO: 其他来源（custom 等）待实现

      type ToolFunction = { name: string; description: string }

      type AgnoSupport = {
        image_name:   string
        image_tag:    string
        agno_version: string
        module:       string  // agno 模块路径，反射加载用
        class_name:   string  // Toolkit 类名
        constructor_param_values: Record<string, any>  // 用户配置的 Toolkit 构造参数值
      }

      type McpSupport = {
        server_id: string
        version:   string
        transport: string
        url:       string
        command:   string
        env_vars:  Array<{ key: string; value: string; secret: boolean }>
      }

      type ToolkitEntry = {
        source:       'agno' | 'mcp'
        toolkit_id:   string
        toolkit_name: string
        functions:    ToolFunction[]
        support:      AgnoSupport | McpSupport
      }

      const tools: ToolkitEntry[] = []

      // template.toolkits 存的是 { function_id }[]，提取成 string[]
      const selectedFnIds: string[] = (template?.toolkits ?? []).map(t => t.function_id).filter(Boolean)

      if (selectedFnIds.length > 0) {
        // ── Step 1: 查出勾选的 function，过滤自身 enabled=1 ───────────────────────
        const selectedFnRows = await db
          .select({
            id:          agentToolkitFunctions.id,
            toolkit_id:  agentToolkitFunctions.toolkit_id,
            name:        agentToolkitFunctions.name,
            description: agentToolkitFunctions.description,
          })
          .from(agentToolkitFunctions)
          .where(and(
            inArray(agentToolkitFunctions.id, selectedFnIds),
            eq(agentToolkitFunctions.enabled, 1),
          ))

        if (selectedFnRows.length === 0) {
          // 所有选中的 function 均已禁用，直接返回空 tools
        } else {
          // function 按 toolkit 分组
          const fnByTk = new Map<string, Array<{ id: string; name: string; description: string }>>()
          for (const fn of selectedFnRows) {
            if (!fnByTk.has(fn.toolkit_id)) fnByTk.set(fn.toolkit_id, [])
            fnByTk.get(fn.toolkit_id)!.push({ id: fn.id, name: fn.name, description: fn.description ?? '' })
          }

          // ── Step 2: 查出对应的 toolkit，过滤 enabled=1 ─────────────────────────
          const involvedTkIds = [...fnByTk.keys()]
          const tkRows = await db
            .select({ id: agentToolkits.id, name: agentToolkits.name, source: agentToolkits.source })
            .from(agentToolkits)
            .where(and(
              inArray(agentToolkits.id, involvedTkIds),
              eq(agentToolkits.enabled, 1),
            ))

          // 用启用的 toolkit id 集合反过来过滤 fnByTk：
          // 剪掉属于禁用 toolkit 的 function（toolkit 禁用但其下 function 仍启用的边界 case）
          const enabledTkIdSet = new Set(tkRows.map(t => t.id))
          for (const tkId of fnByTk.keys()) {
            if (!enabledTkIdSet.has(tkId)) fnByTk.delete(tkId)
          }

          const agnoTkRows = tkRows.filter(t => t.source === 'agno')
          const mcpTkRows  = tkRows.filter(t => t.source === 'mcp')
          // TODO: 其他来源 custom 等

          // ── Step 3: agno 来源 ─────────────────────────────────────────────────────
          // 从 agno_agent_tool_reports 找到匹配当前运行时参数的 toolkit 级报告，
          // 过滤掉有缺失依赖的，优先取匹配/最高 runtime 版本；同版本取最近上报。
          if (effectiveRuntime === 'agno' && agnoTkRows.length > 0) {
            const agnoTkIds = agnoTkRows.map(t => t.id)
            const reportConditions = [
              inArray(agnoAgentToolReports.toolkit_id, agnoTkIds),
              inArray(agnoAgentToolReports.function_id, ['', ...agnoTkIds.flatMap(id => (fnByTk.get(id) ?? []).map(f => f.id))]),
            ]
            if (image_name)      reportConditions.push(eq(agnoAgentToolReports.image_name,   image_name.trim()))
            if (image_tag)       reportConditions.push(eq(agnoAgentToolReports.image_tag,    image_tag.trim()))
            if (runtime_version) reportConditions.push(eq(agnoAgentToolReports.agno_version, runtime_version.trim()))

            const tkReports = await db
              .select({
                toolkit_id:   agnoAgentToolReports.toolkit_id,
                function_id:  agnoAgentToolReports.function_id,
                module:       agnoAgentToolReports.module,
                image_name:   agnoAgentToolReports.image_name,
                image_tag:    agnoAgentToolReports.image_tag,
                agno_version: agnoAgentToolReports.agno_version,
                constructor_params: agnoAgentToolReports.constructor_params,
                missing_deps: agnoAgentToolReports.missing_deps,
                reported_at:  agnoAgentToolReports.reported_at,
              })
              .from(agnoAgentToolReports)
              .where(and(...reportConditions))

            // toolkit_id → 最合适的无缺失依赖报告：
            // 已传 runtime_version 时查询条件已精确匹配；未传时取最高 agno_version。
            // 同版本下取最近上报的记录。
            const validReportByTk = new Map<string, typeof tkReports[0]>()
            const functionReports = new Map<string, typeof tkReports>()
            for (const r of tkReports) {
              if (r.function_id) {
                const rows = functionReports.get(r.toolkit_id) ?? []
                rows.push(r)
                functionReports.set(r.toolkit_id, rows)
                continue
              }
              if (r.missing_deps && r.missing_deps.length > 0) continue
              const cur = validReportByTk.get(r.toolkit_id)
              if (!cur) {
                validReportByTk.set(r.toolkit_id, r)
                continue
              }
              const versionCmp = compareVersions(r.agno_version, cur.agno_version)
              if (versionCmp > 0 || (versionCmp === 0 && r.reported_at > cur.reported_at)) {
                validReportByTk.set(r.toolkit_id, r)
              }
            }

            for (const tk of agnoTkRows) {
              const report = validReportByTk.get(tk.id)
              if (!report) continue  // 当前运行时不支持该 toolkit，跳过
              // 模板可能沿用旧版函数（如 Agno 2.9 FileTools.check_escape）。
              // 只下发所选镜像同批上报的函数，空名单在 Runtime 中代表默认权限，必须跳过整个包。
              const supported = new Set((functionReports.get(tk.id) ?? [])
                .filter(r => r.image_name === report.image_name && r.image_tag === report.image_tag
                  && r.agno_version === report.agno_version && r.reported_at === report.reported_at)
                .map(r => r.function_id))
              const fns = (fnByTk.get(tk.id) ?? []).filter(f => supported.has(f.id))
              if (!fns.length) continue
              const constructorParams = (report.constructor_params ?? []) as ConstructorParam[]
              const constructorParamValues = pickToolkitConfigValues(
                toolkitConfigs[tk.id],
                constructorParams.map(p => p.name),
              )
              tools.push({
                source:       'agno',
                toolkit_id:   tk.id,
                toolkit_name: tk.name,
                functions:    fns.map(f => ({ name: f.name, description: f.description })),
                support: {
                  image_name:   report.image_name,
                  image_tag:    report.image_tag,
                  agno_version: report.agno_version,
                  module:       report.module,
                  class_name:   tk.name,  // report_tools 上报时 agentToolkits.name = Toolkit 类名
                  constructor_param_values: constructorParamValues
                },
              })
            }
          }

          // ── Step 4: mcp 来源 ───────────────────────────────────────────────────
          // 每个 toolkit 可能对应多个版本的 server。
          // 选择顺序与后台工具市场 MCP 支持版本列表保持一致：优先取最近上报。
          // reported_at 相同时再按 server.updated_at 兜底。
          // 再过滤属于该 server 且在勾选列表内的 function。
          if (mcpTkRows.length > 0) {
            const mcpTkIds = mcpTkRows.map(t => t.id)

            // toolkit 级关联：toolkit_id → server_id 列表
            const tkServerRows = await db
              .select({
                toolkit_id:  mcpToolReports.toolkit_id,
                server_id:   mcpToolReports.server_id,
                reported_at: mcpToolReports.reported_at,
              })
              .from(mcpToolReports)
              .where(and(
                inArray(mcpToolReports.toolkit_id, mcpTkIds),
                eq(mcpToolReports.function_id, ''),  // toolkit 级关联
              ))

            const allServerIds = [...new Set(tkServerRows.map(r => r.server_id))]

            if (allServerIds.length > 0) {
              const serverRows = await db
                .select({
                  id:         mcpServers.id,
                  version:    mcpServers.version,
                  transport:  mcpServers.transport,
                  url:        mcpServers.url,
                  command:    mcpServers.command,
                  env_vars:   mcpServers.env_vars,
                  updated_at: mcpServers.updated_at,
                })
                .from(mcpServers)
                .where(and(
                  inArray(mcpServers.id, allServerIds),
                  eq(mcpServers.enabled, 1),
                ))

              const serverById = new Map(serverRows.map(s => [s.id, s]))

              // toolkit_id → 支持版本列表中的首选 server（reported_at 降序，updated_at 兜底）
              const latestServerByTk = new Map<string, typeof serverRows[0]>()
              const latestServerReportedAtByTk = new Map<string, number>()
              for (const r of tkServerRows) {
                const server = serverById.get(r.server_id)
                if (!server) continue
                const cur = latestServerByTk.get(r.toolkit_id)
                if (!cur) {
                  latestServerByTk.set(r.toolkit_id, server)
                  latestServerReportedAtByTk.set(r.toolkit_id, r.reported_at)
                  continue
                }
                const curReportedAt = latestServerReportedAtByTk.get(r.toolkit_id) ?? 0

                if (r.reported_at > curReportedAt || (r.reported_at === curReportedAt && server.updated_at > cur.updated_at)) {
                  latestServerByTk.set(r.toolkit_id, server)
                  latestServerReportedAtByTk.set(r.toolkit_id, r.reported_at)
                }
              }

              // fnByTk 已经是「模版勾选 + toolkit启用 + function 启用」过滤后的结果，直接复用
              // 每个 toolkit 对应的 function_id 集合，用于过滤 mcp_tool_reports function 级关联
              const fnIdSetByTk = new Map<string, Set<string>>(
                mcpTkIds.map(tkId => [
                  tkId,
                  new Set((fnByTk.get(tkId) ?? []).map(f => f.id)),
                ])
              )

              // 查出属于最新版本 server 的 function 级关联记录
              // 用精确的 (toolkit_id, server_id) 对过滤，避免笛卡尔积
              const tkServerPairs = [...latestServerByTk.entries()]  // [toolkit_id, server]
              const fnReportRows = tkServerPairs.length > 0
                ? await db
                    .select({
                      toolkit_id:  mcpToolReports.toolkit_id,
                      function_id: mcpToolReports.function_id,
                      server_id:   mcpToolReports.server_id,
                    })
                    .from(mcpToolReports)
                    .where(or(
                      ...tkServerPairs.map(([tkId, server]) =>
                        and(
                          eq(mcpToolReports.toolkit_id, tkId),
                          eq(mcpToolReports.server_id,  server.id),
                        )
                      )
                    )!)
                : []

              // 按 toolkit 收集：属于最新 server 且在 fnByTk 内的 function_id
              const validFnIdsByTkForMcp = new Map<string, string[]>()
              for (const r of fnReportRows) {
                if (r.function_id === '') continue  // 跳过 toolkit 级记录
                const latestServer = latestServerByTk.get(r.toolkit_id)
                if (!latestServer || latestServer.id !== r.server_id) continue
                if (!fnIdSetByTk.get(r.toolkit_id)?.has(r.function_id)) continue  // 未在已过滤列表内
                if (!validFnIdsByTkForMcp.has(r.toolkit_id)) validFnIdsByTkForMcp.set(r.toolkit_id, [])
                validFnIdsByTkForMcp.get(r.toolkit_id)!.push(r.function_id)
              }

              // function 详情直接从 fnByTk 取（已含 name + description，不需要再查 DB）
              // 构建 function_id → { name, description } 的快速索引
              const fnDetailByIdForMcp = new Map<string, { name: string; description: string }>()
              for (const fns of fnByTk.values()) {
                for (const fn of fns) fnDetailByIdForMcp.set(fn.id, { name: fn.name, description: fn.description })
              }

              for (const tk of mcpTkRows) {
                const server = latestServerByTk.get(tk.id)
                if (!server) continue  // 无关联 server，跳过
                const fnIds = validFnIdsByTkForMcp.get(tk.id) ?? []
                const functions: ToolFunction[] = fnIds
                  .map(id => fnDetailByIdForMcp.get(id) ?? null)
                  .filter((f): f is ToolFunction => f !== null)

                const savedMcpEnv = toolkitConfigs[tk.id] ?? {}
                const envVars = ((server.env_vars as Array<{ key: string; value: string; secret: boolean; dynamic?: string }>) ?? [])
                  .map(ev => {
                    const key = ev.key?.trim()
                    if (!key || ev.dynamic || savedMcpEnv[key] === undefined || savedMcpEnv[key] === null || savedMcpEnv[key] === '') return ev
                    return { ...ev, value: String(savedMcpEnv[key]) }
                  })

                tools.push({
                  source:       'mcp',
                  toolkit_id:   tk.id,
                  toolkit_name: tk.name,
                  functions,
                  support: {
                    server_id: server.id,
                    version:   server.version,
                    transport: server.transport,
                    url:       server.url ?? '',
                    command:   server.command ?? '',
                    env_vars:  envVars,
                  },
                })
              }
            }
          }
        }
      }

      // ── 9. skills：展开模版技能的全部启用依赖后查询技能详情 ────────────────────
      const selectedSkillIds: string[] = (template?.skills ?? []).filter(Boolean)
      type SkillEntry = { id: string; name: string; description: string; version: string; path: string }
      let skills: SkillEntry[] = []
      if (selectedSkillIds.length > 0) {
        // 依赖闭包由 skillService 统一计算，包含依赖的依赖，并负责去重与循环防御。
        const resolvedSkillIds = await resolveEnabledSkillIdsWithDependencies(selectedSkillIds)
        if (resolvedSkillIds.length > 0) {
          const skillRows = await db
            .select({
              id:           agentSkills.id,
              name:         agentSkills.name,
              description:  agentSkills.description,
              source_version: agentSkills.source_version,
              storage_path: agentSkills.storage_path,
            })
            .from(agentSkills)
            .where(and(
              inArray(agentSkills.id, resolvedSkillIds),
              eq(agentSkills.enabled, 1),
            ))
          const skillsDir = await getSkillsDir()
          skills = skillRows.map(r => ({
            id:          r.id,
            name:        r.name,
            description: r.description ?? '',
            version:     r.source_version ?? '',
            path:        `${skillsDir}/${r.storage_path}`,  // 绝对路径
          }))
        }
      }

      return {
        role,
        instructions,
        additional_context,
        tools,  // 统一数组，每个元素含 source / toolkit_id / toolkit_name / functions / support
        preset_env_vars,
        skills, // 技能列表，每个元素含 id / name / description / path（绝对路径）
        lang,   // 语言偏好：en / zh
      }
    }
  )
}
