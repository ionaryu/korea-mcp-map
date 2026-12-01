# 한국 MCP 지도

한국 공공데이터·행정·생활 도메인의 MCP 서버를 **직접 호출해 확인한 값**으로 기록한다. 목록이 아니라 계측기다.

다른 목록은 "있다"를 말한다. 이 저장소는 **"지금 응답하는가"** 를 재고, 문서가 말한 값과 실제 값을 분리해 남긴다.

## 이 저장소가 하는 일

- 공개 엔드포인트가 있는 서버를 `tools/list`로 호출해 도구 수·응답 여부·`readOnlyHint`를 기록한다
- 문서 표기(`claimed`)와 실측(`measured`)을 **따로** 저장한다. 둘이 다르면 둘 다 남긴다
- 측정 이력을 `data/history/<id>.jsonl`에 append-only로 남긴다
- 누구나 읽을 수 있는 경로를 최소 3개 연다: `data/index.json`, `data/servers/**`, 이 README

## 이 저장소가 하지 않는 일

- **순위를 매기지 않는다.** 정렬은 조건과 측정 시각 기준이다
- **안전성을 평가하지 않는다.** 프롬프트 인젝션, 악의적 도구 설명, 권한 오남용은 재지 않는다
- **심사하지 않는다.** 어떤 서버가 "승인됨"이라는 표시도 붙이지 않는다
- **없는 것을 없다고 단정하지 않는다.** 목록에 없다는 것은 우리가 확인하지 못했다는 뜻이다

## 기준선

지금까지 확인된 공공 영역 MCP 중 **인증키 없이 주소만으로 동작하는 것**은 두 개다.

- 법제처 OPEN LAW MCP — `https://www.law.go.kr/lawmcp` — 24개 도구
- HRDK 데이터Talk — `https://openapi.hrdkorea.or.kr/mcp` — 45개 도구

이 둘이 기준선이다. 앞으로 나오는 공공 MCP는 이 기준선과 비교해서 기록한다. 인증을 요구하거나 민간 게이트웨이를 경유하면 그 사실을 명시한다.

## 목록

<!-- BEGIN:GENERATED -->

