# 보일랑

작년 업무가 한눈에 보이는 학교 업무 타임라인입니다.
작년에 어떤 업무를 언제, 어떻게 처리했는지 보고, 올해 처리한 기록을 다음 담당자에게 남기는 학교용 웹앱입니다.
학교마다 서버 PC 한 대에 설치하고, 선생님들은 같은 학교 안에서 브라우저로 접속합니다. 로그인은 없습니다.

## 설치(서버 PC 한 대에)

1. [boilrang.zip](https://github.com/justkevin2570-hash/boilrang/releases/latest/download/boilrang.zip)을 받아 아무 곳에나 풉니다.
2. `설치.cmd`를 두 번 누릅니다(관리자 권한 창에서 '예'). 점검을 통과하면 `예`를 입력합니다.
   - Node.js가 없으면 저절로 설치합니다.
   - 프로그램은 `C:\Boilrang`, 자료는 `C:\BoilrangData`에 둡니다.
   - PC를 켜면 서버가 저절로 켜집니다(Windows 로그인 없이도). 방화벽 · 절전 · 자동 백업도 맞춥니다.
3. 설치가 끝나면 관리 화면이 열립니다. **관리 비밀번호를 정합니다**(서버 PC에서만 정할 수 있습니다).
4. 화면에 나온 `http://(서버 PC 주소):8080`을 선생님들께 안내합니다. 결과는 `C:\Boilrang\설치 결과.txt`에도 있습니다.

바탕화면에 `보일랑` · `보일랑 관리` · `보일랑 업데이트`가 생깁니다.

## 업데이트

바탕화면 `보일랑 업데이트`를 두 번 누릅니다.
GitHub에서 새 버전을 받아 확인값을 검사하고, 이 PC의 자료로 먼저 켜 본 뒤, 자료를 백업하고 바꿔 끼웁니다.
새 버전이 열리지 않으면 예전 버전과 자료로 저절로 되돌립니다. 이미 최신이면 아무것도 바꾸지 않습니다.
인터넷이 안 되는 PC는 다른 PC에서 받은 `boilrang.zip`을 '다운로드' 폴더에 넣고 누르면 됩니다.

새 버전의 기본 업무 목록은 학교가 고친 목록을 덮어쓰지 않고 '의견'으로 올라옵니다.

## 쓰는 흐름

1. **맡은 업무 고르기**: 처음 들어오면 내 업무를 고릅니다(이 브라우저에만 저장).
2. **첫 화면**: 작년 이맘때 내 업무가 언제 시작·끝났는지, 고른 업무를 작년에 어떻게 처리했는지 봅니다.
3. **노트**: 업무별로 해마다의 단계 · 날짜 · 메모 · 파일 · 남긴 말을 봅니다. 출력할 수 있습니다.
4. **시작 → 기록**: 단계마다 완료를 누르면 날짜가 남습니다. 메모와 파일(20MB 이하)을 붙입니다.
5. **마무리**: 모든 단계가 끝나면 다음 담당자에게 남길 말을 적습니다.

업무 목록은 학교가 함께 고칩니다. 누구나 새 업무 · 고치기를 제안하고 투표하며,
투표 10명 이상 · 찬성 80% 이상 · 7일 이상이면 '추천'이 붙고 관리자가 등록합니다.

## 자료 · 백업

`C:\BoilrangData`
- `store.json` 업무 목록 · 의견 · 처리 기록, `uploads\` 올린 파일, `admin.json` 관리 비밀번호(PBKDF2)
- `config.json` 학교 설정(없으면 기본값). 예: `{ "port": 8090, "minVotes": 15 }` — 업데이트해도 그대로
- `backups\` 매일 12:30 · 17:30(바뀐 것이 있을 때)과 업데이트 직전 백업 ZIP. 가끔 USB에도 복사해 두세요.
- `logs\` 서버 기록

되살리기: `powershell -ExecutionPolicy Bypass -File C:\Boilrang\scripts\restore.ps1` (백업을 골라 되돌림, 지금 자료는 따로 보관)

제거: `C:\Boilrang\제거.cmd` (자료는 묻고 나서만 지움)

## 개발

```
node server/server.js        # http://localhost:8080 (자료: ./data)
node --test test/api.test.js
```

`main`에 올리면 GitHub Actions가 서버 시험과 Windows 실제 설치 → 업데이트 → 제거 시험을 거친 뒤
Releases의 `download`에 `boilrang.zip` · `version.json`을 올립니다(`.github/workflows/release.yml`).

글꼴: [Pretendard](https://github.com/orioncactus/pretendard) (SIL OFL 1.1, `fonts/Pretendard-LICENSE.txt`).
