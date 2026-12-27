/**
 * 技能市场接口（admin JWT 认证）
 *
 * 管理 Claude Code skill 规范的技能压缩包上传、启用/禁用、删除
 * 支持格式：.zip、.tar、.tar.gz、.tgz
 *
 * 核心业务逻辑已抽至 services/skillService.ts，本文件只负责 HTTP 层。
 */
import type { FastifyInstance } from 'fastify'
import { eq, and, like, asc } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { join, extname, resolve, sep } from 'path'
import { existsSync, mkdirSync, rmSync, readdirSync, readFileSync } from 'fs'
import db from '../db/index.js'
import { agentSkills } from '../db/schema.js'
import type { AppCradle } from '../di/container.js'

export default async function skillRoutes(
  fastify: FastifyInstance,
  options: { dependencies: Pick<AppCradle, 'upload' | 'skillService' | 'agentRestartImpact'> },
): Promise<void> {
  const { getSkillsDir, saveMultipartFile } = options.dependencies.upload
  const {
    extractArchive,
    findSkillMd,
    cleanupTmp,
    registerSkillFromDir,
    updateSkillDependencies,
    requestSkillDependencyAnalysis,
  } = options.dependencies.skillService
  const { requestAffectedAgentRestart } = options.dependencies.agentRestartImpact
  const authAdmin = { onRequest: [fastify.authenticateAdminOrUser] }

  // ── GET /admin/skills ─────────────────────────────────────
  fastify.get<{ Querystring: { q?: string; enabled?: string } }>(
    '/admin/skills', authAdmin,
    async (req) => {
      const { q, enabled } = req.query
      const conditions = []
      if (q?.trim()) conditions.push(like(agentSkills.name, `%${q.trim()}%`))
      if (enabled === '1') conditions.push(eq(agentSkills.enabled, 1))
      else if (enabled === '0') conditions.push(eq(agentSkills.enabled, 0))

      const rows = await db
        .select()
        .from(agentSkills)
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(asc(agentSkills.name))

      return rows.map(r => ({
        id: r.id,
        name: r.name,
        description: r.description ?? '',
        source: r.source ?? 'upload',
        source_version: r.source_version ?? '',
        dependencies: r.dependencies ?? [],
        enabled: r.enabled === 1,
        created_at: r.created_at,
      }))
    }
  )

  // ── GET /admin/skills/:id ─────────────────────────────────
  fastify.get<{ Params: { id: string } }>(
    '/admin/skills/:id', authAdmin,
    async (req, reply) => {
      const row = (await db.select().from(agentSkills)
        .where(eq(agentSkills.id, req.params.id)).limit(1))[0]
      if (!row) return reply.code(404).send({ error: 'Skill not found' })

      const skillsDir = resolve(await getSkillsDir())
      const skillDir = resolve(skillsDir, row.storage_path)
      if (skillDir !== skillsDir && !skillDir.startsWith(`${skillsDir}${sep}`)) {
        return reply.code(500).send({ error: 'Invalid skill storage path' })
      }
      if (!existsSync(skillDir)) {
        return reply.code(404).send({ error: 'Skill content not found' })
      }
      const skillMdPath = findSkillMd(skillDir)
      if (!skillMdPath) {
        return reply.code(404).send({ error: 'skill.md not found' })
      }

      return {
        id: row.id,
        name: row.name,
        description: row.description ?? '',
        dependencies: row.dependencies ?? [],
        content: readFileSync(skillMdPath, 'utf-8'),
      }
    },
  )

  // ── PUT /admin/skills/:id/dependencies ────────────────────
  fastify.put<{ Params: { id: string }; Body: { dependencies?: unknown } }>(
    '/admin/skills/:id/dependencies', authAdmin,
    async (req, reply) => {
      const dependencies = req.body?.dependencies
      if (!Array.isArray(dependencies) || dependencies.some(id => typeof id !== 'string' || !id.trim())) {
        return reply.code(400).send({ error: 'dependencies must be an array of skill IDs' })
      }

      try {
        const result = await updateSkillDependencies(req.params.id, dependencies as string[])
        return { ok: true, dependencies: result.dependencies }
      } catch (error: any) {
        if (error?.code === 400 || error?.code === 404) {
          return reply.code(error.code).send({ error: error.message })
        }
        throw error
      }
    },
  )

  // ── POST /admin/skills/:id/analyze-dependencies ──────────
  fastify.post<{ Params: { id: string } }>(
    '/admin/skills/:id/analyze-dependencies', authAdmin,
    async (req, reply) => {
      try {
        const result = await requestSkillDependencyAnalysis(req.params.id)
        return { ok: true, dependencies: result.dependencies }
      } catch (error: any) {
        if ([400, 404, 409, 503].includes(error?.code)) {
          return reply.code(error.code).send({ error: error.message })
        }
        throw error
      }
    },
  )

  // ── POST /admin/skills/upload ────────────────────────────
  fastify.post('/admin/skills/upload', authAdmin, async (req, reply) => {
    let tmpZip = ''
    let tmpExtract = ''

    try {
      const data = await req.file()
      if (!data) return reply.code(400).send({ error: 'No file provided', error_code: 'FILE_NOT_PROVIDED' })

      // 扩展名校验
      const lowerName = data.filename.toLowerCase()
      const ext = lowerName.endsWith('.tar.gz') ? '.tar.gz' : extname(lowerName)
      const validExts = ['.zip', '.tar', '.tar.gz', '.tgz']
      if (!validExts.includes(ext)) {
        return reply.code(400).send({ error: 'Only .zip / .tar / .tar.gz / .tgz formats are supported', error_code: 'FILE_UNSUPPORTED_FORMAT' })
      }

      const skillsDir = await getSkillsDir()
      tmpZip     = join(skillsDir, `.tmp-${nanoid()}${ext}`)
      tmpExtract = join(skillsDir, `.tmp-${nanoid()}`)

      // 保存上传文件
      const result = await saveMultipartFile(data, tmpZip)
      if (result.truncated) {
        cleanupTmp(tmpZip, tmpExtract)
        return reply.code(413).send({ error: 'File exceeds 10MB limit', error_code: 'FILE_TOO_LARGE' })
      }

      // 解压到临时目录
      mkdirSync(tmpExtract, { recursive: true })
      await extractArchive(tmpZip, tmpExtract, ext)
      cleanupTmp(tmpZip, '')
      tmpZip = ''

      // 规范化：去掉多余的顶层目录
      let skillRoot = tmpExtract
      const entries = readdirSync(tmpExtract, { withFileTypes: true })
      const dirs = entries.filter(e => e.isDirectory())
      if (dirs.length === 1 && entries.length === 1) {
        const inner = join(tmpExtract, dirs[0].name)
        const innerEntries = readdirSync(inner, { withFileTypes: true })
        if (innerEntries.some(e => e.isFile() && e.name.toLowerCase() === 'skill.md') || findSkillMd(inner)) {
          skillRoot = inner
        }
      }

      // 页面上传允许覆盖同名 skill，复用原有 id，避免模版引用失效。
      const registered = await registerSkillFromDir(skillRoot, { allowOverwrite: true })

      cleanupTmp('', tmpExtract)
      // 技能上传/更新后，触发使用该技能的 Agent 重启
      void requestAffectedAgentRestart([{ type: 'skill', skillIds: [registered.id] }])
      return registered
    } catch (err: any) {
      try {
        cleanupTmp(tmpZip, tmpExtract)
      } catch (cleanupErr: any) {
        fastify.log.error({ err, cleanupErr }, '[skill-upload] cleanup failed')
        return reply.code(500).send({ error: cleanupErr?.message ?? 'Upload cleanup failed', error_code: 'UPLOAD_CLEANUP_FAILED' })
      }

      const code = err?.code === 409 ? 409 : err?.code === 400 ? 400 : 500
      if (err?.message?.includes('没有写入权限') || err?.code === 'EACCES' || err?.code === 'EPERM') {
        fastify.log.warn(`[skill-upload] permission denied: ${err?.message}`)
        return reply.code(403).send({ error: err?.message ?? 'No write permission', error_code: 'FILE_PERMISSION_DENIED' })
      }
      if (code === 409) return reply.code(409).send({ error: err.message, error_code: 'SKILL_ALREADY_EXISTS' })
      if (code === 400) return reply.code(400).send({ error: err.message, error_code: err.message?.includes('skill.md') ? 'SKILL_MISSING_MD' : 'SKILL_INVALID_MD' })
      fastify.log.error({ err }, '[skill-upload] upload failed')
      return reply.code(500).send({ error: err?.message ?? 'Upload failed', error_code: 'UPLOAD_FAILED' })
    }
  })

  // ── PUT /admin/skills/:id/enabled ────────────────────────
  fastify.put<{ Params: { id: string }; Body: { enabled?: boolean } }>(
    '/admin/skills/:id/enabled', authAdmin,
    async (req, reply) => {
      const { id } = req.params
      const { enabled } = req.body ?? {}
      if (typeof enabled !== 'boolean') {
        return reply.code(400).send({ error: 'enabled (boolean) required' })
      }
      await db.update(agentSkills)
        .set({ enabled: enabled ? 1 : 0, updated_at: Date.now() })
        .where(eq(agentSkills.id, id))
      // 技能启用/禁用后，触发使用该技能的 Agent 重启
      void requestAffectedAgentRestart([{ type: 'skill', skillIds: [id] }])
      return { ok: true }
    }
  )

  // ── DELETE /admin/skills/:id ────────────────────────────
  fastify.delete<{ Params: { id: string } }>(
    '/admin/skills/:id', authAdmin,
    async (req, reply) => {
      const { id } = req.params
      const row = (await db.select({ name: agentSkills.name, storage_path: agentSkills.storage_path })
        .from(agentSkills).where(eq(agentSkills.id, id)).limit(1))[0]
      if (!row) return reply.code(404).send({ error: 'Skill not found' })

      // 删除存储目录
      const skillsDir = await getSkillsDir()
      const skillDir = join(skillsDir, row.storage_path)
      if (existsSync(skillDir)) {
        rmSync(skillDir, { recursive: true, force: true })
      }

      // 删除技能时同步清理其它技能中的逻辑引用，避免遗留无效依赖 ID。
      const dependentRows = await db.select({ id: agentSkills.id, dependencies: agentSkills.dependencies })
        .from(agentSkills)
      await db.transaction(async (tx) => {
        for (const dependent of dependentRows) {
          const nextDependencies = (dependent.dependencies ?? []).filter(dependencyId => dependencyId !== id)
          if (nextDependencies.length !== (dependent.dependencies ?? []).length) {
            await tx.update(agentSkills)
              .set({ dependencies: nextDependencies, updated_at: Date.now() })
              .where(eq(agentSkills.id, dependent.id))
          }
        }
        await tx.delete(agentSkills).where(eq(agentSkills.id, id))
      })
      // 技能删除后，触发使用该技能的 Agent 重启
      void requestAffectedAgentRestart([{ type: 'skill', skillIds: [id] }])
      return { ok: true }
    }
  )
}
