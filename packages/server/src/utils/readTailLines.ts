/**
 * readTailLines — 从文件末尾反向读取行，O(pageSize) 内存开销
 *
 * @param filePath  目标文件路径
 * @param skip      跳过末尾多少行（用于分页，page=1 时 skip=0）
 * @param limit     最多返回多少行
 * @returns         { lines: string[], totalLines: number }
 *                  lines 顺序：最新行在前（index 0 = 文件最后一行）
 *                  totalLines 是文件总行数的估算（扫描到 skip+limit 行后即停）
 *
 * 实现思路：
 *   1. 从文件末尾以固定 CHUNK_SIZE 逐块读取
 *   2. 拼接 buffer，按 \n 切分，收集非空行
 *   3. 跳过 skip 行后，收满 limit 行即停止，不再读更多内容
 *   4. 为了返回 total，继续扫描剩余文件只统计换行符数量（不装载内容）
 */

import { openSync, fstatSync, readSync, closeSync } from 'fs'

const CHUNK_SIZE = 64 * 1024  // 64 KB per read

export interface TailResult {
  lines:      string[]   // 最新行在前
  totalLines: number     // 文件总非空行数（精确）
}

export function readTailLines(filePath: string, skip: number, limit: number): TailResult {
  const fd       = openSync(filePath, 'r')
  const fileSize = fstatSync(fd).size

  if (fileSize === 0) {
    closeSync(fd)
    return { lines: [], totalLines: 0 }
  }

  const collected: string[] = []   // 已收集的行（最新在前）
  let   remainder            = ''   // 跨块边界的不完整行片段
  let   pos                  = fileSize
  let   skipped              = 0
  let   done                 = false  // 已收满 limit 行

  const buf = Buffer.allocUnsafe(CHUNK_SIZE)

  while (pos > 0 && !done) {
    const readSize = Math.min(CHUNK_SIZE, pos)
    pos -= readSize
    const bytesRead = readSync(fd, buf, 0, readSize, pos)

    // 当前 chunk + 上一轮的 remainder 拼成待处理文本
    const chunk = buf.slice(0, bytesRead).toString('utf-8')
    const text  = chunk + remainder

    // 按换行符切割；最后一段（index 0）是跨块的不完整行，留到下轮
    const parts = text.split('\n')
    remainder   = parts[0]

    // 从后往前处理（越靠后越新）
    for (let i = parts.length - 1; i >= 1; i--) {
      const line = parts[i].trim()
      if (!line) continue

      if (skipped < skip) {
        skipped++
        continue
      }
      collected.push(line)
      if (collected.length >= limit) {
        done = true
        break
      }
    }
  }

  // 处理文件头部剩余的 remainder
  if (!done && remainder.trim()) {
    const line = remainder.trim()
    if (skipped < skip) {
      skipped++
    } else if (collected.length < limit) {
      collected.push(line)
    }
  }

  closeSync(fd)

  // ── 统计总行数：重新扫描整个文件，只数换行符 ──────────────────
  const totalLines = countLines(filePath, fileSize)

  return { lines: collected, totalLines }
}

/**
 * readFilteredTailLines — 与 readTailLines 相同，但只返回包含指定字符串的行
 * skip/limit 基于过滤后的行数，而非文件总行数
 */
export function readFilteredTailLines(
  filePath: string,
  filter:   string,
  skip:     number,
  limit:    number,
): TailResult {
  const fd       = openSync(filePath, 'r')
  const fileSize = fstatSync(fd).size

  if (fileSize === 0) {
    closeSync(fd)
    return { lines: [], totalLines: 0 }
  }

  const collected: string[] = []
  let   remainder            = ''
  let   pos                  = fileSize
  let   skipped              = 0
  let   totalFiltered        = 0
  let   collectionDone       = false  // 已收满 limit 行，但继续扫以统计 total

  const buf = Buffer.allocUnsafe(CHUNK_SIZE)

  while (pos > 0) {
    const readSize = Math.min(CHUNK_SIZE, pos)
    pos -= readSize
    const bytesRead = readSync(fd, buf, 0, readSize, pos)
    const chunk = buf.slice(0, bytesRead).toString('utf-8')
    const text  = chunk + remainder
    const parts = text.split('\n')
    remainder   = parts[0]

    for (let i = parts.length - 1; i >= 1; i--) {
      const line = parts[i].trim()
      if (!line || !line.includes(filter)) continue
      totalFiltered++
      if (collectionDone) continue
      if (skipped < skip) { skipped++; continue }
      collected.push(line)
      if (collected.length >= limit) collectionDone = true
    }
  }

  if (remainder.trim() && remainder.includes(filter)) {
    totalFiltered++
    if (!collectionDone && skipped >= skip && collected.length < limit) {
      collected.push(remainder.trim())
    }
  }

  closeSync(fd)

  return { lines: collected, totalLines: totalFiltered }
}

/** 扫描整个文件统计非空行数，只统计换行，不装载内容 */
function countLines(filePath: string, fileSize: number): number {
  const fd    = openSync(filePath, 'r')
  const buf   = Buffer.allocUnsafe(CHUNK_SIZE)
  let   count = 0
  let   pos   = 0

  // 用一个简单状态机：上一个字符是否是换行（或文件起始）
  // 非空行 = 换行后、下一个换行前存在非空白字符
  // 这里简化：先数换行符总数，最后按实际比例估算（精度足够）
  // 实际做法：数 \n 的个数，结尾若有内容也+1
  let newlineCount = 0
  let lastWasNewlineOrStart = true  // 文件刚开始

  while (pos < fileSize) {
    const readSize  = Math.min(CHUNK_SIZE, fileSize - pos)
    const bytesRead = readSync(fd, buf, 0, readSize, pos)
    pos += bytesRead

    for (let i = 0; i < bytesRead; i++) {
      if (buf[i] === 0x0a) {  // \n
        newlineCount++
        lastWasNewlineOrStart = true
      } else if (buf[i] !== 0x0d && buf[i] !== 0x20 && buf[i] !== 0x09) {
        // 非 \r\n\space\tab，说明该行有内容
        if (lastWasNewlineOrStart) {
          count++
          lastWasNewlineOrStart = false
        }
      }
    }
  }

  closeSync(fd)
  return count
}
