---
mode: agent
description: 새 도메인을 만들기 전에 업무 언어 인터뷰로 설계를 만든다
---

# /domain-design

이 prompt는 shim이다. 실제 기준은 `.agents/DOMAIN_DESIGN.md`를 따른다.

1. `docs/domain-design/`에서 관련된 기존 설계를 먼저 찾는다. 있으면 새로 만들지 않고 그 설계를 고친다.
2. `.agents/DOMAIN_DESIGN.md` 2장의 질문을 **한 묶음씩** 묻는다. 기술 용어로 묻지 않는다.
3. `docs/domain-design/_template.md`를 `docs/domain-design/<도메인>.md`로 복사해 `상태: 초안`으로 채운다. 코드 위치·RPC 이름은 에이전트가 정한다. 답이 없는 것은 지어내지 않고 `## 미정`에 둔다.
4. 사람에게 업무 언어 요약(다루는 것, 지킬 규칙, 반쯤 처리되면 안 되는 작업)만 보여 주고 맞는지 묻는다.
5. 사람이 이번 대화에서 맞다고 답한 경우에만 `상태: 확정`, `승인: YYYY-MM-DD 이름`으로 바꾼다. Copilot에는 훅이 없어 승인 프롬프트가 뜨지 않으므로 사람의 답 없이 확정하지 않는다.

확정 전에는 이 설계가 선언한 새 폴더를 만들지 않는다. Copilot에서는 PR 검사(`design-check`)가 막는다.
