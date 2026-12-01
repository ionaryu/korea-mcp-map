#!/usr/bin/env node
/**
 * korea-mcp-map 의 stdio MCP 서버.
 *
 * 의존성 없이 JSON-RPC 2.0 줄 단위 메시지로 통신한다. stdout 에는 프로토콜
 * 메시지만 쓰고, 진단은 전부 stderr 로 보낸다.
 *
 * 데이터는 저장소의 data/index.json 을 우선 읽고, 없으면 공개 CDN/raw 에서
 * 가져온다. 서버는 읽기 전용이며 저장소에 쓰지 않는다.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const LOCAL_ROOT = process.env.KOREA_MCP_MAP_ROOT ?? join(HERE, '..')
const REMOTE_BASE = process.env.KOREA_MCP_MAP_REMOTE ?? 'https://raw.githubusercontent.com/ionaryu/korea-mcp-map/main'
const SERVER_NAME = 'korea-mcp-map'
const SERVER_VERSION = '0.1.0'
const HTTP_TIMEOUT_MS = 15_000
const DEFAULT_LIMIT = 8
const MAX_LIMIT = 50

const STATE_LABEL = { alive: '가동', unknown: '미확인', dead: '중단' }
const DOMAIN_LABEL = {
  law: '법령',
  'public-data': '공공데이터',
  labor: '고용·노동',
  finance: '금융',
  procurement: '조달',
  business: '사업·기업',
  weather: '날씨',
  map: '지도',
  health: '보건',
  education: '교육',
  tourism: '관광',
  other: '기타',
}
const OPERATOR_LABEL = {
  gov: '중앙부처',
  'public-inst': '공공기관',
  'local-gov': '지자체',
  kit: '배포형 키트',
  community: '커뮤니티',
}

/** 진단은 stderr 로만 보낸다. stdout 은 프로토콜 전용. */
function log(...parts) {
  process.stderr.write(`[korea-mcp-map] ${parts.join(' ')}\n`)
}

/** 저장소 상대 경로를 로컬 우선, 원격 차선으로 읽는다. */
async function readText(relativePath) {
  const local = join(LOCAL_ROOT, relativePath)
  if (existsSync(local)) return readFileSync(local, 'utf8')
  const response = await fetch(`${REMOTE_BASE}/${relativePath}`, { signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) })
  if (!response.ok) throw new Error(`${relativePath} 를 읽지 못했다 (HTTP ${response.status})`)
  return response.text()
}

let indexCache = null
const entryCache = new Map()

/** 요약 인덱스를 한 번만 읽는다. */
async function loadIndex() {
  if (indexCache) return indexCache
  indexCache = JSON.parse(await readText('data/index.json'))
  return indexCache
}

/** 개별 항목 파일을 읽는다. 인덱스의 path 를 그대로 쓴다. */
async function loadEntry(id) {
  if (entryCache.has(id)) return entryCache.get(id)
  const index = await loadIndex()
  const row = index.servers.find((server) => server.id === id)
  if (!row) throw new Error(`id "${id}" 인 항목이 없다. find_mcp 로 먼저 찾는다.`)
  const entry = JSON.parse(await readText(row.path))
  entryCache.set(id, entry)
  return entry
}

/** 조문 하나를 호출해 도구 수와 응답 시간을 잰다. */
async function probe(entry) {
  if (entry.transport !== 'http' || typeof entry.endpoint !== 'string' || entry.endpoint.length === 0) {
    return { measurable: false, reason: '공개 엔드포인트가 없어 원격에서 잴 수 없다' }
  }
  const started = Date.now()
  const response = await fetch(entry.endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  })
  const body = await response.text()
  if (!response.ok) return { measurable: true, ok: false, error: `HTTP ${response.status}` }
  const tools = extractTools(body, response.headers.get('content-type') ?? '')
  const annotated = tools.filter((tool) => typeof tool.annotations?.readOnlyHint === 'boolean')
  const readOnly = tools.length > 0 && annotated.length === tools.length
    ? annotated.every((tool) => tool.annotations.readOnlyHint === true)
    : null
  return {
    measurable: true,
    ok: true,
    tools: tools.length,
    ms: Date.now() - started,
    readOnly,
    rateLimit: response.headers.get('ratelimit-limit'),
  }
}

