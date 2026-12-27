/**
 * Sabio 内建技能启动注册器。
 *
 * 服务启动后将仓库 skills/ 目录中的一级子目录注册到技能市场。同名技能保留原 ID
 * 并覆盖内容，避免 Agent 模板中已有的 skill_id 引用失效。
 */
import { createHash } from 'crypto'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join, relative, resolve } from 'path'
import { fileURLToPath } from 'url'
import { eq } from 'drizzle-orm'
import db from '../db/index.js'
import { agentSkills } from '../db/schema.js'
import type { RegisterSkillResult } from '../services/skillService.js'
import { getServiceContainer } from '../di/serviceContainer.js'

const moduleDir = dirname(fileURLToPath(import.meta.url))

export interface BuiltinSkillBootstrapResult extends RegisterSkillResult {
  action: 'registered' | 'skipped'
  version: string
  checksum: string
}

/** 获取随 Sabio Server 发布的内建技能根目录。 */
export function getBuiltinSkillsDir(): string {
  return resolve(moduleDir, '../../../../skills')
}

/** 读取技能独立版本号，版本由技能目录中的 VERSION 文件维护。 */
function readBuiltinSkillVersion(skillDir: string): string {
  const versionPath = join(skillDir, 'VERSION')
  if (!existsSync(versionPath)) {
    throw new Error(`Built-in skill version file not found: ${versionPath}`)
  }
  const version = readFileSync(versionPath, 'utf8').trim()
  if (!version) {
    throw new Error(`Built-in skill version is empty: ${versionPath}`)
  }
  if (version.length > 64) {
    throw new Error(`Built-in skill version exceeds 64 characters: ${versionPath}`)
  }
  return version
}

/** 计算目录稳定校验和，文件名排序后同时写入相对路径和内容。 */
function calculateDirectoryChecksum(skillDir: string): string {
  const hash = createHash('sha256')

  function updateDirectory(currentDir: string): void {
    const entries = readdirSync(currentDir, { withFileTypes: true })
      .sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of entries) {
      const absolutePath = join(currentDir, entry.name)
      if (entry.isDirectory()) {
        updateDirectory(absolutePath)
      } else if (entry.isFile()) {
        hash.update(relative(skillDir, absolutePath).replaceAll('\\', '/'))
        hash.update('\0')
        hash.update(readFileSync(absolutePath))
        hash.update('\0')
      } else {
        throw new Error(`Unsupported file type in built-in skill: ${absolutePath}`)
      }
    }
  }

  updateDirectory(skillDir)
  return hash.digest('hex')
}

/** 注册一个内建技能；版本和校验和均未变化时跳过覆盖。 */
async function registerBuiltinSkill(
  skillsDir: string,
  skillName: string,
): Promise<BuiltinSkillBootstrapResult> {
  const container = getServiceContainer()
  const upload = container.resolve('upload')
  const skillService = container.resolve('skillService')
  const sourceDir = join(skillsDir, skillName)
  if (!existsSync(sourceDir)) {
    throw new Error(`Built-in skill directory not found: ${sourceDir}`)
  }

  const version = readBuiltinSkillVersion(sourceDir)
  const checksum = calculateDirectoryChecksum(sourceDir)
  const existing = (await db.select({
    id: agentSkills.id,
    name: agentSkills.name,
    description: agentSkills.description,
    enabled: agentSkills.enabled,
    source: agentSkills.source,
    sourceVersion: agentSkills.source_version,
    sourceChecksum: agentSkills.source_checksum,
    storagePath: agentSkills.storage_path,
  }).from(agentSkills).where(eq(agentSkills.name, skillName)).limit(1))[0]
  const marketSkillsDir = await upload.getSkillsDir()

  if (
    existing?.source === 'builtin'
    && existing.sourceVersion === version
    && existing.sourceChecksum === checksum
    && existsSync(join(marketSkillsDir, existing.storagePath))
  ) {
    return {
      id: existing.id,
      name: existing.name,
      description: existing.description ?? '',
      enabled: existing.enabled === 1,
      action: 'skipped',
      version,
      checksum,
    }
  }

  const tempRoot = mkdtempSync(join(tmpdir(), 'sabio-builtin-skill-'))
  const tempSkillDir = join(tempRoot, skillName)
  try {
    cpSync(sourceDir, tempSkillDir, { recursive: true })
    const result = await skillService.registerSkillFromDir(tempSkillDir, {
      allowOverwrite: true,
      source: 'builtin',
      sourceVersion: version,
      sourceChecksum: checksum,
    })
    return { ...result, action: 'registered', version, checksum }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true })
  }
}

/** 将 Sabio 自带技能注册到技能市场。 */
export async function bootstrapBuiltinSkills(): Promise<BuiltinSkillBootstrapResult[]> {
  const skillsDir = getBuiltinSkillsDir()
  const results: BuiltinSkillBootstrapResult[] = []
  const skillNames = readdirSync(skillsDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort((left, right) => left.localeCompare(right))

  for (const skillName of skillNames) {
    results.push(await registerBuiltinSkill(skillsDir, skillName))
  }

  return results
}