| 서버 | 운영 주체 | 분야 | 인증 | 도구(실측/표기) | 상태 | 확인일 |
| --- | --- | --- | --- | --- | --- | --- |
| [법제처 OPEN LAW MCP](https://www.law.go.kr/lawmcp) | 법제처 | 법령 | 없음 | 24 / 10 | ✅ 가동 | 2026-12-01 |
| [HRDK 데이터Talk](https://openapi.hrdkorea.or.kr/mcp) | 한국산업인력공단 | 고용·노동, 교육, 공공데이터 | 없음 | 45 / 41 | ✅ 가동 | 2026-12-01 |
| [서울 실시간 도시데이터 MCP](https://www.seoul.go.kr/news/news_report.do?nttNo=461449) | 서울특별시 | 공공데이터, 지도, 날씨, 기타 | OAuth | — / — | ❔ 미확인 | — |
| [화성MCP](https://www.yna.co.kr/view/AKR20261027163800061) | 화성시 | 공공데이터, 기타 | 미확인 | — / 8 | ❔ 미확인 | — |
| [data-go-mcp-servers (Koomook)](https://github.com/Koomook/data-go-mcp-servers) | Koomook | 공공데이터, 조달, 사업·기업, 금융, 보건, 기타 | API 키 | — / 6 | ❔ 미확인 | — |
| [gov-data-mcp (leokim90)](https://github.com/leokim90/gov-data-mcp) | leokim90 | 사업·기업, 조달, 공공데이터 | API 키 | — / 6 | ❔ 미확인 | — |

<!-- END:GENERATED -->

## 범례

| 표기 | 의미 |
| --- | --- |
| 도구 `실측 / 표기` | 우리가 호출해 센 개수 / 운영 주체가 문서에 적은 개수. `—`는 미측정 |
| ✅ 가동 | 최근 측정에서 `tools/list`가 응답했다 |
| ❔ 미확인 | 공개 주소가 없거나 인증이 필요해 우리가 호출하지 못했다. **중단이라는 뜻이 아니다** |
| ❌ 중단 | 연결 실패가 누적되거나 운영 종료가 확인됐다 |
| 확인일 | 마지막 측정 또는 마지막 근거 확인 날짜 |

`verification.method`가 `probe`인 항목만 실측이다. `reported`는 보도·공식 페이지를 근거로 기록했고 우리가 호출하지 않았다.

## 쓰는 방법

```bash
# 전체 요약 (기계용, 수백 KB 이하)
curl -s https://raw.githubusercontent.com/ionaryu/korea-mcp-map/main/data/index.json

# 상세 (항목 1건 = 파일 1개)
curl -s https://raw.githubusercontent.com/ionaryu/korea-mcp-map/main/data/servers/gov/law-moleg.json

# CDN 미러 (캐시·속도·버전 고정)
curl -s https://cdn.jsdelivr.net/gh/ionaryu/korea-mcp-map@main/data/index.json
```

MCP 서버를 만들 때는 `data/index.json` 하나만 읽으면 된다. 항목이 늘어도 인덱스는 요약 필드만 담으므로 로드 비용이 작다.

## MCP 서버로 쓰기

`server/mcp-server.mjs` 는 이 데이터를 MCP 도구로 노출한다. 의존성 없는 stdio 서버다.

| 도구 | 하는 일 |
| --- | --- |
| `find_mcp` | 조건(질의어·운영 주체·분야·인증·상태)으로 찾기. **순위 없음** |
| `get_mcp` | 항목 1건의 전체 기록 |
| `check_status` | 지금 이 순간 직접 호출해 확인 |
| `get_setup` | 클라이언트별 설정 블록 생성 |

```bash
node server/mcp-server.mjs        # stdio MCP 서버
node scripts/smoke-mcp.mjs        # 스모크 테스트
```

DSH 연결 블록과 설계 원칙은 [server/README.md](server/README.md) 에 있다.

## 데이터 구조

```
data/servers/<operator>/<id>.json   # 항목 1건 = 파일 1개 (PR 충돌 최소화)
data/index.json                     # build-index.mjs 생성물 (직접 편집 금지)
data/history/<id>.jsonl             # 측정 이력 (append-only)
schema/server.schema.json           # 항목 스키마
scripts/build-index.mjs             # 검증 + 인덱스·README 표 생성
scripts/probe.mjs                   # tools/list 실호출 → 실측값 갱신
```

`operator` 디렉터리는 `gov`(중앙부처), `public-inst`(공공기관), `local-gov`(지자체), `kit`(배포형 키트), `community`(개인·커뮤니티) 다섯 가지다.

## 기여

1. `data/servers/<operator>/<id>.json` 파일 하나를 추가하거나 수정한다
2. `verification.method`를 정직하게 적는다. 직접 호출해 확인했으면 `probe`, 보도·문서만 봤으면 `reported`
3. `claimed`와 `measured`를 섞지 않는다. 문서에 적힌 값은 `claimed`, 직접 센 값은 `measured`
4. PR을 열면 워크플로가 `scripts/build-index.mjs`로 스키마와 중복 id를 검증한다

호출해서 확인한 값은 PR 본문에 명령과 출력을 붙인다. 그게 이 저장소의 유일한 신뢰 근거다.

## 라이선스

[CC0 1.0 Universal](LICENSE). 목록·측정값·스크립트를 퍼블릭 도메인으로 내린다. 출처 표기 없이 가져다 써도 된다.

다만 **각 서버의 응답 데이터는 해당 운영 주체의 것**이다. 이 저장소는 서버가 준 응답을 보관하지 않고 도구 수·상태 같은 메타데이터만 기록한다.

## 면책

이 저장소는 어떤 MCP 서버의 보안·안전성·정확성도 보증하지 않는다. 도구 설명과 `readOnlyHint`는 서버가 스스로 주장한 값이며, 그 주장이 사실인지 우리는 검증하지 않는다. 사용 전에 각 서버의 코드와 약관을 직접 확인해야 한다.