/** 본문에서 도구 목록을 꺼낸다. JSON 과 SSE 를 모두 받는다. */
function extractTools(body, contentType) {
  const text = body.trim()
  const candidates = contentType.includes('text/event-stream')
    ? text.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim())
    : [text]
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate)
      if (Array.isArray(parsed.result?.tools)) return parsed.result.tools
    } catch {
      // 다음 후보를 시도한다.
    }
  }
  return []
}

/** 자연어 질의와 패싯 조건으로 후보를 좁힌다. 점수나 순위를 만들지 않는다. */
function matches(row, args) {
  if (args.query) {
    const needle = args.query.toLowerCase()
    const haystack = [row.name, row.summary, row.operator?.name, ...(row.domain ?? [])].join(' ').toLowerCase()
    if (!haystack.includes(needle)) return false
  }
  if (args.operator && row.operator?.type !== args.operator) return false
  if (args.domain) {
    const wanted = [].concat(args.domain)
    if (!wanted.some((domain) => (row.domain ?? []).includes(domain))) return false
  }
  if (args.auth && row.auth !== args.auth) return false
  if (args.transport && row.transport !== args.transport) return false
  if (typeof args.state === 'string' && row.state !== args.state) return false
  if (typeof args.readOnly === 'boolean' && row.readOnly !== args.readOnly) return false
  if (typeof args.maxTools === 'number' && (row.toolsMeasured ?? 0) > args.maxTools) return false
  return true
}

/** 한 줄 요약. 상세는 get_mcp 로 가져오게 한다. */
function summarize(row, index) {
  const tools = `${row.toolsMeasured ?? '—'}/${row.toolsClaimed ?? '—'}`
  const domains = (row.domain ?? []).map((domain) => DOMAIN_LABEL[domain] ?? domain).join(', ')
  const checked = row.checkedAt ? row.checkedAt.slice(0, 10) : '—'
  const lines = [
    `${index}. ${row.id} — ${row.name}`,
    `   ${OPERATOR_LABEL[row.operator?.type] ?? row.operator?.type} · ${domains} · 인증 ${row.auth} · 도구 ${tools} · ${STATE_LABEL[row.state] ?? row.state} · 확인 ${checked}`,
  ]
  if (row.summary) lines.push(`   ${row.summary.slice(0, 120)}`)
  lines.push(`   ${row.endpoint ?? '(공개 주소 없음)'}`)
  return lines.join('\n')
}

