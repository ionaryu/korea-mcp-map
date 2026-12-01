# MCP 서버

`server/mcp-server.mjs` 는 이 저장소의 데이터를 MCP 도구로 노출한다. 의존성이 없고, stdio 로 JSON-RPC 2.0 을 주고받는다.

## 도구

| 도구 | 하는 일 |
| --- | --- |
| `find_mcp` | 조건(질의어·운영 주체·분야·인증·상태·읽기 전용)으로 후보를 찾는다. 실측값을 함께 돌려주고 **순위를 매기지 않는다** |
| `get_mcp` | 항목 하나의 전체 기록 |
| `check_status` | 지금 이 순간 `tools/list` 를 호출해 확인한다. 저장값을 쓰지 않는다 |
| `get_setup` | 클라이언트별 설정 블록 생성 |

## 실행

```bash
node server/mcp-server.mjs
```

데이터 해석 순서:

1. `KOREA_MCP_MAP_ROOT` (기본: 이 저장소 루트) 의 `data/index.json`
2. 없으면 `KOREA_MCP_MAP_REMOTE` (기본 `https://raw.githubusercontent.com/ionaryu/korea-mcp-map/main`) 에서 읽기

즉 저장소를 클론하지 않아도 원격 데이터로 동작한다.

## DSH 에 붙이기

`~/.dsh/profiles/<profile>/cordis.patch.yml` 에 파일 **하나**로 추가한다.

```yaml
- insert:
    - id: mcp-korea-mcp-map
      name: "@deepseek-ai/dsh-mcp-client"
      config:
        serverName: korea_mcp_map
        transport: stdio
        command: node
        args: [ "E:/korea-mcp-map/server/mcp-server.mjs" ]
```

붙이면 `mcp__korea_mcp_map__find_mcp` 같은 이름으로 호출된다.

## 설계 원칙

- **읽기 전용**: 서버는 저장소에 쓰지 않는다. 측정 갱신은 `scripts/probe.mjs` 와 워크플로가 맡는다
- **순위 없음**: `find_mcp` 는 조건 일치만 돌려준다. 정렬이 필요하면 호출자가 한다
- **미확인 ≠ 중단**: `state: unknown` 은 우리가 호출하지 못했다는 뜻이며 `dead` 가 아니다
- **주장과 실측 분리**: `toolsMeasured` 와 `toolsClaimed` 를 항상 함께 보여준다
- **stdout 오염 금지**: 진단은 전부 stderr 로 보낸다

## 검증

```bash
node scripts/smoke-mcp.mjs
```

서버를 자식 프로세스로 띄워 `initialize` → `tools/list` → `tools/call` 을 실제로 주고받고, 각 도구의 응답과 오류 경로를 확인한다.
