# 기여 안내

## 항목 추가

`data/servers/<operator>/<id>.json` 파일 하나를 만든다. `<operator>`는 다음 중 하나다.

| 디렉터리 | 대상 |
| --- | --- |
| `gov` | 중앙부처가 직접 운영 |
| `public-inst` | 공공기관이 직접 운영 |
| `local-gov` | 지자체가 직접 운영 |
| `kit` | 개인·기업이 배포하는 패키지·서버 모음 |
| `community` | 개인·커뮤니티 저장소 |

`<id>`는 소문자·숫자·하이픈 2~64자다. 기존 id와 겹치면 검증에서 막힌다.

## 정직하게 적는 규칙

이 저장소의 유일한 자산은 **주장과 실측을 섞지 않는 것**이다.

1. `verification.method`
   - 직접 `tools/list`를 호출해 확인했으면 `probe`
   - 보도자료·공식 페이지·README만 봤으면 `reported`
2. `tools.claimed` vs `tools.measured`
   - 문서에 "41개 도구"라고 적혀 있으면 `claimed: 41`
   - 직접 세서 45개면 `measured: 45`
   - 둘 다 적는다. 한쪽만 적는 것은 이 저장소에서 오류다
3. `status.state`
   - 공개 주소가 없거나 인증이 필요해 호출하지 못했으면 `unknown`이다. **`dead`가 아니다**
   - `dead`는 연결 실패가 3회 누적되거나 운영 종료가 공식 확인된 경우에만 쓴다
4. `sources`
   - 최소 1개. 보도자료, 공식 페이지, 저장소 주소를 넣는다

## 확인 방법 붙이기

PR 본문에 실제 호출 명령과 출력 요약을 붙인다. 예:

```bash
curl -s https://www.law.go.kr/lawmcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' \
| grep -o '"name"' | wc -l
```

## 검증 실행

PR을 열면 워크플로가 아래를 돌린다.

```bash
node scripts/build-index.mjs
```

스키마 위반, 필수 필드 누락, 중복 id, 허용값 위반을 모두 잡아낸다.

## 기존 항목 수정

측정값이 낡았으면 `scripts/probe.mjs`를 직접 돌리거나, 수동으로 `status`와 `tools.measured`를 갱신하고 `checkedAt`을 오늘 날짜로 바꾼다. 이력은 `data/history/<id>.jsonl`에 append 되므로 과거 값을 지우지 않는다.
