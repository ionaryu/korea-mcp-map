#!/usr/bin/env node
/**
 * 공개 엔드포인트가 있는 항목을 실제로 호출해 도구 수와 가동 상태를 갱신한다.
 *
 * 주장(claimed)은 건드리지 않고 실측(measured)만 쓴다. 측정 이력은
 * data/history/<id>.jsonl 에 append-only 로 남긴다.
 */
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const serversDir = join(root, 'data', 'servers')
const historyDir = join(root, 'data', 'history')
const TIMEOUT_MS = 30_000
const CONCURRENCY = 3

/** 저장소 안 서버 파일을 모두 찾는다. */
function findEntryFiles(dir) {
  if (!existsSync(dir)) return []
  const out = []
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, item.name)
    if (item.isDirectory()) out.push(...findEntryFiles(full))
    else if (item.name.endsWith('.json')) out.push(full)
  }
  return out.sort()
}

/** streamable-http 응답에서 JSON-RPC 결과를 꺼낸다. JSON과 SSE를 모두 받는다. */
function readResult(body, contentType) {
  const text = body.trim()
  if (text.length === 0) throw new Error('빈 응답')
  const candidates = contentType.includes('text/event-stream')
    ? text.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim())
    : [text]
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate)
      if (parsed.error) throw new Error(`JSON-RPC 오류: ${parsed.error.message ?? JSON.stringify(parsed.error)}`)
      if (parsed.result) return parsed.result
    } catch (error) {
      if (error.message.startsWith('JSON-RPC 오류')) throw error
      // 다음 후보를 시도한다.
    }
  }
  throw new Error(`JSON-RPC result 를 찾지 못했다 (${contentType || 'content-type 없음'})`)
}

/** 한 서버를 호출해 측정값을 돌려준다. */
async function probeOne(entry) {
  const started = Date.now()
  const response = await fetch(entry.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const body = await response.text()
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const result = readResult(body, response.headers.get('content-type') ?? '')
  const tools = Array.isArray(result.tools) ? result.tools : []
  // 주석이 모든 도구에 붙어 있을 때만 readOnly 를 판정한다. 일부만 붙었으면 모르는 값이다.
  const annotated = tools.filter((tool) => typeof tool.annotations?.readOnlyHint === 'boolean')
  const readOnly = tools.length > 0 && annotated.length === tools.length
    ? annotated.every((tool) => tool.annotations.readOnlyHint === true)
    : null
  return {
    ms: Date.now() - started,
    tools: tools.length,
    readOnly,
    rateLimit: response.headers.get('ratelimit-limit'),
  }
}

const targets = []
for (const file of findEntryFiles(serversDir)) {
  const entry = JSON.parse(readFileSync(file, 'utf8'))
  if (entry.transport === 'http' && typeof entry.endpoint === 'string' && entry.endpoint.length > 0) {
    targets.push({ file, entry })
  }
}

if (targets.length === 0) {
  console.log('probe 대상(transport=http + endpoint)이 없다.')
  process.exit(0)
}

mkdirSync(historyDir, { recursive: true })
const now = new Date().toISOString()
const results = []

for (let offset = 0; offset < targets.length; offset += CONCURRENCY) {
  const slice = targets.slice(offset, offset + CONCURRENCY)
  const settled = await Promise.all(
    slice.map(async ({ file, entry }) => {
      const checkedAt = now
      try {
        const read = await probeOne(entry)
        return { file, entry, checkedAt, ok: true, read }
      } catch (error) {
        return { file, entry, checkedAt, ok: false, message: error.message }
      }
    }),
  )
  results.push(...settled)
}

for (const item of results) {
  const { entry, file } = item
  const next = { ...entry, tools: { ...(entry.tools ?? {}) } }
  if (item.ok) {
    next.tools.measured = item.read.tools
    next.tools.checkedAt = item.checkedAt.slice(0, 10)
    next.status = {
      ...entry.status,
      state: 'alive',
      lastOk: item.checkedAt,
      lastChecked: item.checkedAt,
      lastError: null,
      failures7d: 0,
    }
    if (item.read.readOnly !== null) next.readOnly = item.read.readOnly
    if (item.read.rateLimit) next.rateLimit = `${item.read.rateLimit}회/60초`
  } else {
    next.status = {
      ...entry.status,
      lastChecked: item.checkedAt,
      lastError: item.message,
      failures7d: entry.status.lastOk === null ? null : (entry.status.failures7d ?? 0) + 1,
    }
    if (entry.status.state === 'alive' && (next.status.failures7d ?? 0) >= 3) next.status.state = 'dead'
  }
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`)
  appendFileSync(
    join(historyDir, `${entry.id}.jsonl`),
    `${JSON.stringify({
      checkedAt: item.checkedAt,
      ok: item.ok,
      tools: item.ok ? item.read.tools : null,
      ms: item.ok ? item.read.ms : null,
      error: item.ok ? null : item.message,
    })}\n`,
  )
  const detail = item.ok ? `${item.read.tools}개 도구 · ${item.read.ms}ms` : `실패: ${item.message}`
  console.log(`${item.ok ? 'OK  ' : 'FAIL'} ${entry.id.padEnd(20)} ${detail}`)
}

const failed = results.filter((item) => !item.ok).length
console.log(`\nprobe 완료: 성공 ${results.length - failed} · 실패 ${failed} · ${relative(root, historyDir)} 에 이력 기록`)
if (failed > 0) process.exitCode = 0