const TOOLS = [
  {
    name: 'find_mcp',
    description:
      '한국 공공데이터·행정 MCP 서버를 조건으로 찾는다. 실측값(도구 수, 마지막 확인일, 가동 상태)을 함께 돌려주며 순위를 매기지 않는다. 결과가 0건이면 조건을 줄여 다시 부른다.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '이름·설명·운영 주체·분야에 대한 부분 문자열. 예: "법령", "사업자", "자격"' },
        operator: { type: 'string', enum: ['gov', 'public-inst', 'local-gov', 'kit', 'community'], description: '운영 주체 유형' },
        domain: { type: 'array', items: { type: 'string' }, description: '분야 목록. 하나라도 해당하면 포함한다' },
        auth: { type: 'string', enum: ['none', 'api-key', 'oauth', 'unknown'], description: '인증 방식. none 은 키 없이 동작한다' },
        transport: { type: 'string', enum: ['http', 'stdio'] },
        state: { type: 'string', enum: ['alive', 'unknown', 'dead'], description: 'unknown 은 미확인이지 중단이 아니다' },
        readOnly: { type: 'boolean', description: 'true 면 외부 상태를 바꾸지 않는 서버만' },
        maxTools: { type: 'number', description: '실측 도구 수 상한' },
        limit: { type: 'number', description: `최대 개수. 기본 ${DEFAULT_LIMIT}, 최대 ${MAX_LIMIT}` },
      },
    },
  },
  {
    name: 'get_mcp',
    description: '항목 하나의 전체 기록(설치 블록, 출처, 실측 근거, 주의사항)을 돌려준다.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'find_mcp 결과의 id' } },
      required: ['id'],
    },
  },
  {
    name: 'check_status',
    description: '지금 이 순간 tools/list 를 직접 호출해 도구 수와 응답 시간을 확인한다. 저장된 값을 쓰지 않는다.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
    },
  },
  {
    name: 'get_setup',
    description: '클라이언트에 붙일 설정 블록을 만든다. 저장된 설치 블록이 있으면 그것을 우선 돌려준다.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        client: {
          type: 'string',
          enum: ['dsh', 'claude-code', 'claude-desktop', 'cursor', 'chatgpt'],
          description: '기본 dsh',
        },
      },
      required: ['id'],
    },
  },
]

/** 클라이언트별 설정 블록을 만든다. */
function setupFor(entry, client) {
  const stored = entry.install?.[client]
  if (typeof stored === 'string' && stored.length > 0) return stored
  const serverName = entry.id.replace(/-/g, '_')
  if (client === 'chatgpt') {
    const url = entry.endpoint ?? '(공개 주소 없음)'
    return `ChatGPT: 설정 → 커넥터 → 고급 → 개발자 모드에서 MCP 서버를 추가한다.\nURL: ${url}\n인증: ${entry.auth.type}${entry.auth.note ? ` (${entry.auth.note})` : ''}`
  }
  if (entry.transport === 'http' && entry.endpoint) {
    if (client === 'claude-code') return `claude mcp add --scope user --transport http ${serverName} ${entry.endpoint}`
    if (client === 'dsh') {
      return [
        '- insert:',
        `    - id: mcp-${serverName}`,
        '      name: "@deepseek-ai/dsh-mcp-client"',
        '      config:',
        `        serverName: ${serverName}`,
        '        transport: streamable-http',
        `        url: ${entry.endpoint}`,
      ].join('\n')
    }
    return JSON.stringify({ mcpServers: { [serverName]: { url: entry.endpoint } } }, null, 2)
  }
  const command = entry.install?.npx ?? entry.install?.uvx
  if (typeof command === 'string') {
    const [binary, ...args] = command.split(/\s+/)
    const env = entry.auth.type === 'api-key' ? { API_KEY: '<YOUR_KEY>' } : undefined
    if (client === 'dsh') {
      const lines = [
        '- insert:',
        `    - id: mcp-${serverName}`,
        '      name: "@deepseek-ai/dsh-mcp-client"',
        '      config:',
        `        serverName: ${serverName}`,
        '        transport: stdio',
        `        command: ${binary}`,
        `        args: ${JSON.stringify(args)}`,
      ]
      if (env) lines.push(`        env: { API_KEY: "\${credential:YOUR_CREDENTIAL_REF}" }`)
      return lines.join('\n')
    }
    const body = { command: binary, args }
    if (env) body.env = env
    return JSON.stringify({ mcpServers: { [serverName]: body } }, null, 2)
  }
  return `이 항목의 ${client} 설정 블록이 아직 없다. 저장소 ${entry.sources?.[0] ?? ''} 의 안내를 따른다.`
}

