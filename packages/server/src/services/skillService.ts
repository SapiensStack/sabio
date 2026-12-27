/**
 * Skill 注册服务
 *
 * 将原本散落在 skills.ts 路由里的核心业务逻辑抽出，
 * 供管理后台页面上传（admin JWT）和 wfe 启动上报（agent token）共同调用。
 */
import AdmZip from 'adm-zip'
import * as tar from 'tar'
import YAML from 'yaml'
import { dirname, join, relative, resolve, sep } from 'path'
import { existsSync, readdirSync, rmSync, readFileSync, mkdirSync, unlinkSync, writeFileSync } from 'fs'
import { nanoid } from 'nanoid'
import { eq } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { agentSkills } from '../db/schema.js'
import type { SkillDependencyAnalyzerService } from './skillDependencyAnalyzer.js'
import type { UploadService } from './upload.js'

/** Skill 服务依赖。 */
export interface SkillServiceDependencies {
  database: Db
  upload: Pick<UploadService, 'getSkillsDir'>
  skillDependencyAnalyzer: Pick<SkillDependencyAnalyzerService, 'analyzeSkillDependencies'>
}

export interface RegisterSkillResult {
  id: string
  name: string
  description: string
  enabled: boolean
}

export interface RegisterSkillOptions {
  /**
   * 同名 skill 是否允许覆盖：
   * - false（默认）：同名则抛 409 错误，适用于手动上传
   * - true：同名则覆盖（删旧建新），适用于 wfe 启动自动上报
   */
  allowOverwrite?: boolean
  /**
   * 技能来源标记。
   */
  source?: 'upload' | 'builtin'
  /**
   * 来源版本信息。内建技能同步时用于判断同版本是否需要重复安装。
   */
  sourceVersion?: string | null
  sourceChecksum?: string | null
  sourceDetailUrl?: string | null
}

/** 技能依赖更新结果。 */
export interface UpdateSkillDependenciesResult {
  dependencies: string[]
}

