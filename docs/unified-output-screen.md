# Interfy 통합 출력 화면

통합 출력은 `main`에 반영되어 있으며, 협력사 송수신 범위 제한 기능을 추가합니다.

## 협력업체 오프라인 패키지 개선

- **필드 확장:** 오프라인 HTML의 `메시지 / Enum → 필드 정의`에서 용도·범위·단위·비고(및 Enum 설명) 입력칸에 포커스를 주면 편집창이 크게 표시되며, 입력을 마치면 원래 테이블 크기로 돌아옵니다.
- **하위 구조체:** 노드에 연결된 메시지의 MESSAGE/ENUM 참조는 기존처럼 재귀적으로 자동 포함합니다. 단독 미연결 구조체는 `노드 선택 → JSON → 하부 구조체 · 미연결 메시지 추가`에서 직접 체크할 수 있습니다. 선택한 구조체가 또 다른 STRUCT/Enum을 참조하면 연쇄 포함합니다.
- **장비 설정:** 노드 JSON의 `system_configuration`에 선택 노드의 Device ID/탑재 HW/Hostname/SW·HW ID, IP·NIC, TCP/UDP PORT 바인딩, 선택된 노드 양쪽 사이의 통신 연결을 넣습니다. 미선택 노드의 IP/PORT/연결은 포함하지 않습니다.
- **조회 전용:** 오프라인 편집기의 `장비 설정` 탭에서 `장비·SW / IP·NIC / PORT / 통신 연결`을 조회합니다. 설정은 JSON 출력 시점 스냅샷이며, 협력사 JSON 재반영 시 원본 장비 설정을 수정하지 않습니다. 예전 JSON에는 정보 없음 안내를 표시합니다.
- **호환성:** 기존 협력사 JSON 본문 메시지/노드 구조, 부분 업데이트 기준, 전체/태그 출력, 오프라인 저장 동작은 변경하지 않습니다. 노드 JSON API의 `extra_message_ids`는 생략 시 빈 목록입니다.

## 화면

출력 메뉴를 다음 두 영역으로 구성합니다.

- **인터페이스 파일 출력**: 출력 범위(프로젝트 전체 / 태그 / 노드 선택), 범위별 설정, 공통 파일 형식(.h / .idl / .cs / JSON), 출력 버튼
- **IDD 문서 출력**: 기존 Word(.docx) / 한글(.hwpx) 바로 다운로드

화면 우측 상단 도구: **오프라인 HTML 편집기 다운로드** 및 **수정 JSON 반영**.

### 출력 범위별 활성화

| 범위 | 태그 선택 | 노드 다중 선택 | 송수신 기준 | 파일 형식 |
|---|---|---|---|---|
| 프로젝트 전체 | 비활성 | 비활성 | 비활성 | 활성 |
| 태그 | 활성 | 비활성 | 비활성 | 활성 |
| 노드 선택 | 비활성 | 활성 | 활성 | 활성 |

비활성 설정은 화면에서 숨기지 않고 흐리게 표시합니다. 범위를 전환해도 이전 태그/노드/방향 선택은 유지합니다.

### API

기존 출력 경로는 그대로 유지합니다.

| 범위 | .h/.idl/.cs | JSON |
|---|---|---|
| 전체 | 기존 `GET /projects/{id}/export/{header,idl,csharp}` | 기존 `GET /projects/{id}/project-json` |
| 태그 | 기존 `GET /labels/{id}/export/{header,idl,csharp}` | 기존 `GET /labels/{id}/export/json` |
| 노드 | 신규 `POST /projects/{id}/export/nodes/{header,idl,csharp}` | 기존 `POST /projects/{id}/collaboration/export` 확장 |

노드 POST 요청 JSON:

```json
{"target_ids": [1, 2], "direction": "all", "restrict_relations": true, "extra_message_ids": [101, 102]}
```

`direction`은 `tx`, `rx`, `all` 중 하나입니다.

`restrict_relations`은 선택 사항이며 기본값은 `false`로 기존 동작을 유지합니다. 노드 선택 + JSON 출력에서만 체크박스로 설정합니다.