/** 도구 호출 하나를 실행한다. 실패는 isError 결과로 돌려준다. */
async function callTool(name, args) {
  if (name === 'find_mcp') {
    const index = await loadIndex()
    const limit = Math.min(typeof args.limit === 'number' ? args.limit : DEFAULT_LIMIT, MAX_LIMIT)
    const hits = index.servers.filter((row) => matches(row, args))
    if (hits.length === 0) {
      return `조건에 맞는 항목이 없다. 전체 ${index.servers.length}건.\n조건을 줄여 다시 부른다: query·operator·domain·auth 중 하나를 뺀다.`
    }
    const shown = hits.slice(0, limit)
    const header = `조건 일치 ${hits.length}건 · 전체 ${index.servers.length}건 · 최신 확인 ${index.latestCheckedAt ?? '—'}`
    const body = shown.map((row, position) => summarize(row, position + 1)).join('\n\n')
    const tail = hits.length > shown.length ? `\n\n… ${hits.length - shown.length}건 더 있다. limit 을 올리거나 조건을 좁힌다.` : ''
    return `${header}\n\n${body}${tail}`
  }
  if (name === 'get_mcp') {
    const entry = await loadEntry(args.id)
    return JSON.stringify(entry, null, 2)
  }
  if (name === 'check_status') {
    const entry = await loadEntry(args.id)
    const result = await probe(entry)
    if (!result.measurable) return `${entry.id}: ${result.reason}`
    if (!result.ok) return `${entry.id}: 지금 호출 실패 — ${result.error}`
    const lines = [
      `${entry.id}: 지금 응답함`,
      `도구 ${result.tools}개 · ${result.ms}ms`,
    ]
    if (result.readOnly !== null) lines.push(`readOnly=${result.readOnly}`)
    if (result.rateLimit) lines.push(`레이트리밋 ${result.rateLimit}회/60초`)
    const stored = entry.tools?.measured
    if (typeof stored === 'number' && stored !== result.tools) lines.push(`저장값 ${stored}개와 다르다 — 저장소 갱신이 필요하다`)
    return lines.join('\n')
  }
  if (name === 'get_setup') {
    const entry = await loadEntry(args.id)
    const client = args.client ?? 'dsh'
    return `${entry.id} · ${client}\n\n${setupFor(entry, client)}`
  }
  throw new Error(`알 수 없는 도구: ${name}`)
}

/** JSON-RPC 응답 하나를 보낸다. */
function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

/** 줄 하나를 처리한다. 요청 간 순서를 지키려고 큐로 직렬화한다. */
async function handleLine(line) {
  let request
  try {
    request = JSON.parse(line)
  } catch {
    log('JSON 파싱 실패:', line.slice(0, 120))
    return
  }
  const { id, method, params } = request
  const isNotification = id === undefined

  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        instructions:
          '한국 공공데이터·행정 MCP 서버 목록이다. find_mcp 로 후보를 찾고, get_mcp 로 전체 기록을, check_status 로 지금 상태를 확인한다. 순위는 없으며, state=unknown 은 중단이 아니라 미확인이다.',
      },
    })
    return
  }
  if (isNotification) return
  if (method === 'ping') {
    send({ jsonrpc: '2.0', id, result: {} })
    return
  }
  if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools: TOOLS } })
    return
  }
  if (method === 'tools/call') {
    const name = params?.name
    const args = params?.arguments ?? {}
    try {
      const text = await callTool(name, args)
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } })
    } catch (error) {
      send({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: `실패: ${error.message}` }], isError: true },
      })
    }
    return
  }
  send({ jsonrpc: '2.0', id, error: { code: -32601, message: `지원하지 않는 메서드: ${method}` } })
}

let queue = Promise.resolve()
process.stdin.setEncoding('utf8')
let buffer = ''
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let newlineIndex
  while ((newlineIndex = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, newlineIndex).trim()
    buffer = buffer.slice(newlineIndex + 1)
    if (line.length === 0) continue
    queue = queue.then(() => handleLine(line)).catch((error) => log('처리 실패:', error.message))
  }
})
process.stdin.on('end', () => {
  queue.then(() => log('stdin 종료, 서버 정지')).finally(() => process.exit(0))
})
log(`서버 시작 · local=${LOCAL_ROOT} · remote=${REMOTE_BASE}`)