export function createSkillService(dependencies: SkillServiceDependencies) {
  const db = dependencies.database
  // 记录进程内每个技能的依赖配置版本，用于防止较早发起的 Agent 分析结果覆盖后续上传或人工修改。
  const dependencyRevisions = new Map<string, number>()

  // ── 内部工具函数（与 skills.ts 保持一致）─────────────────────────────

  /** 解析 skill.md 的 YAML front matter */
  function parseSkillMd(content: string): { name: string; description: string } | null {
    const match = content.match(/^---\s*\n([\s\S]*?)\n---\s*\n/)
    if (!match) return null
    try {
      const front = YAML.parse(match[1])
      const name = front?.name?.trim()
      if (!name) return null
      return { name, description: (front?.description ?? '').trim() }
    } catch {
      return null
    }
  }

  /** 在目录中递归查找 skill.md（大小写不敏感） */
  function findSkillMd(dir: string): string | null {
    const entries = readdirSync(dir, { withFileTypes: true })
    for (const e of entries) {
      const p = join(dir, e.name)
      if (e.isFile() && e.name.toLowerCase() === 'skill.md') return p
      if (e.isDirectory()) {
        const found = findSkillMd(p)
        if (found) return found
      }
    }
    return null
  }

  /** 返回替换后的技能依赖图中首个闭环路径，路径首尾为同一技能。 */
  function findDependencyCycle(
    rows: Array<{ id: string; dependencies: string[] | null }>,
    targetId: string,
    targetDependencies: string[],
  ): string[] | null {
    const graph = new Map(rows.map(row => [
      row.id,
      row.id === targetId ? targetDependencies : (row.dependencies ?? []),
    ]))
    const visitingIndexes = new Map<string, number>()
    const visited = new Set<string>()
    const path: string[] = []

    function visit(id: string): string[] | null {
      const cycleStartIndex = visitingIndexes.get(id)
      if (cycleStartIndex !== undefined) return [...path.slice(cycleStartIndex), id]
      if (visited.has(id)) return null
      visitingIndexes.set(id, path.length)
      path.push(id)
      for (const dependencyId of graph.get(id) ?? []) {
        const cycle = visit(dependencyId)
        if (cycle) return cycle
      }
      path.pop()
      visitingIndexes.delete(id)
      visited.add(id)
      return null
    }

    for (const row of rows) {
      const cycle = visit(row.id)
      if (cycle) return cycle
    }
    return null
  }

  /**
   * 展开一组技能的全部启用依赖，返回包含起始技能在内的依赖闭包。
   *
   * 遍历时使用 visited 去重并防御存量脏数据中的循环；禁用或不存在的技能不会下发，
   * 其依赖也不会继续展开，避免运行时获得一条缺少中间依赖的不完整链路。
   */
  async function resolveEnabledSkillIdsWithDependencies(skillIds: string[]): Promise<string[]> {
    const rootIds = [...new Set(skillIds.map(id => id.trim()).filter(Boolean))]
    if (rootIds.length === 0) return []

    const rows = await db.select({
      id: agentSkills.id,
      enabled: agentSkills.enabled,
      dependencies: agentSkills.dependencies,
    }).from(agentSkills)
    const enabledSkills = new Map(
      rows
        .filter(row => row.enabled === 1)
        .map(row => [row.id, row.dependencies ?? []]),
    )
    const resolvedIds: string[] = []
    const visited = new Set<string>()

    function visit(skillId: string): void {
      if (visited.has(skillId)) return
      visited.add(skillId)
      const dependencyIds = enabledSkills.get(skillId)
      if (!dependencyIds) return

      resolvedIds.push(skillId)
      for (const dependencyId of dependencyIds) visit(dependencyId)
    }

    for (const rootId of rootIds) visit(rootId)
    return resolvedIds
  }

  /**
   * 更新技能的直接依赖。
   *
   * 统一负责 ID 归一化、目标与依赖存在性、自依赖、循环依赖校验及持久化。
   */
  async function updateSkillDependencies(
    skillId: string,
    dependencies: string[],
  ): Promise<UpdateSkillDependenciesResult> {
    // 无论更新最终是否通过校验，都先使正在执行的旧分析结果失效，避免错误回写覆盖本次操作意图。
    dependencyRevisions.set(skillId, (dependencyRevisions.get(skillId) ?? 0) + 1)
    const dependencyIds = [...new Set(dependencies.map(id => id.trim()))]
    if (dependencyIds.includes(skillId)) {
      throw Object.assign(new Error('A skill cannot depend on itself'), { code: 400 })
    }

    const rows = await db.select({
      id: agentSkills.id,
      name: agentSkills.name,
      dependencies: agentSkills.dependencies,
    })
      .from(agentSkills)
    if (!rows.some(row => row.id === skillId)) {
      throw Object.assign(new Error('Skill not found'), { code: 404 })
    }
    const existingIds = new Set(rows.map(row => row.id))
    if (dependencyIds.some(id => !existingIds.has(id))) {
      throw Object.assign(new Error('Dependencies contain unknown skill IDs'), { code: 400 })
    }
    const dependencyCycle = findDependencyCycle(rows, skillId, dependencyIds)
    if (dependencyCycle) {
      const skillNames = new Map(rows.map(row => [row.id, row.name]))
      const cyclePath = dependencyCycle.map(id => skillNames.get(id) ?? id).join(' -> ')
      throw Object.assign(new Error(`Skill dependencies cannot contain cycles: ${cyclePath}`), { code: 400 })
    }

    await db.update(agentSkills)
      .set({ dependencies: dependencyIds, updated_at: Date.now() })
      .where(eq(agentSkills.id, skillId))
    return { dependencies: dependencyIds }
  }

  /** 执行技能依赖分析，并在当前任务仍为最新版本时回写结果。 */
  async function analyzeAndUpdateDependencies(
    skill: RegisterSkillResult,
    skillDir: string,
    throwOnStale = false,
  ): Promise<string[] | null> {
    // 每次技能内容更新生成新版本；分析任务携带该版本，完成时只允许最新任务回写。
    const revision = (dependencyRevisions.get(skill.id) ?? 0) + 1
    dependencyRevisions.set(skill.id, revision)
    const dependencyIds = await dependencies.skillDependencyAnalyzer.analyzeSkillDependencies({
      skillId: skill.id,
      name: skill.name,
      description: skill.description,
      skillDir,
    })
    if (dependencyIds === null) return null
    // 分析期间技能再次更新或管理员修改过依赖时，丢弃当前旧结果。
    if (dependencyRevisions.get(skill.id) !== revision) {
      console.info(`[skill-dependency-analyzer] stale result ignored: ${skill.name}`)
      if (throwOnStale) {
        throw Object.assign(new Error('Skill dependencies changed while analysis was running'), { code: 409 })
      }
      return null
    }
    await updateSkillDependencies(skill.id, dependencyIds)
    console.info(`[skill-dependency-analyzer] dependencies updated: ${skill.name} -> [${dependencyIds.join(', ')}]`)
    return dependencyIds
  }

  /** 异步分析技能依赖；分析失败只记录日志，不回滚已完成的技能注册。 */
  function scheduleDependencyAnalysis(skill: RegisterSkillResult, skillDir: string): void {
    // fire-and-forget：依赖分析不阻塞上传或同步主流程。
    void analyzeAndUpdateDependencies(skill, skillDir).catch(error => {
      console.error(`[skill-dependency-analyzer] failed to analyze ${skill.name}:`, error)
    })
  }

  /** 手动触发指定技能的依赖分析，并等待依赖回写完成。 */
  async function requestSkillDependencyAnalysis(skillId: string): Promise<UpdateSkillDependenciesResult> {
    const skill = (await db.select({
      id: agentSkills.id,
      name: agentSkills.name,
      description: agentSkills.description,
      enabled: agentSkills.enabled,
      storagePath: agentSkills.storage_path,
    }).from(agentSkills).where(eq(agentSkills.id, skillId)).limit(1))[0]
    if (!skill) throw Object.assign(new Error('Skill not found'), { code: 404 })

    const skillsDir = resolve(await dependencies.upload.getSkillsDir())
    const skillDir = resolve(skillsDir, skill.storagePath)
    if (skillDir !== skillsDir && !skillDir.startsWith(`${skillsDir}${sep}`)) {
      throw Object.assign(new Error('Invalid skill storage path'), { code: 500 })
    }
    if (!existsSync(skillDir)) {
      throw Object.assign(new Error('Skill content not found'), { code: 404 })
    }

    const dependencyIds = await analyzeAndUpdateDependencies({
      id: skill.id,
      name: skill.name,
      description: skill.description ?? '',
      enabled: skill.enabled === 1,
    }, skillDir, true)
    if (dependencyIds === null) {
      throw Object.assign(new Error('Skill dependency analyzer is not available'), { code: 503 })
    }
    return { dependencies: dependencyIds }
  }

  /** 获取唯一的一级子目录名 */
  function singleTopDir(dir: string): string | null {
    const entries = readdirSync(dir, { withFileTypes: true })
    const dirs = entries.filter(e => e.isDirectory())
    if (dirs.length === 1 && entries.length === 1) return dirs[0].name
    return null
  }

  function copyDirContents(srcDir: string, destDir: string): void {
    mkdirSync(destDir, { recursive: true })
    for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
      const src = join(srcDir, entry.name)
      const dest = join(destDir, entry.name)
      if (entry.isDirectory()) {
        copyDirContents(src, dest)
      } else if (entry.isFile()) {
        mkdirSync(dirname(dest), { recursive: true })
        writeFileSync(dest, readFileSync(src))
      } else {
        throw Object.assign(new Error(`Invalid skill package: unsupported file type: ${entry.name}`), { code: 400 })
      }
    }
  }

  function replaceDirContents(srcDir: string, destDir: string): void {
    if (existsSync(destDir)) rmSync(destDir, { recursive: true, force: true })
    copyDirContents(srcDir, destDir)
    rmSync(srcDir, { recursive: true, force: true })
  }

  /** 解压压缩包到目标目录 */
  async function extractArchive(
    archivePath: string,
    destDir: string,
    fileExt: string,
  ): Promise<void> {
    if (fileExt === '.zip') {
      const zip = new AdmZip(archivePath)
      const destRoot = resolve(destDir)
      mkdirSync(destRoot, { recursive: true })

      for (const entry of zip.getEntries()) {
        const targetPath = resolve(destRoot, entry.entryName)
        const rel = relative(destRoot, targetPath)
        if (rel.startsWith('..') || rel === '' || resolve(rel) === rel) {
          throw Object.assign(new Error('Invalid skill package: unsafe archive path'), { code: 400 })
        }

        if (entry.isDirectory) {
          mkdirSync(targetPath, { recursive: true })
          continue
        }

        mkdirSync(dirname(targetPath), { recursive: true })
        writeFileSync(targetPath, entry.getData())
      }
    } else if (fileExt === '.tar' || fileExt === '.tar.gz' || fileExt === '.tgz') {
      await tar.x({ file: archivePath, cwd: destDir, noChmod: true })
    } else {
      throw new Error(`Unsupported archive format: ${fileExt}`)
    }
  }

  /** 统一清理临时文件/目录 */
  function cleanupTmp(tmpZip: string, tmpExtract: string): void {
    if (tmpZip && existsSync(tmpZip)) {
      unlinkSync(tmpZip)
    }
    if (tmpExtract && existsSync(tmpExtract)) {
      rmSync(tmpExtract, { recursive: true, force: true })
    }
  }

  // ── 核心注册逻辑 ──────────────────────────────────────────────────────

  /**
   * 从已解压的目录注册一个 skill。
   *
   * 调用方负责在调用前完成解压，调用后清理临时目录。
   * 此函数只负责：
   *   1. 定位 skill.md 并解析 frontmatter
   *   2. 规范化目录结构（去掉多余的顶层目录）
   *   3. 写入目标存储目录
   *   4. upsert agent_skills 数据库记录
   */
  async function registerSkillFromDir(
    skillRoot: string,
    opts: RegisterSkillOptions = {},
  ): Promise<RegisterSkillResult> {
    const { allowOverwrite = false, source = 'upload' } = opts

    // 定位 skill.md
    const rootEntries = readdirSync(skillRoot, { withFileTypes: true })
    const rootMd = rootEntries.find(e => e.isFile() && e.name.toLowerCase() === 'skill.md')
    const skillMdPath = rootMd ? join(skillRoot, rootMd.name) : findSkillMd(skillRoot)
    if (!skillMdPath) throw Object.assign(new Error('Invalid skill package: skill.md not found'), { code: 400 })

    const mdContent = readFileSync(skillMdPath, 'utf-8')
    const parsed = parseSkillMd(mdContent)
    if (!parsed) throw Object.assign(new Error('Invalid skill package: no valid name field found in skill.md'), { code: 400 })

    const { name, description } = parsed

    const skillsDir = await dependencies.upload.getSkillsDir()
    const destDir = join(skillsDir, name)

    // 同名校验
    const existing = await db.select({ id: agentSkills.id, enabled: agentSkills.enabled })
      .from(agentSkills).where(eq(agentSkills.name, name)).limit(1)

    if (existing.length > 0) {
      if (!allowOverwrite) {
        throw Object.assign(new Error(`Skill "${name}" already exists; delete it before uploading again`), { code: 409 })
      }
      // 覆盖：复用原有 id，只更新文件和元数据，避免 agent 模版里的 skill_id 引用失效
      const existingId = existing[0].id
      replaceDirContents(skillRoot, destDir)
      await db.update(agentSkills)
        .set({
          description: description || null,
          source,
          source_version: opts.sourceVersion ?? null,
          source_checksum: opts.sourceChecksum ?? null,
          source_detail_url: opts.sourceDetailUrl ?? null,
          storage_path: name,
          updated_at: Date.now(),
        })
        .where(eq(agentSkills.id, existingId))
      const result = { id: existingId, name, description, enabled: existing[0].enabled === 1 }
      // 覆盖上传完成后，基于已落盘的完整技能目录重新分析依赖。
      scheduleDependencyAnalysis(result, destDir)
      return result
    }

    // 写入目标目录。goofys/对象存储挂载不可靠支持非空目录 rename，因此递归复制后删除临时目录。
    replaceDirContents(skillRoot, destDir)

    // 写入数据库
    const id = nanoid()
    await db.insert(agentSkills).values({
      id,
      name,
      description: description || null,
      source,
      source_version: opts.sourceVersion ?? null,
      source_checksum: opts.sourceChecksum ?? null,
      source_detail_url: opts.sourceDetailUrl ?? null,
      enabled: 1,
      storage_path: name,
      created_at: Date.now(),
      updated_at: Date.now(),
    })

    const result = { id, name, description, enabled: true }
    // 新技能完成落盘和数据库注册后再启动分析，确保 Agent 能读取完整目录。
    scheduleDependencyAnalysis(result, destDir)
    return result
  }

  /**
   * 从压缩包（Buffer）注册一个 skill。
   *
   * 内部会创建临时目录解压，调用 registerSkillFromDir，然后清理。
   * 支持格式：.zip / .tar / .tar.gz / .tgz
   */
  async function registerSkillFromArchive(
    archiveBuffer: Buffer,
    fileExt: string,
    opts: RegisterSkillOptions = {},
  ): Promise<RegisterSkillResult> {
    const skillsDir = await dependencies.upload.getSkillsDir()
    const tmpId = nanoid()
    let tmpZip = join(skillsDir, `.tmp-${tmpId}${fileExt}`)
    const tmpExtract = join(skillsDir, `.tmp-extract-${tmpId}`)

    try {
      // 写临时压缩文件
      mkdirSync(skillsDir, { recursive: true })
      writeFileSync(tmpZip, archiveBuffer)

      // 解压到临时目录
      mkdirSync(tmpExtract, { recursive: true })
      await extractArchive(tmpZip, tmpExtract, fileExt)

      // 规范化：去掉多余的顶层目录
      let skillRoot = tmpExtract
      const topDir = singleTopDir(tmpExtract)
      if (topDir) {
        const inner = join(tmpExtract, topDir)
        const innerEntries = readdirSync(inner, { withFileTypes: true })
        if (innerEntries.some(e => e.isFile() && e.name.toLowerCase() === 'skill.md') || findSkillMd(inner)) {
          skillRoot = inner
        }
      }
      cleanupTmp(tmpZip, '')
      tmpZip = ''
      const result = await registerSkillFromDir(skillRoot, opts)
      cleanupTmp('', tmpExtract)
      return result
    } catch (err) {
      cleanupTmp(tmpZip, tmpExtract)
      throw err
    }
  }

  return {
    parseSkillMd,
    findSkillMd,
    extractArchive,
    cleanupTmp,
    resolveEnabledSkillIdsWithDependencies,
    updateSkillDependencies,
    requestSkillDependencyAnalysis,
    registerSkillFromDir,
    registerSkillFromArchive,
  }
}

/** Skill 服务类型。 */
export type SkillService = ReturnType<typeof createSkillService>