- 체크: `tx_targets`, `rx_targets`, `integration_targets`는 선택 노드만 출력하고, `collaboration.base_messages`, `base_targets`도 동일하게 제한합니다. 예를 들어 A와 B를 선택하면 A → B만 오프라인 편집기에 표시됩니다.
- 미체크: 선택 노드와 관련된 메시지를 출력하되, 해당 메시지의 송수신 전체 목록을 기존 방식으로 포함합니다.
- 메시지 STRUCT/ENUM 정의 및 참조 의존성은 유지됩니다. 개별 송신→수신 쌍이 아닌 송신·수신 목록을 다루는 현재 모델의 특성을 따릅니다.

### 부분 업데이트의 송수신 모드

| 모드 | 동작 |
|---|---|
| 반영 안 함 (`IGNORE`) | 현재 프로젝트의 송수신 목록 유지, 신규 메시지는 송수신 없이 추가 |
| 부분 반영 (`PARTIAL`) | 협력사 JSON `collaboration.base_messages`와 수정본을 비교해 추가/삭제된 이름만 현재 목록에 반영 |
| 덮어쓰기 (`REPLACE`) | 수정본의 송수신 목록으로 완전히 교체(숨겨진 노드 관계도 삭제할 수 있으므로 경고) |

협력사 JSON은 `PARTIAL`, 일반 JSON은 `IGNORE`가 기본 선택입니다. `PARTIAL`은 원본 `base_messages`가 있는 협력사 JSON에서만 사용 가능합니다. 이전 API의 `MERGE` 값은 호환성을 위해 서버에서 계속 허용합니다.

**주의:** `base_messages`는 JSON 내부의 편집 가능한 비교 스냅샷이며 암호학적 검증이나 접근 제어를 제공하지 않습니다. 해당 파일을 신뢰할 수 있는 협력사에만 배포하고, 최종 반영자는 미리보기·승인을 통해 변경을 검토해야 합니다. 메시지 필드 정의 자체는 여전히 여러 노드가 공유할 수 있습니다.
기존 협력사 패키지 클라이언트는 direction을 생략하면 기본값 `all`로 동작합니다.

노드 범위에서는 여러 노드의 메시지를 중복 제거해 하나의 코드 파일로 출력합니다. 참조하는 STRUCT/Enum 정의도 함께 출력합니다. JSON은 기존 협력사 패키지 형식(`collaboration.base_messages`, `base_targets` 등)을 유지하여 오프라인 편집 및 부분 업데이트에 계속 사용합니다.

**주의**: 태그 JSON과 프로젝트 JSON은 협력사 패키지와 구별됩니다. JSON 내용의 태그/그룹 소속 자체는 기존 메시지 부분 업데이트에서 직접 적용하지 않습니다.

### 수동 검증

1. 프로젝트 전체를 선택했을 때 태그 및 노드 설정이 비활성화되는지 확인
2. 태그 선택으로 전환하면 태그 콤보박스만 활성화되는지 확인
3. 노드 선택으로 전환하면 다중 노드·송수신 방향만 활성화되는지 확인
4. 모든 범위에서 .h/.idl/.cs/JSON 출력 및 파일명 확인
5. 노드 2개 이상 선택 시 하나의 파일에 정의가 중복되지 않는지 확인
6. 오프라인 편집기에서 노드 JSON을 수정 후 부분 업데이트 미리보기 확인
7. IDD Word/HWPX 출력이 범위 설정과 독립적으로 동작하는지 확인
8. 모바일/좁은 화면 및 다크 테마에서 레이아웃 확인

개발용 테스트 (환경에 의존):

```powershell
cd frontend
npm test
npm run build
cd ../backend
python -m unittest discover -s tests -p "test_unified_export.py" -v
```

테스트 코드는 추가했지만 GitHub 커넥터 환경에서는 실제 빌드/백엔드 단위 테스트를 실행하지 못할 수 있습니다. 배포 환경에서 빌드와 회귀 테스트를 실행해 검증하세요.
