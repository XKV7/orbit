# CLAUDE.md — ORBIT 작업 인계 문서

다른 계정·다른 세션의 Claude가 이 저장소를 이어받아 고칠 수 있도록 제작 과정, 현재 상황, 작업 방식, 알아낸 원작(ADOFAI) 동작, 남은 일을 정리한 문서다. **작업을 시작하기 전에 끝까지 읽을 것.**
- 사용 방법: `README.md` · 음악 넣기: `docs/음악_추가하기.md` · 초기 명세 결정: `DECISIONS.md`
- `DECISIONS.md`의 오래된 줄과 이 문서가 다르면 **이 문서(특히 5절)가 최신**이다.
- 일을 끝낼 때마다 이 문서의 7절(한 일)·8절(현재 상황)을 갱신한다.

## 0. 처음 이어받을 때 (체크리스트)

1. 사용자는 한국어로 말한다 → **답변은 한국어**. 커밋 메시지·PR 본문은 영어.
2. 준비: `npm ci` → `npx vitest run` (294개 통과해야 정상) → `npm run build`.
3. `main`이 기준이다. 열린 PR이 있는지, 마지막 Firebase 배포가 성공했는지 본다 (2절).
4. 8절의 **사용자 응답 대기** 항목 — 사용자가 캡처·파일을 보내면 그것부터 이어서 본다.
5. 다른 계정이면:
   - GitHub: 그 계정(또는 Claude GitHub 앱)이 `XKV7/orbit`에 쓰기 권한이 있어야 푸시·PR·머지가 된다.
   - 아티팩트: 지금 아티팩트는 이전 계정 소유라 갱신할 수 없다 → `node scripts/single-file.mjs`로 빌드해 **새 비공개 아티팩트**를 만들고 링크를 사용자에게 알린다.
   - Firebase 배포는 저장소 secret으로 돌아가므로 계정과 상관없이 `main` 머지만 하면 된다.
6. 원작 레벨 파일·녹화는 저장소에 없다 (저작권). 필요하면 사용자에게 받아 저장소 밖 임시 폴더에 둔다.

## 1. 프로젝트

- **ORBIT**: 얼음과 불의 춤(A Dance of Fire and Ice, ADOFAI)에서 영감을 받은 궤도 회전형 원버튼 리듬게임. 자체 레벨·에디터·온라인 기능에 더해, **원작 `.adofai` 레벨(zip)을 불러와 원작처럼 플레이**하는 것이 지금 작업의 중심이다. TypeScript + PixiJS v8(8.23) + Vite, 테스트는 Vitest.
- 저장소: `XKV7/orbit` (원래 이름 `XKV7/tester` — GitHub가 옛 이름도 넘겨준다. GitHub MCP 도구는 owner `XKV7`, repo `tester`로 불러야 했다. 막히면 둘 다 시도).
- 배포
  - **Firebase Hosting**: https://adofai-cb912.web.app — `main`에 머지되면 `.github/workflows/firebase-deploy.yml`이 자동 배포 (테스트 → 빌드 → 배포, 약 1분). 서비스 계정 키는 저장소 secret `FIREBASE_SERVICE_ACCOUNT`에만 있다. **키를 채팅·파일에 붙이지 말 것.**
  - **claude.ai 아티팩트**(비공개): 한 파일 HTML 빌드(`scripts/single-file.mjs`)를 올린다. 이전 계정의 아티팩트: https://claude.ai/artifact/SSNFTGqx9upn62ionWgQNG (그 계정에서만 갱신 가능).
- 백업: 큰 변경 전 상태는 브랜치로 남긴다 — `backup/before-perf` (#90 성능 작업 직전, eaad8ee). 사용자가 큰 변경 전에 백업을 원한 적이 있다.

## 2. 작업 규칙 (사용자가 정한 것)

- 변경마다: `main` 최신에서 작업 브랜치를 다시 만들고 → 테스트·빌드 → 커밋 → 푸시 → PR → **스쿼시 머지 (사용자가 머지·배포를 상시 허락함)** → Firebase 배포 성공 확인 → 아티팩트 갱신 → 한국어로 보고.
  ```bash
  git fetch origin main && git checkout -B <작업 브랜치> origin/main   # (작업 중 변경은 stash로 옮기기)
  npx tsc --noEmit -p . && npx vitest run && npm run build
  git push -u origin <작업 브랜치>
  ```
  - 작업 브랜치는 세션이 정해 준 이름을 쓴다 (이전 세션: `claude/sleepy-einstein-ic3c3h`). 스쿼시 머지 뒤 `main`에서 다시 만든 브랜치를 푸시하면 원격 브랜치와 갈라져 거절된다 → 강제 푸시 대신 `git merge -X ours --no-edit origin/<작업 브랜치>`로 원격 기록을 합친 뒤 푸시했다 (내용은 내 쪽 유지).
  - 배포 확인: GitHub Actions의 'Deploy to Firebase' 실행(main, 최신 커밋)이 `success`인지 본다.
- 커밋 메시지·PR 본문은 영어. 끝에 그 세션이 정한 attribution 줄을 붙인다. **모델 이름·ID는 커밋·PR·코드에 넣지 않는다.**
- **저작권**: 원작 곡·영상·레벨 파일·그림은 저장소에 커밋하지 않는다 (비교·시험은 임시 폴더에서만). 원작의 그림·아이콘·소리·폰트를 베끼지 않는다. 사용자 대신 맵을 내려받아 배포하지 않는다.
- 원작 내부 동작은 공개 모드 소스·위키·녹화 비교로 알아내고 **규칙과 숫자만** 우리 코드로 다시 짠다 (원작 코드 복사 금지). 쓴 자료: Overlayer(qwru0905), NoStopMod(Luxusio/ADOFAI-NoStopMod), DoMachinesDreamOfDeparture(kineticnapier — 원작 DLL 상수를 옮긴 시뮬레이터), AdofaiTweaks. 사용자 PC(Steam+ADOFAI)를 Remote Control로 연결하면 디컴파일러로 `Assembly-CSharp.dll`을 볼 수 있다고 안내해 둠 — 약관 주의, 아직 연결된 적 없음.
- 미리보기 서버를 끌 때 `pkill -f "vite preview"`를 쓰지 말 것 (다른 것까지 죽었다). 포트로 PID를 찾아 끈다: `ss -ltnp | grep :4175`.
- 아티팩트는 비공개로 둔다.
- 한 번 확정해 '다시 바꾸지 말 것'이라고 적힌 규칙(5절: 미드스핀 위치, 이벤트 지연 BPM)은 새 증거(원작 녹화 대조) 없이 바꾸지 않는다 — 두 번씩 뒤집었다가 되돌린 이력이 있다.

### 보고 형식 (사용자에게)
- 한국어, 짧게: 무엇을 바꿨는지(사용자 말로), 어떻게 확인했는지(테스트 수·브라우저·원작 녹화 대조), 한계·확인 못 한 것, PR 링크, 배포·아티팩트 링크.
- 사용자에게 받아야 할 것(캡처·파일·녹화)이 있으면 마지막에 구체적으로 부탁한다.

## 3. 명령

```bash
npm ci                 # 의존성 (새 컨테이너면 먼저)
npm run dev            # 개발 서버
npx vitest run         # 테스트 (현재 294개 통과)
npx tsc --noEmit -p .  # 타입 검사 (tests/tmp 같은 임시 테스트 파일이 있으면 node:fs 타입 때문에 실패 — 지울 것)
npm run build          # tsc + vite build → dist/
npx vite preview --port 4175 --strictPort   # 빌드 결과로 브라우저 시험 (백그라운드로)

# scripts/ — 시험 도구 (레벨 파일은 저장소 밖 경로로)
node scripts/single-file.mjs [출력 폴더]                       # 아티팩트용 한 파일 HTML → dist-single/orbit.html
node scripts/shot.mjs <레벨> <포트> <출력 접두사> <초>...       # 곡 시각마다 멈춰 스크린샷
node scripts/perf.mjs <레벨> <초> [CPU 배율=4] [포트] [prof]   # 8초 동안 fps·프레임 계산·그리기 ms (ORBIT_DPR=2 태블릿 배율, ORBIT_GFX=low 그래픽 품질)
# 공통: ORBIT_QUALITY=0 → 자동 화질 고정 (소프트웨어 GPU는 금방 단계가 내려가 전·후 비교가 어긋남)
node scripts/memory.mjs <레벨> [포트]                          # 폰 흉내로 탭 메모리 최고치
```

## 4. 구조

- `src/core/` — 게임 규칙 (DOM 없음, 단위 테스트 대상)
  - `types.ts` 레벨 형식(LevelData, Action 유니온), `level.ts` 검증(`validateLevel`, `FILTER_NAMES`, `ACTION_TYPES`)
  - `chart.ts` 레벨 → 타일 위치·박·시각 (`compileChart`, `orbiterAngle`, MultiPlanet 3행성 −60°, 홀드 길이 `holdLen`/`holdEnd`, 조건 연출 키 `condKey`), `math.ts` (`tilePositions`, `TILE_LEN = 100`)
  - `timeline.ts` 연출 상태(`VisualTimeline`: 카메라 축별 채널·필터 `filters` 맵(배경 층은 `bg:` 접두사)·장식·타일 오프셋(`offsetRanges`)·트랙 애니메이션 `tileAnimAt`·조건 연출 `trigger`)
  - `autochart.ts` 음원 → 자동 채보 (`songTempo`·`refineTempo` 템포, `planStyled` 길, `sectionMult` 구간 배율, `withEffects`), `songform.ts` 곡 구조(구간·세기 `analyzeForm`), `notepick.ts` 칠 소리 고르기(`pickNotes`: 난이도별 밀도·구간 레이어·반복 마디), `autofx.ts` 자동 연출(`autoEffects`)
  - `judge.ts` 판정 (`adofaiWindows` = 원작 각도 기준, `judgeError`, `OverloadTracker` = 과부하·멀티프레스 게이지), `stats.ts` 통계(정확도·절대정확도 `xAccuracy`·무적 모드 카운트·멀티프레스 수)
- `src/levels/` — `adofai.ts` 원작 `.adofai` → ORBIT 변환기(가장 큼, 원작 이벤트 대부분이 여기서 우리 액션으로 바뀜), `package.ts` zip/폴더 패키지·파일 찾기·여러 .adofai 중 고르기, `library.ts`/`store.ts` 저장
- `src/render/` — `stage.ts`(Pixi 앱, 레이어: backPlane[bg+backWorld] / worldWrap[world] / overlay, 필터 적용, 잔상, 화질 자동 조절 `adaptQuality`, 고주사율 60fps 고정 `adaptRate`), `track.ts`(타일, 스타일 orbit/standard/neon/basic/neonlight, 격자로 화면 근처 타일만), `planets.ts`(행성 2·3개), `decorations.ts`(장식·입자·가림막·텍스처 메모리 예산), `screenfx.ts`(화면 필터 셰이더(GLSL)·빛 번짐·충격파), `shapes.ts`(타일 모양)
- `src/game/` — `game.ts`(게임 루프·판정·실패/무적 모드·키 제한·과부하·멀티프레스·결과, `perfLine`/`diag`), `input.ts`(입력 이벤트 시각 그대로 보관), `settings.ts`
- `src/audio/` — `engine.ts`(재생·디코딩 `decodeBytes`), 효과음, `wav.ts`(WAV 직접 읽기), `device.ts`(오디오 기기별 오프셋)
- `src/ui/` — 화면들 (`select.ts` 레벨 선택: 자동 플레이·무적 모드, `play.ts` 플레이·결과 화면·프레임 표시·진행 정보 오버레이, `hitmeter.ts` 판정 계기판, `calibrate.ts` 보정, `offsetUi.ts`, `settings.ts`)
- `src/editor/` — 레벨 에디터 (`schema.ts` = 이벤트 입력 칸 정의 — 새 액션을 만들면 여기에도 넣어야 tsc가 통과)
- `src/online/` — Firebase 로그인·업로드·순위·설정 동기화. `src/diag.ts` — 탭 꺼짐 진단.
- `scripts/` — 시험·빌드 도구 (3절). `tests/` — Vitest.

## 5. 원작(ADOFAI) 동작 — 녹화 비교·자료로 확인한 것

새 원작 레벨 문제를 볼 때 먼저 참고할 것. (출처: 원작 녹화 프레임 비교, 공개 모드 소스 [Overlayer](https://github.com/qwru0905/Overlayer) `Overlayer/Tags/Hit.cs` 등, ADOFAI 위키)

### 판정 (`src/core/judge.ts` `adofaiWindows`)
- 각도 기준 (반 박 = 180°): 완벽 ±30°, 약간 빠름·느림 ±45°, 빠름·느림 ±60°, 그보다 빠르면 너무 빠름, 늦으면 놓침.
- 아주 빠른 곡의 최소 시간: PC 완벽 25ms·약간 30ms·빠름/느림 91(느슨)/65(보통)/40(엄격)ms, 모바일 50/70/90ms. 연습 속도로 나눔. 터치 기기(`pointer: coarse`)는 모바일 값.
- 절대정확도(X-Accuracy) = (완벽×100 + 약간×75 + 빠름/느림×40 + 너무 빠름×20 + 놓침×0) / 판정 수 × 0.9875^체크포인트 사용 횟수. 사용자의 원작 결과 화면 두 장(48.67%, 39.10%)과 정확히 일치.
- 판정 타이밍은 출발 타일의 BPM×속도 기준.
- **너무 빠름**: 판정 창보다 이른 입력은 얼마나 이르든 모두 너무 빠름 (원작 scrMisc.GetHitMargin이 TooEarly에서 시작).
- **시작 카운트다운(3·2·1) 중 입력은 무시** (#94, 사용자 요청): (재)시작·체크포인트 뒤 **첫 타격의 판정 창이 열리기 전** 누르기는 너무 빠름·과부하·멀티프레스·키 제한 어디에도 넣지 않는다 (`handleInput`: `cur === beginFloor`이고 너무 빠름이면 return). #88 뒤로 카운트다운 중 연타 세 번이면 시작도 전에 과부하로 실패했다. 원작 자료(공개 모드·시뮬레이터)에는 카운트다운 처리 근거를 못 찾음 — 원작 녹화로 다르면 고칠 것.
- **과부하** (`OverloadTracker`, 원작 scrFailBar.overloadCounter): 너무 빠름 한 번에 +0.5, 1박(지금 타일 BPM)마다 0.4 회복, 1을 **넘으면**(>) 실패 — 박 사이에 연달아 세 번이면 실패. 값 출처: 원작 DLL을 옮겨 적은 공개 시뮬레이터 [kineticnapier/DoMachinesDreamOfDeparture](https://github.com/kineticnapier/DoMachinesDreamOfDeparture) `src/dmdod/adofai/rules.py`. 
- **멀티프레스** (원작 입력 흐름: NoStopMod `InputFixerManager.cs`가 원작 Update를 옮겨 둔 것 + Overlayer `consecMultipressCounter > 5`): 한 프레임(우리: 한 번의 input.drain)에 들어온 누르기를 한 묶음으로 처리. 첫 키는 평소대로, 둘째부터는 다음 타일 판정 창 안이면 그대로 치고, 아니면 너무 빠름 대신 **멀티프레스**(과부하 없음). 한 프레임에 한 키만 누르면 연속 횟수 0. 연속 5번을 넘은 멀티프레스부터 멀티프레스 게이지 +0.35 (1박 0.2 회복, 6박 조용하면 0), 1을 넘으면 실패 '멀티프레스'. NoStopMod에서 홀드 각도 π(2×바퀴+1)도 확인 — 우리 홀드 길이 공식의 (2n+1)과 같음.

### 변환 규칙 (`src/levels/adofai.ts`)
- 확장 필터(CameraFilterPack)는 **속성값으로 세기**를 정한다 (Blur_Movie 반경 0 = 꺼짐, PlanetMars/Sepia/GrayScale/Rain의 Fade, 등). 값 0으로 "끄는" 이벤트가 많다.
- `plane: Background` 필터는 배경 층(배경 + 트랙 뒤 장식)에만.
- 필터 duration에 ease 적용.
- 음수 `angleOffset` = 그만큼 **먼저** 실행 (0으로 자르면 시작 플래시 순서가 뒤집혔다).
- MoveCamera에서 `relativeTo`가 비면 이전 기준을 이어 쓰고, 타일 기준이면 **이 이벤트의 타일**.
- AnimateTrack: 에디터는 꺼 둔 칸에도 `beatsAhead: 3`/`beatsBehind: 4` 기본값을 적어 둔다 → 해당 애니메이션(`trackAnimation`/`trackDisappearAnimation`)을 같이 바꿀 때만 박 수를 쓴다. **박 길이는 그 박 수를 정한 이벤트(또는 레벨 설정=0번 타일)의 BPM 기준** (#78). 타일마다의 BPM(예전)이면 빠른 구간에서 앞 타일이 거의 안 보였고, 곡 시작 BPM은 Phantigma에서 틀렸다. 검증: Phantigma 2:06 원작 22개·이 규칙 23개, ofnr 1:15 원작 약 40개·이 규칙 40개.
- MultiPlanet ThreePlanets: 매 타일 공전각 −60° (곧은 길 120°). 대회판 Phantigma 끝 시각이 일반판과 일치하는 것으로 검증.
- SetConditionalEvents + Kill 히트박스 → 판정 규칙(JudgeRule, 대회 규칙).
- SetConditionalEvents (일반): **같은 타일**에 있고 조건 칸 태그를 단 이벤트는 제자리에서 실행하지 않고 그 판정(완벽·약간·빠름/느림·너무 빠름·놓침·실패)이 나올 때만 실행 → `Conditional` 액션 + 연출의 `cond` 태그, `VisualTimeline.trigger`. ('NONE' = 빈 칸, 빈 조건 = 끄기)
- Hold 추가 바퀴 0 = 다음 타일까지 누르고 있다가 도착할 때 떼기 (`Hold.toNext`, 떼기가 다음 타일 판정).
- AutoPlayTiles → `AutoPlay` (그 구간 타일은 게임이 진행, 정확도에 안 넣음). SetPlanetRotation → `PlanetEase` (공전 곡선, 박 불변, easeParts·Mirror). SetHoldSound는 무시.
- AddObject: 타일 번호가 없으면 0번(빠뜨리면 통째로 사라짐). 트랙 스타일 Neon = 검은 속 + 색 테두리 (트랙 색으로 칠하면 큰 살구색 사각형이 됐다), Minimal/Basic = 단색, trackType Midspin = 짧은 뾰족한 모양. MoveDecorations `pivotOffset` → `pivot` (회전 중심 이동, 애니메이션).
- **미드스핀(999) 위치 (확정)**: 미드스핀 타일도 한 칸 나아가고(이전 방향의 반대), 다음 타일은 그 앞 타일 자리 (`tilePositions`에 미드스핀 예외 없음). 확정 근거: ofnr 8:20 '마법진'(미드스핀 뒤 14타일 묶음 17개)을 두 규칙으로 좌표를 그려 보면 이 규칙에서만 완벽한 대칭 눈꽃, Phantigma 길도 이 규칙에서 깔끔. '제자리' 규칙은 #74·#79에서 두 번 넣었다가 #77·#81에서 되돌림 — **다시 바꾸지 말 것**. 'a, 999, a' 줄은 원래 제자리에서 접히고, 맵이 PositionTrack 등으로 펼친다 (ofnr 3:18 확인). 사용자의 '미드스핀 맵 전부 깨짐' 보고(#77 직후)는 앞 타일이 안 보이던 문제(#78)였던 것으로 보인다.
- **아직 등장 전(AnimateTrack 등장 애니메이션 전)인 타일에 MoveTrack 불투명도가 걸리면 0에서 시작**해 목표값까지 서서히 나타난다 (`VisualTimeline.notYetShown`). 이미 보이는 타일은 지금 값에서 시작. 근거: Cardboard(The Limit Does Not Exist) 마지막 마법진 — 다음 마법진(128타일)을 96~128박 동안 20~25%로 옮기는데, 100%에서 시작하면 같은 자리에 마법진이 두 개 겹쳐 '이미 친 마법진이 남은' 것처럼 보였다(사용자 보고). ofnr 10446(다음 136타일 8박 동안 100%)도 이 규칙이면 튀어나오지 않고 서서히 나타남.
- PositionTrack → `TrackBase` (타일 원래 위치·기본 회전·크기·불투명도, MoveTrack은 이 값 기준). 이 타일만(justThisTile)이면 그 타일만, 아니면 위치는 뒤로 누적·나머지는 다음 변경까지 (ofnr 48~62번이 원작에서 끝까지 안 보이는 것으로 확인).
- Hide → 타일 아이콘·판정 글자 숨김. 월드 장식 lockScale은 **레벨 시작 줌** 기준 (ofnr 돌 고리 크기 원작과 일치).
- 장식·오브젝트 `relativeTo` RedPlanet/BluePlanet(GreenPlanet은 빨강으로) → `red`/`blue`: 그 행성을 따라다닌다 (#80, ofnr '시계' 장면 — 행성 덮개·두 번째 행성 쌍). 게임이 매 프레임 `deco.planetPos`를 넣는다.
- AddObject 타일 모양: 원작 `trackAngle`(180 곧게·90 직각·360 끝 막음)·`trackIcon`(토끼·달팽이·소용돌이·체크포인트)을 진짜 타일과 같은 모양 함수로 그린다 (`tileAngle`·`tileIcon`, SetObject로 바뀜). 예전엔 곧은 직사각형을 돌려 흉내 — '그냥 직사각형'. 검증: 원작 길 복사 오브젝트(ofnr rzbA)는 회전 = a[f-1], trackAngle = 180 − (a[f] − a[f-1]) — 이 공식으로 그리면 진짜 길과 똑같이 겹친다.
- 이벤트 지연(angleOffset)은 **이벤트 타일의 BPM**으로 센다 (도중에 BPM이 바뀌어도). 검증: ofnr 7:2x 효과음 이벤트가 타일 시각과 0ms로 일치(누적 박이면 9~23ms 어긋남), 시계 흰 행성이 10604번 타일에서 걷기 시작·걸음 간격 = 회전 8박, Phantigma 32.67박 같은 소수 지연. #80의 누적 박 규칙은 #82에서 되돌림 — **다시 바꾸지 말 것**.
- **ScaleRadius는 다음 타일까지의 간격도 바꾼다** (`Planets.spacing`, 타일 f→f+1 간격 = f에서의 반지름). 검증: ofnr 1:20 반지름 244% 고리·1:22 눈꽃이 원작처럼 띄엄띄엄, 제작자가 반지름 125%와 타일 크기 125%를 늘 짝지어 씀. ORBIT 자체 레벨의 Planets.radius(에디터)는 간격을 안 바꾼다.
- **Hold 타일 길이** = 0.6 × (2 × 추가 바퀴 + 1) × distanceMultiplier/100 칸 (`Hold.length`): 다음 타일까지 그만큼 더 멀고, 홀드 막대는 **실제 다음 타일 쪽**(PositionTrack으로 옮겨도)으로 뻗으며, 누르는 동안 축 행성이 그 위를 미끄러진다 (`ChartTile.holdEnd`). 근거: ofnr 1:51(1770, 1바퀴·100%, 막대 길이 원작과 일치)·7:2x(10116, 0바퀴·500% → 네온 묶음과 흰 행성 위치 일치). 미드스핀 타일의 홀드도 같은 규칙 (ofnr 3:18 — 3440번 등 0바퀴·100%, 예전엔 무시해 D자 줄 간격이 넓었다). 원작 녹화의 무지개 고리는 맵 타일이 아니라(그 타일은 크기 0) 플레이어 설정 효과로 보임.
- RepeatEvents `Floor` 방식 = **다음 floorCount개 타일에서 한 번씩** (repetitions·interval은 Beat 방식 전용). ofnr 7:21 '지나간 타일 숨기기'(floorCount 9)로 확인.
- 불투명도 100% 초과(MoveDecorations·MoveTrack, 최대 2000%) = 검은 바탕에 색을 그만큼 곱한 것처럼 하얗게 타오름 (ofnr 7:21 네온 묶음 1200%→100%).
- MoveCamera position의 빈 축(null)은 그 축을 그대로 두고, 그 축의 진행 중인 이동도 계속된다 (ofnr 10582: y만 바꾸는 이벤트가 x 이동을 끊어 마법진이 치우쳤다). **MoveDecorations도 같다** (#117, Sonder 꼭짓점).
- 1% 미만의 BPM 변화에는 속도 아이콘을 그리지 않는다 (ofnr 1:20 고리).
- **음수 카메라 줌** = 그 절댓값 배율 + 화면 180° 뒤집기 (#120, linear ring 끝 −300%).
- 원작 녹화 배율 주의: 원작은 플레이어의 에디터 줌(userSizeMultiplier)이 플레이에도 적용되고, 사용자 녹화는 폰으로 유튜브를 찍어 파일마다 확대가 다르다 → 같은 녹화 안의 상대 크기로만 비교 (ofnr 7:2x는 우리 화면을 1.47배 키워 겹치면 맞음).
- 원작 녹화 HUD 아래 숫자 줄은 판정 개수(너무 빠름·빠름·약간 빠름·완벽·약간 느림·느림·너무 느림·놓침…) — 원작은 **미드스핀도 판정 하나로 센다**. 이걸 더하면 ofnr 타이밍은 원작과 1초 안으로 일치.
- 확장자 없는 장식 그림 이름('============= ACT 0' 같은 구분용)은 그림 없음. AddObject 타일도 8자리 색 알파·trackOpacity 반영.
- 트랙 스타일 NeonLight는 별도 모양(밝은 속 + 흰 테두리).
- JSON에 쉼표가 빠진 .adofai도 읽는다 (선형 시간 관대한 파서).
- zip 안에 .adofai가 여러 개면 묶인 그림을 가장 많이 쓰는 파일 → 이벤트 수 순으로 고른다 (에디터에서 바꿀 수 있음).

- KeyLimiter → `KeyLimit` (게임 규칙): 그 타일부터 처음 누른 limit개 키만 인정(터치·마우스는 한 키). exceedBehaviour Ignore = 무시, Kill 계열 = 실패('맵 키 제한'), 이벤트 = targetTag 조건 연출 실행(runEventBehaviour Once면 한 번). enabled false·limit 0 = 끄기. QuomodocunquizE는 16개·무시.
- 확장 필터 추가 (QuomodocunquizE): TV_WideScreenHV(위아래+좌우), Film_Grain(Value/10000), TV_LED·TV_ARCADE(_2)·TV_80·Blizzard(Fade), Noise_TV/_2/_3(Fade — Fade 1은 거의 안 보임), Blur_BlurHole(AlphaBlur %), Distortion_ShockWave(새 셰이더 `Shock`: 위치에서 둥근 굴절 고리가 계속 퍼짐), FX_Plasma, Vision_Drost(세기 0 = 없음). 레거시 SetFilter LightWater → Waves, OilPaint → Posterize.

### 장식·화면 (`src/render/`)
- 입자에 그림을 정했는데 그 그림이 없으면(.adofai만 불러옴·불러오는 중) 입자를 내지 않는다 — 흰 사각형으로 대신 그리면 화면이 하얗게 덮였다 (QuomodocunquizE).
- 가림막은 **깊이 범위**가 있으면(원작 useMaskingDepth) 그 범위 안 깊이의 가려질 장식에만 건다 (#128).
- 가림막(mask)은 **알파 채널**로 (빨강 채널이면 검게 칠한 가림막이 없어진 것처럼 돼 화면이 까매졌다 — BIKE).
- parallaxOffset은 비율을 곱하지 않고 그대로 더한다. parallax 위치는 장식 자신의 자리 기준.
- 장식 `tile`은 크기는 그대로 두고 그 안에 그림을 반복 (TilingSprite tileScale = 1/tile).
- 장식·배경 그림 텍스처는 밉맵을 만든다 (#119, 작게 보일 때 깨짐 방지). 원작 imageSmoothing 끔 그림은 nearest + 원본 크기 그대로.
- 카메라에 붙은 장식은 카메라 줌에 따라 위치·크기가 함께 바뀌어 화면에 고정, `lockScale`이면 반대로 월드 크기 유지. 월드 장식은 `lockScale`일 때만 화면 크기 유지.
- 입자 크기는 그림 픽셀 수와 무관한 길이 (1 = 타일 하나, 긴 변 기준).
- HallOfMirrors(잔상)는 배경 그림·영상이 있으면 쌓지 않는다 (원작은 배경이 매 프레임 다시 덮음). 잔상 중에도 장식은 매 프레임 원래 순서(배경 층 → 트랙 층)로 다시 그려 불투명 장식이 그 자리 잔상을 덮는다 (#110).
- Bloom: 문턱이 0보다 크면 화면 전체(배경 포함)에 걸고, 문턱 0이면 트랙 층에만(+레벨별 `settings.glow` 배율).
- 레거시 SetFilter Sharpen은 대비가 아니라 윤곽 선명화 (큰 값에서 화면이 까매졌다).
- **장식·배경 그림은 시작 전에 전부 미리 올린다** (#96, 원작처럼 — `DecorationView.preload`, `Stage.loadBackground`). 불러오는 동안 '그림 불러오는 중… n / N' 표시. 크기는 파일 머리말에서 먼저 읽고(`src/render/imagesize.ts`), 전부 원본(최대 MAX_TEX)이 예산의 85% 안이면 원본 그대로, 넘치면 **긴 변 상한**(cap)을 정해 큰 그림만 줄여 예산 60% 안의 '기본판'으로 올린다. 기본판은 끝까지 내리지 않고, 시간이 지났다고 내리지도 않는다(미리 올린 레벨은 `sweep` 안 함). 화면에서 크게 보이면 `upgrade`가 원본에서 크게 다시 올리고, 예산이 차면 `evict`가 크게 올린 것만 **기본판으로 되돌린다**. 줄여 그린 캔버스는 GPU에 올린 뒤 비운다(메모리 두 배 방지). 배경 그림은 주소별로 캐시해 바뀔 때 바로 바뀌고(예전: 바뀔 때마다 새로 불러와 비었다가 뜨고, 예전 텍스처를 안 내려 그래픽 메모리가 쌓였다) 레벨이 끝나면 `clearBackgrounds`. 사용자 보고 '거의 모든 원작 맵이 처음부터 이상, 갈수록 더, 그림이 늦게 뜨거나 흐림'의 원인으로 본 것 — 예전엔 그림을 처음 보일 때 불러오고(늦게 뜸), 화면 크기만큼만 올리고(다가가면 흐림), 폰은 4초 안 보이면 내렸다(다시 늦게 뜸). 시험 레벨(3000px 그림 24장): 예전 빌드는 보여야 할 그림이 최대 14~16장 비었고, 새 빌드는 0장.
- 장식 텍스처 (미리 올리지 않을 때·크게 다시 올릴 때): **화면에 보이는 크기만큼만** 올리고 커지면 원본에서 다시 올림. 메모리 예산 PC 768MB / 폰 256MB (기기 메모리 6GB 이상 태블릿·폰은 384MB·최대 4096px), 넘치면 안 보이는 것부터 내림. 그래픽 메모리가 넘치면 WebGL이 꺼져 타일까지 사라진다 (Phantigma: 그림 142장, 7억 화소). 꺼진 기기는 `localStorage orbit.lowgpu=<시각>`으로 **사흘만** 기억해 작게 올림 (`src/render/gpu.ts`; 예전 형식 '1'은 무시 — 영영 흐리게 보였다).
- 다시 크게 올리기(`DecorationView.upgrade`): 지금 보이는 그림 중 **가장 많이 확대된 것부터 동시에 2~3장**, 120ms마다. 예산이 차 있으면 안 보이는 그림을 내려 자리를 만들고, 그래도 없으면 3초 미룸. (예전: 0.4초에 한 장, 예산 95%면 건너뜀 → Phantigma 115초처럼 카메라가 빠르게 다가가면 작은 그림을 늘린 뭉개진 덩어리가 오래 보였다 — 사용자 태블릿 녹화.)
- **선명함 규칙**: 필터가 걸린 층은 늘 화면 해상도로 그린다 (`Stage.applyRes` = 'inherit'). 예전 자동 화질은 필터 해상도를 낮춰, 빛 번짐이 걸린 트랙 층의 **타일까지 흐려졌다**. 대신 흐림·빛 번짐의 **흐림 단계만** 낮은 해상도로: 빛 번짐 추출·좁은 흐림 1/2, 넓은 빛무리 1/4 (자동 화질 1단계면 1/4·1/8), 화면 흐림(Blur)은 세기 4px 이상일 때 1/2 (`screenfx.ts` `aligned()` = `TexturePool.getAlignedTexture`, `SoftBlurFilter`). 빛 모양은 같고 그리는 양은 약 1/4.
- 자동 화질 단계 (`Stage.adaptQuality`, 자동은 2단계까지만 — #129): 0 그대로 → 1 흐림 계산 1/4 (필터 있을 때, 25ms 넘게 2초) → 2 화면 해상도 1.5배 → 3 1배 (30ms 넘게 3초). 약 55fps 이상(평균 프레임 간격 18ms 미만)이 12초 이어지면 한 단계 되돌림 (되돌린 뒤 20초 안에 다시 느려지면 기다림 2배, 최대 2분). 시험용 `window.__orbitQuality = 0~3`으로 고정 (스크립트는 `ORBIT_QUALITY=0`).
- 뒤 버퍼(`useBackBuffer`, 매 프레임 화면을 한 번 더 옮겨 그림)는 섞기 모드(Overlay·SoftLight·Difference) 장식이 있는 레벨에서만 켠다 (`Stage.setBackBuffer`, 게임 시작 시). Phantigma·QuomodocunquizE는 켜짐, ofnr은 꺼짐.

## 6. 시험·비교 방법

- 브라우저 자동 시험: Playwright. 클라우드 컨테이너에는 전역 설치(`/opt/node22/lib/node_modules/playwright`)가 있고 `scripts/lib.mjs`가 찾아 쓴다. Chromium은 `--use-gl=swiftshader --enable-unsafe-swiftshader` (소프트웨어 GPU — **그리기 속도는 실제 기기와 다르다**).
- 게임이 열어 둔 시험용 전역:
  - `window.__orbitFreezeAt = 초` → 그 곡 시각에서 화면 멈춤, `window.__orbitSongTime` 현재 곡 시각
  - `window.__orbitStartAt = 초` → 플레이를 그 곡 시각의 타일부터 시작 (긴 곡을 처음부터 틀지 않고 비교)
  - `window.__orbitStats` 이번 프레임 필터·보이는 타일·장식 수·`frameMs`(계산)·`renderMs`(그리기)·장식 텍스처 MB·화질 단계. `window.__orbitTileIds = true`면 보이는 타일 번호 목록도.
  - `window.__orbitHide = new Set([그림 이름 또는 태그…])` 장식 숨기기 (어느 장식이 화면을 덮는지 찾기), `window.__orbitStage` 스테이지
  - 주소에 `?debug` → 플레이 중 진단 상자. 설정 '프레임 표시' → fps·계산·그리기 ms.
- 흐름 (`scripts/lib.mjs` `openAndPlay`): 시작 → 레벨 불러오기(zip) → 경고 모달 확인 → `label:has-text("자동 플레이") input` 체크 → StartAt/FreezeAt → 플레이.
- 원작 녹화와 맞추기: 녹화 HUD의 진행률(Progress %)이나 판정 카운터로 타일 → 곡 시각을 구해 같은 시각끼리 나란히 붙여 비교 (ffmpeg hstack/vstack). 녹화마다 확대가 달라 상대 크기로만 비교 (5절).
- ofnr 원작 녹화 14개의 곡 시각: 영상 2초 지점 = 0:07, 0:52, 1:35, 2:22, 3:08, 3:53, 4:40, 5:22, 5:42, 6:25, 7:11, 7:55, 8:37, 9:25.
- 바꾸기 전·후 비교: `git worktree add <임시 폴더> origin/main` → 거기서 `npm ci && npm run build && npx vite preview --port 4176` → 같은 스크립트를 두 포트로 돌린다.
- 원작 레벨·녹화는 저장소 밖 임시 폴더에만 두고 커밋하지 말 것.
- 한 파일 빌드: `scripts/single-file.mjs` (vite `inlineDynamicImports`, `assetsInlineLimit` 크게, `cssCodeSplit:false` → JS·CSS를 `index.html`에 넣음). 문자열 치환은 **함수형 replace**로 (`$'` 같은 패턴이 JS에 있어 깨졌다), `</script`는 `<\/script`로. 크기 약 1.8MB.

## 7. 제작 과정 (PR 요약, 최근 → 과거)

**원작 레벨 재현 · 원작 규칙 (#71~#128)**
- #165 **PGU 난이도를 '초당 타일'로** (사용자: QuomodocunquizE(TUF U14~16) 곡으로 만든 U20이 P15쯤 — 보낸 자동 채보 1461타일·초당 7, 원작 6441타일·초당 31). TUF API(`/v2/database/levels?pguRange=U15,U15`·`/levels/{id}`의 tilecount·levelLengthInMs)로 단계마다 약 40개(약 1000개) '타일 ÷ 곡 길이' 중앙값: P1 1.2·P5 3.7·P10 5.3·P15 8.2·P20 10.8·G5 12.5·G10 14.8·G15 15.4·G20 16.4·U5 20·U10 22.6·U14 24.9·U15 31.3 — 예전 자동 채보는 P15부터 전 단계가 사람 맵보다 쉬웠고(P15 4.4·U20 10) U5~U20이 거의 같았다. 원인: '한 박 개수'(npb)+16분까지만, 그리고 `levelFromHits`가 바탕 난이도의 박 단위 최소 간격(보통 0.5·어려움 0.25박)으로 고른 소리를 버림. → `PGU_ANCHORS` = [pgu, 초당 타일, 최소 간격(초), 공전 상한], `PickConfig.tps`: `pickNotes`가 고른 수를 보고 한 박 목표·채우기 문턱(`fill`, 최저 0.12)을 바꿔 최대 7번 다시 골라 목표에 맞춤(`pickOnce`). 박 분할 div: P8부터 16분, G1부터 32분·6연음(8), U5부터 12연음(12, `gridKind`는 1/12 단위 셋잇단 자리 = T, 6·12연음 결은 섞임 검사 안 함). PGU는 박 단위 하한 대신 초 단위 최소 간격만(`minBeats` 1/13). 속도 배율에 12배(`SPEED_MULTS`) — 12연음 연타가 120° 삼각형으로 말려 겹쳤다. 겹침이 많으면(타일의 0.3%·4개 넘게) 공전 상한 ×1.4·×2·×0.75, P1·P5는 빈칸 1.5박까지로 다시 짜서 덜 겹치는 쪽. 26곡 결과(초당 타일 중앙값): P1 1.8·P5 3.2·P10 5.2·P15 7.9·P20 10.1·G1 11.5·G5 12.6·G10 14.2·G15 15.9·G20 18·U1 17.4·U5 20.6·U10 22.4·U15 28.7·U20 30.3. 동타로 밀도 채우기(사람 U 맵은 간격의 약 30%가 0 근처)는 시도했으나 지금 길 짜기와 안 맞아 겹침이 커서 뺌. 한계: U20은 곧은 줄·120° 연타 위주, 곡 템포를 반으로 잡으면(쿼모도 160) 더 촘촘히 못 감. 테스트 1개(tps 2·4·7 ±25%). 시험 도구 scratchpad `tmptests/dens.test.ts`(곡×단계 초당 타일·겹침·각도), TUF 자료 `pmaps/pgu/`·`pmaps/det/`.
- #164 **P10~G7에도 셋잇단 조금** (사용자 질문 'P에도 셋잇단 자주 나오지 않나' → 사용자가 드라이브에 넣은 원작 맵 8개를 TUF(api.tuforums.com — Default 환경에 허용 추가)에서 찾아 레벨 확인. TUF 타일 수 = 미드스핀 뺀 타일 수로 8개 모두 정확히 일치: Lost Aria P7·Backyard P8·Amulet P11·Schlachtfeld P15·Tomori P16·First Town P17·Vivid P18·Curtain Call P19 → 셋잇단 간격 0~1.9%, 대개 2/3박 간격). `PickConfig.tripletRate`(P10~G7 = 0.02, `pguConfig`: triplets g ≥ 10): 셋잇단은 ① 2박에 걸친 2/3박 간격 묶음(정박·2/3·4/3박에 소리, 반박·1.5박엔 없음) ② 정박·1/3·2/3박이 다 있고 16분·반박 자리엔 없는 박(1/3박이 최소 간격 이상일 때)만, 친 타일 대비 상한(`tripBudget`), 상한을 넘으면 셋잇단 든 반복 마디는 베끼지 않음, 당김음 덧붙이기는 셋잇단 자리 제외, 격자 맞추기는 16분 자리에 더 가까운 소리를 1/3로 끌지 않음. 26곡: 셋잇단 간격 P10 0.44%·P15 0.61%·P20 0.70%·G5 1.23%(예전 0%), G8부터는 그대로. 테스트 1개(셋잇단 마디가 섞인 합성 곡).
- #163 **자동 채보 4차 — PGU 난이도·공전 없애기·속도 아이콘 줄이기·마법진** (사용자: 난이도를 쉬움~원곡 대신 P·G·U 1·5·10·15·20 15단계로 / 필요 없는 공전 구간 / 각도로 해야 할 곳을 토끼·달팽이로 넘겨 가독성 떨어짐 / 마법진 / 구색 맞게). ① **PGU 난이도**: `AutoOptions.pgu`(1~60) → `pguConfig`(`PGU_ANCHORS` 보간: 한 박 목표 0.6(P1)~5.0(U20), 최소 간격 0.34~0.05초, 공전 상한 220~840 BPM, P18부터 16분·G8부터 셋잇단, 바탕 난이도 easy~master는 격자·꾸미기 수준용), 만든 레벨 `meta.pgu`도 채움. 화면: 레벨 선택 '음원으로 레벨 만들기' = `pguChoiceBox`(P·G·U 세 줄 × 5칸, PGU 색), 에디터 음악 탭 고르기도 P1~U20(`orbit.editor.autoPgu`, 기본 P15). '원곡 그대로'는 화면에서 뺌(코드는 남김, `difficulty: 'full'`). P1·P5는 2박까지 비워 둠(`maxGapBeats`) ② **공전(Pause) 0**: 홀드(긴 홀드는 Pause를 같이 넣었다)를 자동 채보에서 뺌, 배율 고르기의 Pause 비용 8→200, 2박(360°) 머리핀 비용 5→25(`HAIRPIN_COST`) ③ **속도 아이콘 줄이기**: 구간 배율(1.5배 토끼·0.75배 달팽이로 길을 꺾던 #153 `sectionMult`)을 안 씀, 속도 변경 비용 12→30(`SPEED_CHANGE_COST`), 90° 타일이 이어지면 비용(`STAIR_COST` 1.5 — 길면 한 번 속도를 올려 곧게). **레벨 기준 배율** `chooseBaseMult`(0.5·1·2배 — 레벨 시작 BPM 자체라 아이콘 없음): 곧은 줄 40% 안팎·45°보다 뾰족한 타일·2박 머리핀이 적은 쪽. 2배면 0.5배(곡 템포)로 돌아갈 수 있게 하고 배율 고르기 모드로. 두 방식 중 고를 때 겹침 + 곧은 줄 비율이 40%에서 먼 만큼(×40) ④ **마법진** `magicLoops`: 같은 간격이 한 바퀴 넘게 이어지고 반 마디에서 시작하는 곳을 정다각형으로 한두 바퀴(1/3박 세모·1/2 네모·2/3 육각·3/4 팔각), 꾸미기 수준 2(P20·어려움)~4, 110타일에 하나·8마디 간격. `planPath` `loops`: 그 타일은 트윌·겹침 검사 안 함, 겹침 셈에서 제외(`chains`). 결과(R, 극한쪽): Pause 27→0, 속도 변경 G5 18·G15 8·U5 124·U15 30, 마법진 U5 5개·U15 9개. 26곡(난이도 이름, 마법진 빼고): 겹침 곡당 0.1~12, Pause 0, 속도 변경 100타일당 0~6. 브라우저: PGU 고르기 창 → G5 → 카드에 G5, 에디터 고르기 P1~U20. 테스트: autostyle은 마법진 끄고 겹침 비교(`setLoops`), 원곡 그대로(꾸미기 5)는 예전 비용 그대로. 한계: 1박만 있는 빠른 곡의 P10은 거의 곧은 줄, U단계는 16분·반박이 자주 바뀌는 곡에서 속도 변경이 여전히 100타일당 10개 넘음, 긴 16분 연타의 곧은 줄이 멀리 갔다 돌아와 가로지르는 곡이 있음(m24 등).
- #162 **자동 채보 3차 — 길 모양·박자 결** (사용자 태블릿 캡처 3장 '맵 개별로임' + 같은 곡 비교 zip: 자동 채보 lost(2) vs 사람 맵 R(Plum - R, KanoKaz & NumbEr07)). 사람 맵 26개를 길 그림으로 그려 보니 **길 전체가 한 방향으로 흐르는 강줄기**(그 위에서 작은 모양을 만들고 다시 돌아옴)인데, 자동은 제멋대로 돌아다니며 뭉치고(겹침 피하느라 더 꼬임) 90° 계단만 가득. R 대조: 사람 간격 16분 41%·반박 26%·1박 24%, 셋잇단 2%, 곧게 40%, 트윌 11%, Pause 0 / 자동(lost2) 반박 30%·1박 6%·5/12박 같은 섞인 간격, 트윌 184·Pause 27. ① **큰 방향** (`planPath` `goal`·`goalWeight`, `STYLE_SWAY` = 오른쪽 0°에서 8마디마다 ±45° 안으로 기울임): 방향에서 벗어날수록 비용(3×(1−cos)), 뒤로 곧은 연타가 이어지면 그 길이만큼 무겁게, 트윌 비용 4(`TWIRL_C`, 큰 방향이 있을 때만). 예전 배치기(`layoutBeats`)도 비어 있으면 큰 방향 쪽으로. 꾸민 길이 겹침이 조금(0.3%) 늘어도 큰 방향 쪽을 씀, 대체 방식은 트윌이 1.5배 넘게 늘면 안 씀 ② **박자 결** (`pickNotes`): 소리마다 따로 고르지 않고 **박마다 한 가지 단위**(2박·1박·반박·셋잇단·16분)를 정해 그 자리를 침 — 따라가는 레이어(또는 그 대역 중앙값 0.75배 넘는 소리)가 있는 자리만이라 쉼표가 생김, 16분이 60% 넘게 차면 빈 자리도 채워 연타, 앞 박과 같은 단위면 문턱 −0.15. 밀도는 반 마디 세기 순위(앞뒤 2마디 섞음, 같은 값은 0.5)로 npb×(0.4~1.2) — 조용한 곳 1박, 센 곳 16분. 셋잇단은 1/3·2/3 둘 다 있고 1/4·3/4엔 소리가 없을 때만, 한 박 안에서 셋잇단·16분 섞지 않음. 반복 마디는 더 많이 잡은 쪽을 기준으로 ③ 반 바퀴(90°) 타일 비용 1.4→0.6(`HALF_TURN_COST`) — 거의 모든 반박을 속도를 올려 곧게 펴서 곧은 줄만 길었다. 구간 배율로 2바퀴 넘는 타일은 1배(Pause 방지). 결과 — R(극한): 간격 16분 54%·반박 22%·1박 7%, 곧게 35%, 트윌 242/974. 26곡 평가: 정밀도 쉬움~극한 75·77·75·72·69%(#160 75·75·68·63·62), 재현율 28~63%, 겹침 곡당 0.1~6(극한 17→6), 곧게 28~37%, 트윌 15~28%. 한계: 아주 긴 16분 연타는 수백 타일 곧은 줄(m3), 어려움 일부 곡은 여전히 뭉침(m14), 사람이 고르는 '센 곳'(R 마지막 16분 연타 114타일/10초)과 다를 수 있음. 시험 도구(저장소 밖 scratchpad `tmptests/`): `overview.test.ts`(여러 곡×난이도 길 그림·각도 통계), `human.test.ts`(사람 맵 길 그림), `cmp2.test.ts`(같은 곡 사람/자동 간격·각도·10초당 밀도·타격 줄).
- #161 게임 중 키보드 단축키 막기 (사용자: 키보드를 치다 자꾸 뭐가 눌림 → 게임 중엔 Esc만): `InputCollector`(게임·플레이테스트 동안 붙음)가 Esc 말고 **모든 키**의 브라우저 동작을 막음(예전엔 Ctrl·Alt·Meta 조합과 F키는 통과 — F5·Ctrl+R 새로고침, Ctrl+± 확대, Ctrl+F, F1, Alt 메뉴가 눌렸다), keyup도(Alt 떼기), 오른쪽 클릭 메뉴·Ctrl+휠 확대도. 전체 화면이면 Keyboard Lock(`navigator.keyboard.lock`, 크롬 계열)으로 Ctrl+W·Alt+Tab·윈도우 키까지 게임 입력으로(전체 화면 나가기는 Esc 길게). 결과 화면은 뜬 뒤 1초 동안 키 무시(치던 키가 바로 재시도·나가기로 눌리지 않게). 일시정지 중에도 그대로(텍스트 칸 입력은 예외). 브라우저: 플레이 중 F5·Ctrl+R·Ctrl+=·F1·Alt·Ctrl+F·Tab → 새로고침 없이 계속, Esc → 일시정지.
- #160 **자동 채보 2차** (사용자: '난이도가 너무 쉬움·채보가 맘에 안 듦' → 제안 3개 수용 + '길 너무 단조로움'). 드라이브 사람 맵 26개 대조(간격 중앙값 1/4박, 1분당 타일 중앙값 약 500, 중·고음을 상대적으로 더 많이 침, 센 소리의 약 70%를 침): ① **칠 소리 고르기** `src/core/notepick.ts` `pickNotes` — 난이도마다 '한 박에 몇 개'(`PICK_CFG` npb: 쉬움 0.9·보통 1.5·어려움 2.1(16분)·매우 어려움 3.0(셋잇단)·극한 3.8, 최소 간격 0.26·0.17·0.1·0.085·0.065초)를 구간 종류(드랍 1.3배·쉼 0.5배 등)·마디 세기로 늘리고 줄임 — 곡 세기 차이가 작으면(마디 소리 합 하위/상위 20% 비) 이 배율을 약하게. 구간마다 가장 바쁘고 규칙적인 대역(레이어)을 따라가고, 또렷한 소리(구간 상위 10%의 절반 넘게)는 먼저(목표 1.2배까지), 구간 큰 소리의 28%(매우 어려움·극한 21%) 아래와 같은 대역 120ms 안 잔향은 안 침. 쉬움은 정박 가중이 큼. **반복 마디**(마디 지문 코사인 0.93 넘게, 32마디 안, 드랍 여부 같음)는 앞 채보를 그대로 ② **길**: 난이도별 공전 BPM 상한(`MAX_SPIN_BPM` 250~720 — 16분 연타가 곧은 줄이 되게), 반박이 많으면 배율 고르기 켬/끔 둘 다 짜서 덜 겹치는 쪽, 겹침이 많으면 반대 방식도, `planPath`는 U턴 피함, 속도 변경 비용 12·Pause 8. 평가(26곡, 사람 타일 30ms 안): 1분당 타일 쉬움 139·보통 181·어려움 243·매우 어려움 334·극한 379(예전 보통 약 160), 정밀도 67~77%, 재현율 27~62%(예전 13~20%), 겹침(동타 묶음 빼고) 곡당 0.1~11. 테스트: 킥 곡 테스트를 새 기준(최소 간격·'1박보다 짧은 간격' 비율)으로, `tests/notepick.test.ts` 2개(난이도별 밀도·잔향 제외·반복 마디 같은 채보). 한계: 템포를 잘못 잡는 곡(m5·m7 정밀도 25~50%)은 그대로, 사람 맵보다 속도 변경이 많음.
- #159 실리룸 zip이 #158 뒤 **열리긴 했지만 '플레이 준비'에서 탭이 꺼짐** (사용자 진단 창 캡처 두 번: 그때 메모리 658·626MB). 압축 풀고 여러 개 고르기는 안드로이드 선택 창이 500개까지라 안 됨(파일 약 880개). 원인: 그림 약 880장의 바이트(약 490MB)를 전부 탭(JS 힙)에 들고, 그 위에 그림을 올리느라 넘침. → **큰 묶음(고른 파일 합계 150MB 넘게, `BIG_SET`)은 그림도 Blob으로**(`filesFromList`의 `keep`), files엔 크기 읽기용 머리말만(JPEG 64KB·그 밖 4KB) — `imageSize`·누락 그림 검사·원작 레벨 고르기는 머리말로 그대로, `fileUrl`은 **Blob을 먼저**(이름이 blobs에 있으면 그게 진짜 내용). `exportZip`·온라인 올리기(`referencedFiles`)는 Blob 파일을 넣지 않음(머리말만 들어가면 깨진 그림) — 에디터 zip 내보내기 때 '큰 파일 n개는 빠졌어요' 토스트, 올리기 '큰 파일 빼고' 목록은 5개 + '외 n개'. 측정(Pixel 7 흉내, Sonder .adofai + 1400px 그림 172장 445MB zip): 렌더러 최고 999→573MB(바이트가 브라우저 프로세스 Blob 저장소로 — 157→543MB), 전·후 화면 같음. 테스트 1개(BIG_SET를 낮춰 머리말·Blob·imageSize·누락 검사·내보내기 확인). 실제 실리룸으로는 확인 못 함.
- #158 #157 뒤 실리룸 zip이 '파일 읽기가 30초 동안 멈췄어요 (위치 0MB)' (사용자 캡처): 순서대로 읽기의 **첫 조각**도 30초 안에 안 왔다 — #156에선 첫 읽기(끝 부분)는 됐으니 멈춘 게 아니라 태블릿에서 이 파일 읽기 시작이 그만큼 느린 것으로 봄. 30초 감시가 오히려 막았다 → 3분(`READ_STALL_MS`)으로, 진행 표시에 경과 시간 'OO.zip 여는 중… 120 / 493MB (35초)'(1초마다), 그래도 멈추면 오류 창에 대안('내 파일' 앱에서 압축 풀기 → 풀린 .adofai·음원·그림을 여러 개 골라 불러오기 — 두 불러오기 버튼 모두 여러 개 선택됨). 실제 태블릿에서 몇 초 걸리는지 확인 필요.
- #157 실리룸 zip이 #156 뒤에도 '파일 읽기가 30초 동안 멈췄어요 (위치 470MB)' (사용자 캡처): zip 목차는 파일 끝에 있는데, **안드로이드 크롬은 고른 파일의 뒤쪽 조각을 바로 읽지 못하고 앞에서부터 훑는 듯** — 끝(470MB)을 읽는 데 30초 넘게 걸렸다. → `readZip`을 **처음부터 끝까지 한 번만 순서대로 읽는 스트림 방식**으로(`blob.stream()` + fflate `Unzip`/`UnzipInflate`, 항목 머리말을 따라감, 큰 동영상·안의 zip은 32MB마다 Blob으로 넘김, 청크 읽기 30초 멈춤 감시), 이 방식으로 못 푸는 zip만 예전 목차 방식(`readZipRandom`). 진행 표시는 'OO.zip 여는 중… 120 / 493MB'. 한계: 스트림 방식에선 압축 안 한 큰 동영상도 파일 조각이 아니라 Blob으로 복사돼 크롬 브라우저 프로세스 메모리를 씀(440MB 동영상 zip: 렌더러 최고 313MB·브라우저 520MB, 예전 목차 방식은 렌더러 285·브라우저 101). 테스트 1개(slice·통째로 읽기를 막은 Blob으로도 풀림), 브라우저: 안의 zip 385MB 714MB·동영상 zip 재생·영상 시각 일치.
- #156 실리룸 zip(493MB)을 #154 뒤에도 에디터에서 고르면 '아무 반응 없음', 다시 고르려 하면 '파일 선택 창이 안 열렸나요?' 안내 (사용자 캡처): 읽는 동안 화면에 아무 표시가 없었고(첫 읽기가 끝나지 않은 채 다음 선택 창도 안 열림), 항목마다 조각을 따로 읽어(그림 수천 장이면 수천 번 — 안드로이드는 조각 읽기가 느림) 오래 걸렸다. → `readZip`이 항목을 위치 순으로 32MB 창에 이어 읽어 그 안에서 자름(창보다 큰 항목만 따로), 조각 읽기가 30초 넘게 안 끝나면 `ZipStallError`로 오류 창(멈춘 위치 MB), 진행 알림(`ZipProgress` → `filesFromList(list, onProgress)` → 에디터·레벨 선택의 `statusToast` 'OO.zip 여는 중… n / N'). **zip 안의 zip**: 바깥에 레벨 파일이 없으면 안의 zip(Blob으로 둠, 압축 안 한 항목이면 파일 조각 그대로)을 2단계까지 열기 — 맵을 폴더째 zip으로 한 번 더 싸서 배포한 경우(예전엔 레벨 선택 '레벨 파일을 찾을 수 없습니다', 에디터는 그림만 더함). 시험: 바깥 zip(압축 안 함) 안에 그림 2500장(385MB)+.adofai를 넣은 zip — 예전 빌드 '레벨 파일 없음', 새 빌드 진행 표시 후 5.9초에 열림(Pixel 7 흉내, 렌더러 최고 820MB — 그림 바이트 자체). 테스트 1개(안의 zip·진행 알림 301개). 실제 실리룸 zip 내용은 못 봄(드라이브 10MB 제한).
- #155 에디터 **'자동 → 연출만 꾸미기'** (사용자: 곡으로 채보 만들기는 나중에 더 손보고, 연출만 꾸며 주는 기능): 타일·박자 이벤트는 그대로 두고 음원의 곡 구조(#153 `analyzeForm`)에 맞춰 연출(#153 `autoEffects`)만 넣는다 — `decorateLevel`(autochart.ts). 박 격자는 레벨 BPM·첫 박이 곡에 맞으면(회귀 다듬기로 1% 안·격자 적합이 곡 템포의 85% 이상) 그것을, 아니면 곡에서 찾은 템포. 묻는 것 셋: 양(약하게 = 드랍 마디 첫 박만·번쩍임 0.6배 / 보통 / 강하게 = 드랍 박마다·벌스 반 마디·번쩍임 1.25배, `AutoFxInput.amount`), 지금 연출 이벤트(`FX_TYPES` = Camera·Flash·RecolorTrack·Background·Filter·Bloom·Shake·TrackAnim)가 있으면 지우고 새로/그대로 두고 더하기, 색(지금 트랙·배경 색 바탕 `paletteFrom` — 드랍은 밝게·쉼은 어둡고 채도 낮게 / 어울리는 팔레트로 바꾸기). 한 번에 commit이라 Ctrl+Z로 되돌림. 음원 없으면 안내. 테스트 1개(`tests/autofx.test.ts`: 길·Twirl·SetSpeed 그대로, 색 유지, 지우고 새로·팔레트, 강하게 ≥ 약하게 카메라). 브라우저: My Piano Is Escaping 자동 채보에서 연출을 뺀 zip → 메뉴 → 보통·지우고 새로·지금 색 → '연출 231개 (구간 7개 · 예전 연출 1개 지움)'.
- #154 큰 zip(493MB, `[노가다 크루] Silentroom - 1KXYZØ_realfix.zip`)을 태블릿 에디터에서 열면 '브라우저가 이 파일을 읽을 권한을 잃었어요' (사용자 캡처 — 파일은 다운로드 폴더에 다 받아진 상태): 권한이 아니라 **메모리** — 고르자마자 파일 전체를 복사(#108 `snapshot`)하고, 다시 zip 전체를 ArrayBuffer로 읽어 fflate `unzipSync`로 전부 풀어 1GB 넘게 필요했고 크롬이 읽기를 NotReadableError로 실패시켰다. → `src/levels/lazyzip.ts` `readZip`: 중앙 디렉터리만 읽고 항목마다 `Blob.slice`로 그 부분만 읽어 풀기(zip64·UTF-8 이름 표시, 못 읽으면 예전 방식). **24MB 넘는 동영상은 바이트로 들지 않고 Blob**(`LevelPackage.blobs` — 압축 안 한 항목은 원본 파일 조각 그대로, 압축한 항목은 `Inflate`로 조금씩 풀어 32MB마다 Blob으로 이어 붙임), `fileUrl`이 `findBlob`으로 찾음. zip 아닌 큰 동영상 파일도 Blob 그대로. `snapshot`은 64MB 넘는 파일은 복사 안 함. 에디터 자동 저장에 blobs도(IndexedDB `EditorFilesSave.blobs`), 온라인 올리기의 '큰 파일 빼고 올리기' 목록에 blobs 동영상도. `songFromZip`도 readZip. 측정(`scripts/memory.mjs`, Pixel 7 흉내, 레벨+음원+440MB 동영상 zip): 렌더러 최고 1528→285MB, 브라우저 프로세스 880→101MB. 진짜 동영상(30MB, 압축 안 함·압축함 zip 둘 다)으로 배경 영상 재생·시각 일치 확인. 안내 문구에 '수백 MB면 메모리 부족일 수 있음' 추가. 테스트 3개(`tests/lazyzip.test.ts`). `scripts/memory.mjs`는 ORBIT zip(경고 창 없음)이면 20초만 기다림.
- #153 **자동 채보 업그레이드** (사용자: '사람이 짠 맵처럼 효과들이 적당히 어우러져 보기 좋고 싱크도 맞게', 불만: 길 모양·곡 흐름·이벤트). 드라이브 원작 맵 26개(10MB 이하, 음원 포함)로 대조 — 사람 맵 타일 시각이 정답 ① **싱크**: '보통·어려움'은 파형 자기상관(처음 90초, 0.02 BPM 단위)이라 BPM이 0.3~0.4 틀리거나(3분이면 반 박 밀림) 2/3·4/3배 → 사람 맵 박 격자에 68%만 맞았다. 모든 난이도를 onset 기반 템포(`songTempo` = 원곡 그대로의 pickTempo·scanTempo) + 회귀 다듬기(`refineTempo`: 16분 격자 위 onset으로 박 길이·위상, 30→60→120→240초→전체로 창을 넓힘, 정박은 소리 세기가 1.15배 넘게 몰린 16분 자리, 0.012 안이면 정수 BPM)로 → 격자 적합 95%, 보통 난이도 타일이 사람 타일 30ms 안 44%→75% ② **곡 구조** (`songform.ts`): 박마다 저·중·고음 에너지·onset 밀도 → 2·4마디 창 앞뒤 거리(경계 세기)의 봉우리를 마디 첫 박에서 골라 구간, 마디 세기 백분위로 드랍(상위 40%)·쉼·벌스, 드랍 앞 = 빌드업, 앞뒤 조용한 곳 = 인트로·끝. 사람 맵 연출(번쩍임·필터·색 등) 1박 안에 경계가 있는 비율 31% (아무 마디 20%) ③ **자동 연출** (`autofx.ts`, 사람 맵 통계: 카메라 분당 중앙값 39 — 순간 확대 → 1박 동안 되돌리는 펄스, 회전 ±10° 이내, 번쩍임 분당 6, 빌드업 In 이징 줌): 시작 TrackAnim(8박 앞 서서히·2박 뒤 사라짐), 인트로 당겼다 풀기, 벌스 번쩍임 25%·마디 첫 박 약한 펄스, 빌드업 내내 당기기 + 마지막 4박 흰 빛 차오름, 드랍 번쩍임 50%·네온 트랙·Bloom·(센 드랍) 흔들림·마디/반 마디 강세 펄스·4마디마다 회전 ±4° 번갈아, 쉼 검은 번쩍임·줌 아웃·비네트, 끝 줌 아웃·마지막 4박 검게. 팔레트 6개(ORBIT 자체 색)에서 곡마다 하나. 지연·길이는 그 타일 BPM 박으로 적음(속도 변경 뒤에도 곡 시각 그대로). 생성 결과 카메라 분당 40~87·번쩍임 2~4 ④ **길 모양** (`sectionMult`): 정박·반박만인 보통·어려움은 90% 넘게 곧은 줄(사람 28~47%) → 드랍·빌드업(벌스는 4마디마다 번갈아)에 구간 배율 1.5(1박 270°·반박 135°) 또는 0.75(1박 135°·반박 67.5°·2박 270°) — 새 일시 공전이 생기거나 67.5°보다 뾰족해지거나 260 BPM 넘으면 안 씀 → 곧은 길 20~57%·트윌 100타일당 9~33·속도 변경 1~6·겹침 0. 화면: 레벨 선택 '음원으로 레벨 만들기'에 '연출 넣기 / 타일만' 질문, 에디터 자동 생성에 '연출도 넣기' 체크(`orbit.editor.autoFx`, 켜면 팔레트 트랙·배경 색으로). 테스트 3개(`tests/autofx.test.ts`: 158.925 BPM 다듬기·조용한/큰 구간 드랍 찾기·연출 이벤트 검사·드랍 첫 박 번쩍임 시각). 브라우저: Tomori·My Piano Is Escaping 생성 맵 스크린샷(135° 굽은 길·드랍 네온), 레벨 선택 흐름. `scripts/lib.mjs`는 ORBIT zip(경고 창 없음)도 기다리지 않게. 분석 방법: 드라이브 zip → ffmpeg로 22050Hz 모노 f32 → vitest 임시 테스트(저장소 밖으로 옮겨 둘 것)에서 convertAdofai+compileChart 타일 시각과 autoChart 결과 비교.
- #152 레벨 카드에 체크포인트 횟수·판정 난이도가 안 뜸 (사용자 태블릿 캡처: '최고 정확도 89.14%'만): 기록 동기화(`src/online/sync.ts`)가 정확도 숫자(`best`)만 보내 다른 기기에서 받은 기록·#141/#144 이전 기록은 cp·난이도가 없었다 → users 문서에 `bestRec` {acc, cp, diff}(`allRecords`)도 올리고, 받을 때 `mergeRecords`가 순위 순서(`betterRecord`: 체크포인트 적은 순 → 정확도)로 합침(같은 기록이면 모르는 난이도만 채움). 예전 형식 `best`는 이 기기에 없는 레벨만 채움(예전엔 높은 정확도를 골라 체크포인트 쓴 기록이 0회 기록을 덮을 수 있었다). firestore.rules users 키에 `bestRec`. cp 0은 괄호 없이 표시(의도). 예전 기록은 다시 플레이하거나 그 기록을 가진 기기가 새 버전으로 로그인하면 표시. 테스트 2개(`tests/best-sync.test.ts`), 에뮬레이터: bestRec 쓰기 허용·모르는 키 거부.
- #151 에디터 플레이테스트 'Array buffer allocation failed' / `createBuffer(1, 5821017, 22050) failed` (사용자 태블릿 캡처, 큰 맵): 버퍼(23MB)가 커서가 아니라 **탭 메모리가 이미 차 있었다** — 되돌리기 기록이 고칠 때마다 레벨 JSON 전체(QuomodocunquizE 3.3M자)를 300개까지 쌓았다(30번 고치면 JS 힙 15→132MB, 300번이면 1GB 넘음). → `src/core/undo.ts` `DeltaStack`: 바로 다음 상태와 앞·뒤 같은 글자를 빼고 가운데만 저장(`makeDelta`/`applyDelta`), 글자 수 한도(2400만)·300개를 넘으면 오래된 것부터 버림. 레벨을 통째로 바꾸는 곳(불러오기·녹화)은 `markUndo`로 남겨 두고 다음 편집·되돌리기 때 차이로(`flushUndo`). 합성 비트도 배열을 만들어 복사하지 않고 AudioBuffer 채널에 바로 씀(`synthBeatLength`, 메모리 절반). 측정(QuomodocunquizE, 헤드리스): 30번 고친 뒤 132→22MB, 300번 25MB, 플레이테스트 4번 왕복 28MB로 그대로(플레이테스트 자체는 새지 않음). 브라우저: 회전·타일 추가·범위 붙여넣기 뒤 전부 되돌리기 = 원래와 같은 글자, 다시 실행 = 마지막과 같음. 테스트 3개(`tests/undo.test.ts`). 사용자 질문 '구글 드라이브 106TB로 저장 못 하나' → 저장 공간이 아니라 RAM 문제라 드라이브로는 안 됨(파일 백업·공유 용도로는 가능, 원하면 따로).
- #150 에디터 **보관함** (사용자: 복사한 걸 저장해 다른 레벨에서도): 범위 탭 '보관함' — 범위(없으면 복사한 것·선택 타일)를 이름 붙여 저장(`promptBox` 새 모달), 목록마다 붙여넣기(선택 타일 뒤, `pasteAfter` 그대로 — 공전 방향 맞춤)·이름 바꾸기·지우기, 파일로 내보내기/가져오기(`orbit-library.orbit-clips.json`, 다른 기기로 옮기기 — 파일 이름은 영문: 한글이면 브라우저가 'download'로 저장하는 경우가 있었다). 저장은 기기 localStorage `orbit.editor.clips.v1`(가득 차면 안내). 형식·검사는 `src/core/clips.ts`(`validClip`: 각도 숫자 배열·이벤트 종류·타일 번호 범위 확인, 모르는 이벤트는 버림). 테스트 2개, 브라우저: 저장 → 새 레벨 → 새로고침 → 붙여넣기(같은 모양 5~8번) → 내보내기 → 지우기 → 가져오기.
- #149 범위 탭 '시작 타일 → 선택 타일로' 뒤 끝 타일을 고르면 시작 번호가 사라짐 (사용자): 버튼이 칸에만 적고 기억하지 않아, 타일을 누르면 칸이 다시 그려져 지워졌다 → 번호 칸 값은 `draftFrom`/`draftTo`에 기억, 시작 '선택 타일로'는 바로 범위를 시작(anchor)해 다음에 누르는 타일까지가 범위, 끝 '선택 타일로'는 그 범위를 확정. 브라우저: 시작 2 → 방향키로 6 → 범위 2~6, 숫자 입력 뒤 캔버스 클릭해도 남음.
- #148 에디터 범위 돌리기 (사용자 요청): `rotateRange`(범위 타일로 들어오는 각도 path[lo-1..hi-1]에 같은 각을 더함 — 범위 안 꺾임각·박자 그대로, 이어지는 곳만 바뀜). 범위 탭 '돌리기'(↺ 반시계·↻ 시계, 각도 칸 + 15·30·45·60·90·120·180° 빠른 버튼, `orbit.editor.rotDeg`), 범위가 있으면 Shift+←/→ = 범위 15° 돌리기(없으면 예전처럼 선택 타일 각도). 테스트 1개, 브라우저: 3~6번 +90°·+15°·되돌리기.
- #147 에디터 화면 정리 (사용자 요청 1~6 + 방향 패드 켜고 끄기): ① 위 버튼 12개 → 메뉴 5개(파일·음원·그림·자동·공유·보기, `menu`/`item`, `.ed-menu` — 기존 `.menu` 클래스는 타이틀 화면 것이라 이름을 피함) ② 오른쪽 칸 탭 [타일·이벤트 / 범위 / 음악 / 도구 / 레벨] (`SIDE_TABS`, localStorage `orbit.editor.tab`) ③ 이벤트가 둘 이상이면 한 줄 요약으로 접고(`eventSummary`) 누르면 펼침, 4개 넘으면 찾기 칸·모두 펼치기, 새로 넣은 이벤트는 펼침 ④ **범위 선택**: Shift+Enter(범위 시작/풀기, 태블릿 키보드용)·Shift+클릭·범위 탭의 시작/끝 번호 칸('선택 타일로'), 범위가 있으면 클릭·방향키는 범위 끝만 옮김, Esc는 먼저 범위만 풂. 범위 편집(`src/core/editorOps.ts`): `copyRange`(타일로 들어오는 각도 + 이벤트, 앞 공전 방향 기억)·`pasteAfter`(선택 타일 뒤에, 공전 방향이 다르면 회전 반전으로 맞춰 박자 그대로)·`deleteRange`·`mirrorRange`(좌우 180−a·상하 −a, 범위 첫·끝 타일에 회전 반전 → 범위 안 박자 그대로)·`addToRange`, Ctrl+C/X/V·Backspace. 마법진 정박·카메라 계속 회전은 칸을 비우면 범위를 씀. 트랙에 범위 타일 노란 표시(`TrackUpdate.range`) ⑤ 빠른 이벤트 버튼 12개(`QUICK_EVENTS`, 그림 문자 아이콘 — 원작 아이콘 아님) ⑥ 단축키 안내는 접어 두고 '단축키 (?)' 버튼·? 키, 타임라인 위 가장자리 끌어 높이 조절(`--ed-bottom-h`, `orbit.editor.bottomH`), 오른쪽 칸 숨기기(`side-hidden`) ⑦ 방향 패드는 지우지 않고 '패드 켜기/끄기' 버튼·보기 메뉴(기억됨). 테스트 4개(`tests/editor-range.test.ts`), 브라우저: 메뉴·탭·범위 복사/붙여넣기(6450→6454)·뒤집기·접기/찾기·패드·타임라인 높이 새로고침 뒤 유지.
- #146 렉 (사용자: '진짜 렉좀'): 태블릿 GPU(타일 방식)는 그리던 화면을 중간에 다른 그림으로 바꿨다 돌아오면 화면 전체를 메모리에서 다시 읽는다 — 이 '화면 다시 읽기'를 셈(scratchpad `lag/bw.mjs`: bindFramebuffer·viewport·draw를 가로채 이미 그린 버퍼로 돌아온 횟수·넓이, `lag/bwwho.mjs`: 원인별). QuomodocunquizE 한 프레임 7~12번, 그중 가리기(AlphaMask 필터, 가려진 장식마다 1번)가 약 70% ① **가려진 그림(스프라이트)은 셰이더에서 가림막 그림을 바로 읽어 한 번에** (`MaskedQuad`: 같은 자리·모양의 Mesh + 셰이더, 꼭짓점의 무대 좌표 / 화면 크기로 가림막 RT를 읽음, 안쪽·바깥쪽 `uInverse`. 스프라이트는 renderable=false로 두고 매 프레임 따라감). 글자·도형·반복 그림·입자는 예전처럼 Pixi 가리기. 시험용 `window.__orbitPixiMask = true` = 예전 방식 ② **크기 0인 장식은 그리지 않음** — 크기 0으로 숨겨 둔 Difference 섞기·가리기 장식이 보이지 않는데도 화면 크기 그리기를 한 번씩 했다. 결과(QuomodocunquizE 0:30~3:06): 화면 다시 읽기 7.7~15.6 → 1.0~3.1번/프레임, 렌더 타깃 바꿈 36~72 → 21~32번. Skyscape 2:10(화면 크기 Overlay 섞기 그림이 보통 그림 사이에 끼어 있음, 약 10번)은 그대로 — 순서를 바꿔야 해서 손대지 않음. 화면: 같은 빌드 예전/새 방식, main/새 빌드 스크린샷 비교로 같음(판정 글자 타이밍만 다름, 960×540·1280×800). 소프트웨어 GPU라 fps는 못 잼 — 태블릿 '프레임 표시' 숫자로 확인할 것. 시험 레벨 그림은 같은 이름의 색 동그라미(scratchpad `qmc/qmc.zip`). 시험용 전역 `window.__orbitDeco`(장식 뷰).
- #145 Skyscape '플레이 준비' 단계에서 태블릿 탭이 꺼짐 (사용자 진단 창 캡처, 그때 JS 힙 235MB): 그림 미리 올리기가 폰 사진(4000×3000)까지 **원본 크기로 해독**한 뒤 줄여 올려, 해독한 원본이 GC 전까지 메모리에 남았다(JS 힙으로 안 잡힘). → 줄여 올릴 그림은 `createImageBitmap(blob, {resizeWidth, resizeHeight})`로 처음부터 줄인 크기로 해독하고 올린 뒤 `close()` (`scaledBitmap`), 크게 다시 올리기(`upgrade`)도 목표 크기로 해독, 그림 요소로 올린 경우도 줄였으면 원본을 놓음(`releaseImage`). 폰 사진은 EXIF 회전이 있어 머리말 크기(회전 전)로 크기를 정하면 찌그러지므로 `jpegOrientation`(5~8이면 가로·세로 바꿈). 측정(Pixel 7 흉내, Skyscape .adofai + 4000×3000 jpg 9장·2000×2000 png 102장 가짜 그림): 렌더러 최고 961→552MB, 미리 올리는 동안 920→410MB, 8초 뒤 881→536MB. 전·후 화면 같음. 같은 메시지의 'Skyscape 화면이 줄어듦'은 맵의 필터(1번 타일 TV_WideScreenHV Size 80, 50번 WideScreenHorizontal 55·Vertical 80, 99번 Fisheye 47) — 의도된 연출. 우리는 Smooth(띠 가장자리 부드럽게)를 무시하고 딱 자른 띠로 그림.
- #144 체크포인트 쓴 기록도 온라인 순위에 (사용자 요청 — #134 '0회만' 규칙을 바꿈): 정렬 = 체크포인트 적은 순 → 같으면 정확도 순(`src/core/record.ts` `compareRecords`·`betterRecord`·`formatRecord` → '79.00% (31)'). 한 사람당 기록 하나, 이 순서로 나을 때만 바뀜 — 0회 기록이 생기면 괄호 없는 기록으로 대체. 온라인 문서 `cp`(firestore.rules: 0 이상 정수, 갱신은 cp가 적거나 같은 cp에 정확도가 높을 때만, 예전 기록은 cp 0). 내 최고 기록도 같은 규칙(`orbit.best.cp.v1` {acc, cp} — 기록한 정확도가 지금 최고와 다르면 모름 = 0), 카드·순위 창에 괄호 표시. 테스트 3개(`tests/records.test.ts`), 에뮬레이터: 더 많은 cp·같은 cp 낮은 정확도·음수 거부, 같은 cp 높은 정확도·더 적은 cp·0회 허용.
- #143 Skyscape(Plum) 타일·행성이 화면 밖으로 (사용자 .adofai): 회전·줌만 바꾸는 MoveCamera가 `"relativeTo": "Tile"`에 `"position": [null, null]`을 같이 적어 두는데, 변환기가 위치 없음 → '기준 타일·위치 0,0'으로 되돌려 진행 중인 카메라 이동(271번 기준 위로 17칸)이 끊겼다 → 두 칸 다 빈칸이면 `offset: [null, null]`(위치·이동 그대로, 기준도 그대로 — #142 축별 기준 규칙을 두 축 모두 빈칸에도). 0:26~0:36 타일 0 → 20~46개 보임. 남은 것: 0:38~0:44는 271번 기준 카메라 y 15·7칸(각도 지연 이벤트)이 위로 24칸 오르는 길을 못 따라감 — 원작 녹화로 확인 필요. 테스트 1개(`adofai-extra.test.ts`). 시험 도구 scratchpad `tools/offscreen.mjs`(곡 시각마다 현재 타일이 화면 밖인지).
- #142 QuomodocunquizE 렉·안 보이는 구간 (사용자 태블릿 '프레임 표시': 계산 11~83ms·그리기 11~131ms — 계산도 컸다): ① **스타일 바뀐 타일을 매 프레임 다시 만들던 것** (RecolorTrack style을 자주 바꾸는 맵에서 프레임당 22~32개 지우고 새로 만듦) → standard·neon·basic·neonlight끼리는 모양이 같아 색만 바꾸고 orbit(띠)과 오갈 때만 다시 만듦: 타일 준비 8.5→2.5ms(CPU 4배 느리게) ② `VisualTimeline.advance`가 같은 시각에 시작하는 이벤트마다 진행 중 애니메이션 전부를 다시 적용(이벤트 수×애니메이션 수) → 애니메이션마다 마지막 적용 시각(`at`)을 기억해 같은 시각이면 건너뜀(결과 같음): 141초 4.5→3.0ms ③ 타격음을 칠 때마다 발진기·필터 노드를 새로 만들던 것 → 소리 묶음별로 처음 한 번 OfflineAudioContext로 파형을 만들어 두고 BufferSource 하나로 재생(`Sfx.prerender`) ④ **MoveCamera 기준 타일을 축별로**: position 한 칸만 정한 이벤트는 그 축의 기준만 이 타일로(빈 축은 기준도 그대로) — 856번 기준 세로 78칸(192박) 이동 중 966번 가로만 바꾸는 이벤트가 세로 기준까지 옮겨 0:46쯤 카메라가 길에서 약 30칸 벗어나 **타일·행성이 안 보였다**(보이는 타일 0 → 94). 시험 도구: `window.__orbitProf = {}`(구간별 계산 ms), `window.__orbitTl`·`__orbitCur`(연출 상태·현재 타일). 전·후 스크린샷 비교(그림은 같은 이름의 빈 그림 — 사용자에게 받은 QuomodocunquizE .adofai에 맞춰 만든 것).
- #141 기록에 판정 난이도(느슨·보통·엄격) 표시 (사용자 요청): 온라인 순위 문서에 `diff`(firestore.rules: 있으면 lenient·normal·strict만), 순위 창에 열 추가(예전 기록은 '—'), 내 최고 기록도 그때 난이도를 기기에 기억(`orbit.best.diff.v1`, `getBestDiff` — 온라인 동기화는 숫자만이라 다른 기기 기록은 난이도 없음), 카드에 '최고 정확도 98.50% · 보통'. 순위는 난이도별로 나누지 않음(정확도로만 정렬).
- #140 15MB 넘는 파일(대개 배경 동영상)은 올릴 때 '빼고 올리기'를 묻고 빼서 올림 (사용자 캡처: mp4 89.7MB, 선택 1번). 한도(파일 15MB)는 그대로 — Firestore 무료 요금제 전체 1GB·전송 월 10GB라서. 받는 사람은 동영상 없이 플레이. 에뮬레이터: 가짜 20MB bg.mp4를 넣은 Mad Piano Party로 질문·영구 추가·새로고침 뒤 고정 표시 확인.
- #139 ① 난이도를 원작 커뮤니티 **PGU 체계**로 (사용자 요청): `LevelMeta.pgu` 1~60 = P1~P20·G1~G20·U1~U20 (`src/core/pgu.ts` `pguLabel`·`pguFromLabel`·`pguColor` — P 하늘색·G 금색·U 붉은 보라), 레벨 선택·온라인 목록은 `pguBadge`, 에디터 '난이도 (PGU)' 고르기(미정·P1~U20), 온라인 문서 `pgu`. 예전 별점 `difficulty`(1~10)는 PGU로 옮길 근거가 없어 남겨만 두고 화면엔 '난이도 미정'. 원작 .adofai의 difficulty(1~10)도 PGU가 아니라 미정 ② **기록 모드** (사용자: 기록할 때 체크포인트를 쓰지 않게): 레벨 선택 '기록 모드' 체크(localStorage `orbit.recordMode`) → `GameOptions.recordMode`면 실패 시 체크포인트 대신 처음부터, 플레이 화면 배지 '기록 모드 (체크포인트 없음)'. 테스트 2개(`tests/pgu.test.ts`).
- #138 영구 추가·온라인 올리기 '권한이 없습니다' (사용자 캡처, 729타일 레벨): `firestore.rules`가 레벨 하나에 파일 8개까지만 받아 그림이 많은 원작 맵은 거절됐다 → 200개(`MAX_FILES`). 레벨 데이터가 850KB 넘으면 조각 파일 `__level.orbit.json`으로 올리고 문서엔 `levelInFiles: true`(받을 때·영구 목록에서 그 조각만 받아 읽음). 에뮬레이터: linear ring을 예전 규칙으로 영구 추가하면 같은 오류 재현, 새 규칙은 새로고침·다른 계정에서 '고정'으로 보임.
- #137 App Check 제공업체를 Fraud Defense(reCAPTCHA Enterprise, `ReCaptchaEnterpriseProvider`)로 — 콘솔에서 reCAPTCHA 클래식이 지원 종료로 막혀 있었다. 같은 사이트 키(GCP 프로젝트 adofai에 만든 키)를 쓰고 비밀 키는 필요 없음.
- #136 App Check 사이트 키를 `.env.production`에 (`VITE_FIREBASE_APPCHECK_KEY`, reCAPTCHA v3, Firebase 프로젝트 'adofai'(=adofai-cb912)에서 만듦, 도메인 adofai-cb912.web.app·firebaseapp.com). 비밀 키는 사용자가 콘솔 App Check에 넣음. 콘솔 '적용(Enforce)'은 하루쯤 지표 본 뒤 사용자가 켜기로 함 — 켜기 전엔 막지 않는다.
- #135 게임 밖에서의 접근 막기 (사용자: 외부 접근이 되나 → 둘 다 하자): ① `firestore.rules` 레벨·조각·영구 목록·순위 **읽기 = 로그인한 사람만** (예전엔 누구나 — `https://firestore.googleapis.com/v1/projects/adofai-cb912/databases/(default)/documents/levels`를 로그인 없이 받을 수 있었다). 화면: 영구 목록은 로그인 상태가 정해진 뒤(`authReady`) 로그인했을 때만 받고, 로그인하면 레벨 선택 화면이 다시 받음(`onProfile`), 비로그인이면 '로그인하면 영구 목록 레벨이 보여요' 안내, 온라인 레벨·순위 창은 먼저 로그인을 묻는다 ② App Check(reCAPTCHA v3) 코드: `.env.production`에 `VITE_FIREBASE_APPCHECK_KEY`(공개 사이트 키)가 있으면 `initializeAppCheck` — 사용자가 콘솔에서 키를 만들어 줘야 함, 콘솔에서 Firestore '적용(Enforce)'을 켜야 실제로 막힌다(켜기 전 몇 시간 지표 확인 권장). 에뮬레이터 시험: 로그인 읽기 허용·비로그인 레벨·조각·영구 목록·순위 거부.
- #134 원작 맵 온라인 순위 + 체크포인트 0회만 순위 (사용자 요청, 저작권은 사용자가 숙지): 기기에서 불러온 원작 맵(`imported: 'adofai'`)도 `rankKey` → `adofaiRankKey`(제목·작곡가·BPM·길 각도·박자 이벤트(SetSpeed·Twirl·Midspin·Pause·Hold·MultiPlanet·PlanetEase·AutoPlay) JSON의 FNV 지문 'adofai-' + 16자리) — 누가 어디서 불러와도 같은 맵이면 같은 순위표, 연출·장식만 다른 판은 같은 표. 맵 내용은 서버에 안 보내고 지문만. 온라인 순위 제출은 체크포인트 사용 0회일 때만 — #144에서 바뀜(체크포인트 쓴 기록도 올라가고 적은 순 정렬). 테스트 3개(`tests/rankkey.test.ts`).
- #132 영구 목록 비밀번호를 되살림 (사용자: 올리고 내릴 때 비밀번호가 있어야) — 이제 **비밀번호(화면) + '-MAFD' 계정(서버 규칙)** 둘 다.
- #131 영구 목록 권한을 비밀번호 대신 **계정 이름(닉네임)이 '-MAFD'로 끝나는 계정**으로 (사용자 요청, 이름을 바꿔도 형식이 맞으면 됨, 대소문자 그대로): 서버 `firestore.rules` `isMafd()`가 `users/{uid}.nickname`을 읽어 확인 — 고정 = MAFD 계정 + 자기가 올린 레벨, 빼기 = 고정한 계정 또는 MAFD 계정. 예전 비밀번호(SHA-256)는 화면에서만 확인해 우회 가능했고 지금은 없앰. 처음 로그인해 닉네임이 아직 저장 안 된 계정을 위해 고정·빼기 전에 지금 이름을 저장(`storeNickname`). 에뮬레이터 시험: 이름 없음·'민재'·'민재-mafd' 거부, '민재-MAFD' 허용, 다른 MAFD 계정은 남의 고정 빼기 허용, 일반 계정은 거부.
- #130 설정 '보이는 범위'(`settings.viewRange`, 80~200%, 기기마다·온라인 동기화 안 함) (사용자: 원작보다 너무 확대돼 보임): 카메라 줌에 100/값을 곱함(`Game.viewZoom`, 기본 배율 `baseScale`은 그대로라 에디터·카메라 장식은 화면 고정). 기본 배율 자체(짧은 변 7타일)는 원작 타일 간격 1.5유닛·Phantigma 2:06 보이는 타일 수(원작 22·우리 23)로 맞춰 둔 것이라 바꾸지 않음 — 원작은 플레이어가 에디터에서 줌한 배율(userSizeMultiplier)이 플레이에도 적용돼 사람마다 넓게 보일 수 있다.
- #129 렉·그래픽 (사용자: 렉 심함 + '렉 줄이려다 그래픽이 별로'): ① **화면 효과 셰이더 미리 컴파일** (`Game.warmShaders`) — 셰이더는 처음 쓰는 순간 컴파일돼 곡 도중 효과가 켜질 때마다 멈칫했다(QuomodocunquizE 처음 30초에 24번, 폰은 한 번에 수십~수백 ms). 시작 전에 따로 만든 `VisualTimeline`으로 연출 이벤트마다·0.25초 간격으로 훑어 쓰는 필터 조합(왜곡 변형·빛 번짐·배경 층·흐림)과 장식 섞기 모드·가림막·반복 그림을 16px 텍스처에 한 번씩 그림(최대 4초) → 곡 도중 컴파일 0번 (QuomodocunquizE 45개 1.1초, linear ring 37개 0.7초, 소프트웨어 GPU) ② 크게 다시 올리는 그림은 해독이 끝나도 0.15초에 한 장씩만 올림(`upgradeReady`) — 여러 장이 한 프레임에 몰려 끊겼다 ③ 자동 화질은 화면 해상도를 1.5배까지만 낮춤(1배는 '그래픽 품질: 낮음'에서만) — 태블릿에서 1배로 떨어지면 타일·그림이 뭉개졌다. 측정 도구: scratchpad `lag/hitch.mjs`(프레임마다 텍스처 업로드·셰이더 링크 수), `lag/gl.mjs`(프레임당 렌더 타깃 전환·그리기 수).
- #128 QuomodocunquizE 화면에 처음부터 끝까지 'VII' 로고가 워터마크처럼 보임 (사용자 캡처): 끝 로고(`7.png`, 깊이 −72, 가림막 안에서만)는 원작에서 높이 0인 `sqs2` 가림막(useMaskingDepth, 범위 −72)에만 걸려 마지막 타일 2박 뒤에 커질 때까지 안 보이는데, 우리는 모든 가림막을 한 그림으로 합쳐 화면 절반을 덮는 `bgmask`(배경용, 범위 −66~−67) 안에서 보였다 → 가림막 깊이 범위(`maskRange`, 원작 maskingFrontDepth·BackDepth)를 읽고, 가려질 장식마다 자기 깊이를 덮는 가림막만 모은 묶음 그림을 mask로(`MaskSet`, 묶음마다 렌더 텍스처 하나, 범위 없는 가림막은 모두에게, 걸리는 가림막이 없으면 안쪽만 보이는 장식은 안 보임). CAT ROTATION 1:20 줄무늬(`line.png`, 고양이 다각형 가림막 안에서만)가 다른 가림막으로 새어 화면을 덮던 것도 같이 고쳐짐. 시험: 그림 대신 빨간 네모를 넣은 QuomodocunquizE로 전·후 비교, CAT·linear ring 전·후.
- #126 최적화 (사용자: 렉이 심함). 프로파일: JS 계산은 실제 속도로 한 프레임 약 7ms뿐, 대부분 그리기(GPU) → ① **왜곡 셰이더를 쓰는 효과만 넣어 컴파일** (`distortProgram(key)`, `#ifdef F_TILE…F_MANGA`, 효과 목록 → 프로그램 캐시, `DistortFilter.use`) — 예전엔 모든 효과를 uniform 조건문으로 한 셰이더에 넣어 픽셀마다 다 거쳤다 ② **색 행렬·잡음을 왜곡 셰이더에 합침** (왜곡을 어차피 쓰거나 둘 다 켜졌을 때 — 화면 전체 그리기 1~2번 줄임). 색 행렬은 셰이더가 읽는 모든 점(`samp` → `cmap`)에 걸어 원작 순서(색 → 색 번짐·선명하게)와 같게 — 처음엔 끝에 한 번 걸어 색 번짐 테두리가 세피아로 물들었다 ③ 설정 **'그래픽 품질'** (`settings.graphics`: 자동/높음/보통/낮음, 기기마다라 온라인 동기화 안 함) — 높음 = 단계 0 고정, 보통 = 2(해상도 1.5배·흐림 1/4), 낮음 = 3(해상도 1배) + 빛 번짐·잡음·색 번짐·글리치 끔(`lite`) ④ 자동 화질이 더 빨리 반응: 1단계 21ms·2단계 이상 25ms(예전 25·30ms = 33fps보다 느려야 낮췄다), 1.5·2.5초. `scripts/perf.mjs`에 `ORBIT_GFX`. 소프트웨어 GPU 측정(전·후): 색+모자이크 7.4→14.9fps, 효과 여럿 6.4→8.7·7.7→11.6, linear ring 1.23→1.47, QuomodocunquizE 5.9→8.4fps; 태블릿 배율 2에서 QuomodocunquizE 높음 2.7 · 보통 4.6 · 낮음 11.2fps. 화면은 전·후 스크린샷으로 같음 확인(타이밍 한 타일 차이 말고).
- #125 자동 채보·녹화를 원작 맵 모양으로 + 연음 박자 (사용자: 원작 맵 타일 생김새 패턴, 1/2~1/32 박자 맞춤, 2·3·4동타는 미드스핀 없이). 원작 맵 8개 분석(`scratchpad/ana/multi.test.ts`): ① **동타**(다음 타일까지 40ms 미만)는 대부분 15°~30° 짧은 회전 타일, 미드스핀은 몇 %(ofnr 677/9060, Phantigma 215/3377, CAT 3/1136) — 길이 0°→150°→0°처럼 가시가 튀어나왔다 이어지고 다음 타일이 남은 시간을 돈다(방향은 미드스핀처럼 뒤집힘). `planPath` `extra.spikes`·`spike`: 2~4동타(이어진 간격 0이 3개 이하, `spikeSet`)는 가시 타일(30°·15°·10°·5° 중 22ms 안, `spikeTurn`), 다음 타일에서 그만큼 뺌. 5동타 이상은 가시가 부채꼴로 퍼져 뒤 길과 겹쳐 미드스핀 유지. 겹침 셈의 동타 묶음은 두 칸 앞 타일부터(가시가 거기로 접힘) ② **박 단위별 회전 각**: 1/1 180°, 1/2·1/4·1/8 90°·180°, 1/3·1/6·1/12 120°·240°·60°, 1/5·1/9·1/10 150°, 1/7 210°, 1/16·1/32 45°·90°, 1/24 30°·60° → `oddAngleCost`(그 밖의 각 +1.2)를 `chooseMults`·`planPath` 비용에, 5·7·9·10연음이 있으면 150°·210°가 되는 배율(`tupletMults`, BPM 상한 안에서만) ③ **연음 박자**: '원곡 그대로'는 처음엔 정박·반박·16분·셋잇단·6·8·12만 맞추고, 5·7·9·10·16·24·32연음은 같은 간격으로 3개 넘게 이어질 때만 가장 고르게 맞는 연음 격자로 다시 맞춤(한 개만 1/5 자리면 대개 잡음 — 처음 격자에 넣었더니 인트로 정밀도가 0.95 아래로). `quantizeBeat` DIVS에도 5·10·7 등. 테스트: 5·7연음 짧은 타격음 90% 넘게 그 자리(4ms 안), 동타 가시(미드스핀 없음·30° 이하·박 시각 그대로). 한계: 각 선호는 속도 변경을 쓸 때만 효과 — 속도 변경 없이 꾸민 길이 고르는 경우가 많아 시험 곡에선 거의 같음.
- #124 녹화 '정리' 모드에 넣을 이벤트 고르기 (사용자 요청): 에디터 도구 '넣을 이벤트' 체크 4개 — 속도 변경·회전 방향 바꾸기(Twirl)·일시 공전(Pause)·동타(미드스핀) (`RecordAllow`, `planRecording`의 `allow`, localStorage `orbit.editor.recAllow`, 녹화 중 바꾸면 바로 다시 만듦). 속도 변경 끔 = 배율 1만(촘촘하면 뾰족한 각), 트윌 끔 = `planPath` `noTwirl`(한 방향만, 겹칠 수 있음), 일시 공전 끔 = `chooseMults` pauseCost 1000으로 그 구간을 ×½·×¼(속도 변경도 끄면 2박 넘는 쉼은 어쩔 수 없이 Pause), 동타 끔 = 간격 0을 빼서 한 타일로. 테스트 3개.
- #123 보정을 원작처럼 한 단계로 (사용자: 'ms를 귀로 들을 수 없는데 빠르냐 느리냐 묻지 마'): 드럼에 맞춰 탭 → 자동 측정 → 값 표시 → Enter 적용(바로 설정으로 돌아감)·R 다시. 2단계 '화면 맞추기'·'확인·미세조정'(방향키 미세조정) 단계와 버튼을 없앰, 진행 중 ms 숫자 대신 'n / 16'. 적용 시 입력·화면 미세값은 0. 브라우저 시험: 지연 280ms 흉내 → +301ms 저장 후 설정 화면.
- #122 보정이 제대로 안 됨 (사용자): #118에서 180 BPM(박 333ms)으로 올린 뒤, 탭 오차를 '브라우저가 알려 준 출력 지연' 앞뒤 반 박 안에서만 재서 실제 지연이 그보다 167ms 넘게 크면(블루투스 — 크롬은 재생 전 0이거나 실제보다 작게 알려 줌) 값이 333ms 틀어졌다(실제 280 → −53). 이제 드럼이 **4박마다 한 박 쉬고**(쿵 쿵 쿵 쉼), `resolveTapOffset`(`src/core/offset.ts`)이 위상 원형 평균으로 오차를 모은 뒤 박 단위 후보 중 탭이 쉬는 박에 가장 적게 떨어지는 것(같으면 출력 지연에 가까운 것)을 고른다. 쉬는 박에도 계속 치면 가려낼 수 없어 예전처럼 출력 지연 기준. 브라우저 시험(`__orbitCalTime` 훅으로 지연 30·280·450ms 탭 흉내): +62·+302·+478ms(시험 타이머가 약 25ms 늦게 침), 테스트 4개 추가.
- #121 태블릿에서 큰 그림 흐림 (사용자): ① 미리 올리기 계획(`bytesAt`)이 #119 밉맵(×4/3)을 빼고 셈해 기본판이 실제로 예산의 80%를 먹어 크게 다시 올릴 자리가 없었다 → build와 같은 셈, 폰·태블릿 기본판 45%(PC 60%) ② 화면 긴 변(실제 픽셀) 2100 넘는 기기(태블릿)는 메모리 6GB 미만이어도 MAX_TEX 4096 (예전 2048 → 2560px 화면을 채우는 4096 그림이 늘어나 흐림) ③ 크게 다시 올린 텍스처는 밉맵 없이(메모리 3/4), 보이는 크기가 절반 아래로 줄면 기본판(밉맵)으로 ④ '지금 보이는 그림' = 0.5초 안 **또는 지난 프레임** (`shownRecently` — 프레임이 0.5초 넘게 걸리면 크게 올리기가 전혀 안 됐다) ⑤ 다시 올리는 문턱 0.85→0.92. 태블릿 흉내(1280×800 ×2, 메모리 4GB) linear ring 90초: design2-8 886→3135px, 메모리 8GB면 vignetting·design2-8·wind 4096.
- #120 linear ring - deleted (사용자: 그림 깨짐·마지막 줌 문제): ① 끝(702번 타일)의 MoveCamera 줌이 음수(−300·−250·−200) — 예전엔 1로 잘라 100배→상한 20배로 엄청 확대 → `adofaiZoom`이 부호를 남기고 게임이 절댓값 배율 + 180° 회전으로 그림(원작 유니티 정사영 크기가 음수면 화면이 뒤집힘), 검증 범위 −20~20 ② 레거시 Posterize가 세기 1에서 채널당 4단계라 구름 그림이 계단처럼 뭉개짐(이 맵은 100~200%를 몇 분씩 켬) → 세기 1 ≈ 12단계·2 ≈ 8단계(`32/(1+1.6k)`, 최소 6). 원작 값은 녹화로 확인 못 함. 브라우저 전·후 0:30·2:00 비교.
- #119 그림이 픽셀처럼 깨짐 (사용자): ① 장식·배경 그림에 밉맵(`autoGenerateMipmaps`, 처음 올리기 전에 켜야 생김) — 큰 그림을 작게 보일 때 계단·물결무늬로 깨졌다(시험: 1024px 동심원 줄무늬를 250px로 → 예전 굵은 물결, 새 버전 고르게). 그래픽 메모리 4/3배로 예산 계산 ② 원작 imageSmoothing 끔(픽셀 그림)은 메모리 때문에 줄여 올리지 않음(MAX_TEX 넘을 때만, 그때도 픽셀 섞지 않고 줄임) — 줄였다가 nearest로 늘리면 블록처럼 뭉개졌다.
- #118 보정 비트 2배 (사용자 요청): 90 → 180 BPM(박 간격 333ms). 짧은 박에서 블루투스 지연이 다음 박과 헷갈리지 않게 탭 오차를 '브라우저가 알려 준 출력 지연' 앞뒤 반 박 안에서 잰다(`center`, 예전 보정값 기준이면 잘못된 값이 한 박씩 밀려 이어질 수 있어 쓰지 않음). 화면 맞추기는 지금 화면 미세값 기준. 브라우저 시험: 333ms 간격 탭으로 정확도 A 종료.
- #117 Sonder - Shirobon 사각형 꼭짓점이 이상하게 움직임: 꼭짓점 조각에 x·y 태그가 함께 붙어 가로만(`[-1, null]`)·세로만(`[null, 1]`) 옮기는 MoveDecorations가 겹치는데, 빈 축을 '시작 값'으로 매 프레임 되써 넣어 진행 중인 다른 축 이동을 멈췄다 → 빈 축은 아예 건드리지 않음(위치·크기·패럴랙스·기준점 모두). 테스트 추가(예전 코드면 x가 −50에서 멈춤), 브라우저 전·후 비교로 사각형이 깔끔하게 커짐. ofnr 시계(흰 눈금 12개, `rz000`)는 원작 녹화와 재 보니 원작도 초당 약 6° 시계 방향으로 돎(우리 5.5°) — 버그 아님.
- #116 미드스핀 타일 모양을 원작처럼 (사용자: 플레이 중 구분하기 힘듦): 들어온 반 칸 끝이 둥근 D자 → 들어온 방향으로 뾰족한 화살촉 (`shapes.ts` blockContexts·bandContext, AddObject 미드스핀도 같은 함수). U턴(360°) 타일은 그대로 둥글다.
- #115 녹화 '정리' 모드 2차 (사용자: 일시 공전 줄이기·동타 입력 안 됨·여러 맵 분석해 혼잡 없이): 원작 6개 통계(100타일당) — Pause 0~0.5(Phantigma 연출 쉼만 4.2), 미드스핀 2~3(거의 2동타, 3동타 드묾, 미드스핀 뒤 타일은 앞 타일과 같은 방향이나 ±30°가 가장 흔함), 트윌 17~32, 속도 변경은 마법진 맵(ofnr 16·Cardboard 54) 빼면 1.3~1.9로 24~45타일마다, 직진 19~32%. 반영: ① 동타 — 60ms 안에 함께 누른 키 = 미드스핀(간격 0, `quantizeRecord` simulBeats, 이어지면 3·4동타), 예전엔 30ms 안의 둘째 키를 버림 ② 2박 넘는 쉼은 Pause 대신 그 구간을 ×½·×¼로 느리게(`chooseMults` pauseCost 12, 점수에 Pause×8) ③ 속도 변경 비용 8→14로 구간을 길게. 브라우저 녹화(동타 5·3·4박 쉼·¼박) → Pause 0·미드스핀 5·속도 변경 3, 자동 플레이 완벽 49 클리어.
- #113 녹화 모드 개편 (사용자: 길만 나는 게 아니라 회전·속도 변경으로 번잡하지 않게 + 다른 타일 위로 지나가지 않게): 새 기본 '정리' 모드(`RecordMode 'smart'`) — 누른 시각을 출발 타일 기준 박으로 바꿔 전체 밀림(`recordShift`, ±0.12박)을 빼고 박자 단위(1·½·⅓·¼·⅛)로 맞춤(`quantizeRecord`), `planRecording`이 반박보다 촘촘하면 구간별 속도 변경(`chooseMults`)·회전 방향(Twirl)·긴 쉼은 Pause로, `planPath`에 `seed`(이미 있는 타일 자리·들어온 방향)를 넣어 지나온 길과 **이미 있던 타일** 위로 안 지나가게. 녹화 중엔 한 가지(앞보기 12)만, 멈추면 앞보기 12·24·40 × 고정/자유 배율 중 겹침·속도 변경·트윌이 가장 적은 것. 끝이 빨라졌으면 녹화 끝 타일에서 원래 BPM으로 되돌림. 겹침이 남으면 토스트. 녹화 시각에 기기 오프셋도 뺌(#111 뒤 시계에 지연이 없으므로). 예전 모드(한 방향·지그재그·직진)는 그대로 고를 수 있음.
- #112 트랙·행성을 원작처럼 (사용자: 'adofai스럽게'): 기본 타일 모양 = Standard(채움+어두운 테두리, `tileStyle.fill(1)`), ORBIT 자체 레벨 기본 트랙색 살구색 #debb7b(예전 기본 #3a3f55로 저장된 레벨도 살구색으로), 행성 빨강 0xf03c2c·파랑 0x2e8cff(반사광 대신 넓은 빛무리). 원작 맵은 맵이 정한 색·모양 그대로. `scripts/lib.mjs`는 .json 레벨이면 경고 창을 기다리지 않음.
- #111 보정 고침 (사용자: 보정 후에도 판정이 밀림·값이 매번 다름·원작처럼): ① 엔진 시계에서 출력 지연(outputLatency)을 빼던 것 제거 — 브라우저 값이 재생 중에도 흔들려 시계가 흔들렸다, 지연은 기기 오프셋이 통째로 맡음(v1 보정은 offset+lat로 옮김, `orbit.devices.v2`) ② 기기 구분을 정확한 지연값 대신 블루투스(≥100ms)/그 밖 두 갈래로 — 예전엔 지연이 조금 바뀌면 보정을 못 찾아 0이 쓰여 '보정 후에도 밀림'. 다른 갈래 보정만 있으면 지연 차이로 어림, 없으면 지연값. `deviceOffsetMs` 캐시(매 프레임 흔들림 방지) ③ 보정 화면: 원작처럼 곧은 길 위를 빨강·파랑 행성이 굴러감, 90 BPM(#118에서 180), 처음 4번 버림, 16번이 고르면(MAD<18ms) 끝, 튀는 탭 뺀 평균(`steadyMean`), 결과를 보여 주고 Enter 적용 / R 다시, 아래 빠름·늦음 막대.
- #110 잔상(HallOfMirrors) 중 타일이 도장 찍듯 쌓임 (사용자 Hello (BPM) 2021 캡처 76%): 배경 층 필터(`plane: Background`)가 있는 레벨은 트랙 뒤 장식이 `backWorld`(배경 층)로 가는데, 잔상은 트랙 층만 쌓아 그 위에 얹어서 뒤 장식이 지난 타일을 못 덮었다. 이제 배경 층 → 트랙 층 순서로 같은 텍스처에 쌓는다(원작처럼 불투명 장식 자리엔 잔상이 안 남음). 떠다니는 점은 잔상 중 끔. 시험 맵(뒤 장식 + 배경 Sepia + 잔상)으로 전·후 비교.
- #108 태블릿 에디터 불러오기 오류 'The requested file could not be read…'(크롬 NotReadableError — 안드로이드는 드라이브·클라우드 앱에서 고른 파일, 내려받는 중·고른 뒤 옮긴 파일의 읽기 권한을 잃는다): `fileButton`/`fileInput`이 고르자마자 파일을 메모리로 읽어 둠(폴더 고르기는 상대 경로 때문에 그대로), 읽기 실패는 `fileReadError`로 '기기(다운로드 폴더)에 저장한 뒤 다시 고르기' 안내.
- #107 CAT ROTATION(AWC2026, katagiri) 안 열림: 장식 글자 안에 세로 탭(\v) 제어 문자 → `parseLenientJson`이 줄바꿈·탭만 이스케이프해 JSON.parse가 거부. 문자열 안 모든 제어 문자(0x00~0x1F)를 \uXXXX로. 고친 뒤 2544타일·이벤트 6450·장식 306, 그림 86장 2.1초, 자동 플레이 정상.
- #106 자동 맵 동타 수를 소리 세기에 따라 (사용자: 2·3·4·6·8·10·12·16): 고른 동타 자리 중 상대 세기 → `multiHitCount` (난이도별 최대 어려움 3·매우 어려움 6·극한 10·원곡 그대로 16), 미드스핀을 N−1개 이어 붙임. 이어진 미드스핀은 두 자리를 오가며 겹쳐 놓이는 게 원작 모양이라 그 묶음 안은 겹침으로 세지 않는다(`countOverlaps`의 `same`, `overlapsBesidesMultiHits`). 실제 곡: 어려움 [3,2], 매우 어려움 [6,2,2], 칩튠 원곡 그대로 [16,10], 겹침 0. 자동 플레이로 16동타 맵 클리어(완벽 163).
- #105 '채보로 노래 만들기' 곡 구조·셈여림 (사용자: '너무 일정함', 파형이 처음부터 끝까지 같은 굵기): 4마디 구간을 맵 타일 밀도로 도입·벌스·빌드업·드랍·쉼·끝으로 나눔(`planSections`, 밀도 상위 35% = 드랍·하위 30% = 쉼, 드랍 앞 마디 = 빌드업) → 구간별 편곡 `ARR`(드럼 0/1/2·베이스·화음·리드 옥타브·대선율 아르페지오·음량·화음 진행), 빌드업 스네어 연타+상승음, 드랍 첫 박 크래시+서브 드롭, 4마디 끝 드럼 필, 마지막 드랍 묶음 반음 올림. 멜로디는 타일 모양(꺾임 클수록 큰 도약, 회전 방향 바뀌면 오르내림 반대) + 2마디 리듬이 같으면 같은 선율(주제, 세 번째마다 끝 두 음 변주). 악기 묶음별로 그려 킥에 펌핑, 구간 음량 곱함, 정규화는 상위 0.3% 봉우리 기준(예전 tanh×1.3이 셈여림을 지웠다). 세기·하이햇 스윙 약간.
- #104 레벨 선택 '에디터로 열기': 고른 레벨(데모·불러온 것·온라인·영구 목록 — 영구 목록은 먼저 받음)을 복사본(새 id)으로 에디터에 (`openInEditor`, 저장소 되살리기는 건너뜀, 고치던 레벨이 있으면 `editorHasWork`로 묻는다). 원본은 그대로.
- #103 **음원 → 자동 맵 업그레이드** (`autochart.ts` `planStyled`·`styledActions`, 사용자: '원작 맵처럼 회전·홀드·동타·속도변경을 써서 가시성 있고 이쁘게'). 원작 맵 4개 통계(트윌 100타일당 17~32, 곧은 길 18~32%, 미드스핀 2~3, 홀드 거의 없음)를 보고: ① 반박보다 촘촘하면 구간별 속도 변경으로 길을 편다(`chooseMults`+`planPath`, 예전엔 일반 난이도에서 45° 소용돌이) ② 구간 첫 타격·긴 소용돌이 가운데를 `planPath`의 `twirlBias`(트윌하고 싶은 자리)로 — 나중에 트윌을 끼우면 뒤 길이 통째로 바뀌어 겹쳤다 ③ 동타 = 미드스핀(간격 0, `zero`), 어려움 이상·센 강박(상위 10%)·뒤가 꺾이는 자리만(곧게 가면 지나온 길로 되돌아가 겹침) ④ 홀드 = 1.5~2박 빈 곳에 소리가 이어지면(`rmsEnvelope`, 55%) 채우지 않고 홀드(1.5박 넘으면 1박은 제자리 공전 Pause — U턴 겹침 방지). 앞보기 12·24·40 × 방향 중 겹침 최소·속도 변경 최소, 꾸미지 않은 길보다 겹치거나 속도 변경이 10% 넘게 늘면 안 꾸민 쪽. 실제 곡(Cardboard 70초·칩튠) 대조: 겹침 0, 매우 어려움 45° 타일 57→2.
- #102 에디터 '채보로 노래 만들기' (`src/audio/chartsong.ts`): 장르 칩튠·스피드코어·리듬코어·아트코어. 타일 치는 순간마다 멜로디 한 음(0.13초보다 빠른 연타 = 화음 아르페지오, 홀드 = 다음 타일까지 길게), 드럼·베이스·화음은 박 그리드(`beatGrid`)에 — 박은 4타일·2초 넘게 이어진 BPM만 따라가고(마법진처럼 타일마다 바뀌는 BPM은 무시), 타일이 박에서 밀리고 뒤 4타일이 새 자리 기준 반 박 단위면 거기서 박을 다시 맞춤, 80~260 BPM으로 접음. 첫 타일 전은 하이햇 카운트인. 합성 소리라 아트코어는 분위기만. 파일 이름 `orbit-<장르>-<seed>.wav`, 앞 것 하나만 남김.
- #101 공개 맵 모두 지움 (사용자: 튜토리얼부터 다시 만들기로): 내장 데모 5개(`demos.ts` — 이제 테스트용으로만, 목록에 안 넣음)와 `public/levels/`의 포함 레벨 9개(geom·jemok-*·m1~m5·example) 삭제, `index.json` = []. 지우기 전 상태는 bc57cae (#100). 빈 목록 안내 문구·방향키 가드. 온라인(Firestore) 레벨은 올린 사람만 지울 수 있어 손대지 않음.
- #100 **영구 목록**(권한은 #131에서 '-MAFD' 계정으로 바뀜): 레벨 선택 하단·에디터 위 '영구 추가' → 비밀번호(사용자가 앎 — 코드엔 SHA-256('orbit:'+비밀번호)만, 화면 잠금 수준이라고 사용자가 정함) → Google 로그인 → 온라인에 올리기(`uploadLevel`, 이미 내가 올린 온라인 레벨이면 생략) → `featured/{레벨 id}` 문서 {by, at}. 모든 사람의 레벨 선택 화면이 시작할 때 `listFeatured`로 레벨 정보만 받아 '고정' 태그로 보이고, 고르면 음원·그림을 받는다(`remote`). '영구 목록에서 빼기'(비밀번호)는 추가한 계정만 (firestore.rules `featured`: 읽기 누구나, 만들기 = 그 레벨을 올린 사람, 지우기 = 추가한 사람). 에뮬레이터 시험: 규칙 파일과 auth·firestore 포트가 든 firebase.json이 있는 폴더에서 `npx firebase-tools@15 emulators:exec --project demo-orbit --only firestore,auth` + `vite build --mode emulator` (저장소 firebase.json엔 emulators 설정이 없어 auth가 안 뜬다, 규칙 없는 폴더에서 돌리면 규칙이 안 걸린다).
- #99 에디터 '카메라 계속 회전': n번 타일부터 m번 타일까지 p도를 일정한 속도로 (`editorOps.spinCamera` — n번 타일에 카메라 이벤트 1개: 회전 = 그때 각도(앞 카메라 이벤트의 마지막 회전값) + p, 길이 = n~m 시간을 n번 타일 BPM 박으로, 이징 linear. 도중 BPM이 바뀌어도 m번 타일에 끝남). 카메라 회전 값은 '최종 각도'다.
- #98 에디터: 자동 플레이·무적 모드 체크를 플레이테스트 버튼 바로 아래로 (`playtestBox`, 오른쪽 도구 칸 맨 아래라 장식 많은 맵에서 내려가기 힘들었다)
- #97 에디터 '마법진 정박': n번 타일부터 m번 타일까지 **치는 순간이 모두 정박**에 오게 (원작 에디터 가이드 'magic shape' = 각도가 제각각인 모양을 180° 직선을 정박으로 치듯: BPM = 기준 × 회전각/180) — 속도 변경은 n~m−1 타일에 넣고 m번 타일에 원래 BPM을 되돌림(예전 #96은 끝 타일까지 넣어 하나 더 갔다). 기준 BPM을 비우면 범위 안 속도 변경을 뺀 n번 타일의 BPM (같은 범위에 다시 눌러도 결과가 같다). 기본 간격 '정박(1박)'.
- #96 그림 미리 올리기·배경 그림 캐시·일시정지 '화면이 이상해요' 진단 (사용자: 거의 모든 원작 맵이 처음부터 이상하고 갈수록 심해짐, 그림이 늦게 뜨거나 흐림). 시작 전 '그림 불러오는 중' 표시, 진단 창에 그림 메모리/예산·기다리는 그림·미리 올림 상한·기기 정보·fps. `__orbitStats.img` (loaded·upgraded·cap·waiting 등).
- #96 (같은 PR) 에디터 '박자 맞추기 (마법진)': 시작~끝 타일을 '한 타일 = N박'(기준 BPM, 비우면 범위 직전 BPM)에 맞게 타일마다 속도 변경(SetSpeed BPM)을 넣는다 — BPM_i = 기준 × (회전/180 + 쉼·홀드) ÷ (목표 + 쉼·홀드), 미드스핀(회전 0)·마지막 타일은 건너뜀, 범위 뒤 타일은 원래 BPM으로 되돌림(배율 속도 변경은 절대 BPM으로 바꿈) (`editorOps.fitRhythm`). '박자 유지' 체크(localStorage `orbit.editor.keepRhythm`): 각도 칸·방향 패드·Shift+방향키로 각도를 바꾸면 그 타일·다음 타일 길이가 그대로이게 속도 변경 자동 (`keepTiming`).
- #95 플레이 오버레이 (설정에서 켜고 끔, 기본 켜짐): '진행 정보'(진행도·정확도·절대 정확도·콤보·현재/남은/총 타일 수·음악 시간 — 사용자가 보낸 원작 Overlayer 화면처럼, 0.1초마다 `GameHud.setStats`), '판정 계기판'(가로 막대: 왼쪽 빠름·오른쪽 느림, 판정 구간 경계는 `meterPos`/`METER_ZONES`로 늘 같은 자리, 눈금 3초 동안 흐려짐, 평균 화살표, 아래 판정 수 7개). `PlayStats.counts()` 캐시(매 프레임 정확도 계산이 긴 곡에서 전체를 세던 것)·`combo`.
- #94 시작 카운트다운(3·2·1) 중 입력 무시 (첫 타격 판정 창 전 누르기는 너무 빠름·과부하·키 제한에 안 넣음)
- #93 선명함·성능: 필터 층은 늘 화면 해상도(흐림 단계만 1/2~1/8 해상도), 자동 화질 되돌리기, 장식 그림 빠른 고해상도 다시 올리기, lowgpu 사흘만, 뒤 버퍼는 섞기 모드 레벨에서만 (사용자 태블릿 Phantigma 녹화: 타일·배경이 뿌옇고 뭉개짐)
- #92 등장 전 타일의 불투명도 이동은 0에서 시작 (Cardboard 마지막 마법진에 지난 마법진처럼 보이던 겹침)
- #91 이 인계 문서 전면 갱신 + `scripts/` 시험 도구(한 파일 빌드·스크린샷·성능·메모리)
- #90 태블릿 성능: 격자 타일 찾기, PixiJS 8.21→8.23, 고주사율 60fps 고정, 설정 '프레임 표시' (화면 모습 그대로, CPU 4배 느리게 계산 시간 30~50% ↓)
- #89 멀티프레스 (같은 프레임 여러 키, 멀티프레스 게이지), #88 과부하 (원작 실패 게이지, 이른 입력은 모두 너무 빠름)
- #87 KeyLimiter (키 개수 제한), #86 QuomodocunquizE: 확장 필터·충격파 셰이더·그림 없는 입자
- #85 미드스핀 위 홀드, #84 홀드 길이·미끄러지는 축 행성·홀드 막대
- #83 ScaleRadius 간격·RepeatEvents Floor·100% 초과 불투명도·작은 BPM 변화 아이콘 생략
- #82 이벤트 지연 = 이벤트 타일 BPM(#80 되돌림)·MoveCamera 축별, #81 타일별 조건 연출·SetObject 스타일·MoveDecorations relativeTo·미드스핀 규칙 확정·HUD 진행/정확도/절대 분리
- #80 행성 따라가는 장식·오브젝트를 진짜 타일 모양으로, #79 미드스핀 제자리(→#81 되돌림)·예각 모서리 둥글게, #78 AnimateTrack 박 수를 그 이벤트 BPM으로, #77 미드스핀 되돌림
- #76 탭 꺼짐 진단(`src/diag.ts`)·WAV 읽기 빠르게, #75 긴 곡 메모리 (낮은 표본율 디코딩, WAV 직접 읽기: 1.7GB→0.5GB)
- #74 PositionTrack·긴 합성 비트 빠르게, #73 오브젝트 스타일·번호 없는 오브젝트, #72 조건 연출·0바퀴 홀드·AutoPlayTiles·SetPlanetRotation, #71 인계 문서 첫판

**판정·보정·화면 (#41~#70)**
- #70 판정 창을 원작 각도 기준으로 (예전 ms 고정 창은 보통 BPM에서 원작보다 약 2배 좁았음)
- #69 보정 키보드 조작, #68 에디터 플레이테스트 무적 모드 + 결과 화면, #67 절대정확도, #66 무적 모드
- #65 Plum - Timeline: 잔상·음수 angleOffset·화면 전체 빛 번짐, #64/#63 AnimateTrack 기본값 무시
- #62/#61 장식 그림 화면 크기 기준 로딩·메모리 예산·카메라 장식 줌·입자 크기 (Phantigma 실제 그림)
- #60 MultiPlanet 3행성, #59 BIKE 검은 화면(가림막·산 장식·Sharpen), #58 Phantigma 확장 필터·배경 층 필터·NeonLight
- #57 대회 판정 규칙, #56 가시성(트랙 외곽선·행성 강조), #55 쉼표 빠진 .adofai, #54 .adofai 고르기
- #51~#52 보정 개편 (기기별 오프셋, 드럼 탭, 2단계 화면 맞추기), #48~#45 원작 16:9 화면 맞춤·회전·전체 화면
- #49~#50/#23 Hello (BPM) 2025 지원·녹화 비교, #44/#36 폰 WebGL 끊김·텍스처, #41 화질 자동 조절

**그 이전**: 기본 게임(궤도 회전·판정·타일), 레벨 에디터(방향 패드·타임라인·파형), 곡에서 자동 생성, 동영상→mp3 변환, 온라인(Firebase 로그인·업로드·순위·동기화).

**시험한 원작 레벨**: linear ring - deleted [Featured](718타일, 75.5 BPM, 4096px 그림 3장·필터 785개), Sonder - Shirobon(879타일, 244 BPM, 복도 벽 장식 맵), Hello (BPM) 2025/2026, Phantigma(AWC2026 결승 타이브레이커, 대회판·일반판), BIKE - Tanger, Plum - Timeline, R(원작 월드), Once Forgotten, Nothing Remains(AWC2026, 'ofnr', 13330타일, 10분 반, wav), Camellia - QuomodocunquizE(6450타일), Cardboard Box - The Limit Does Not Exist(1360타일, zip에 backup.adofai 같이 있음 — backup 아닌 쪽을 고름), katagiri - CAT ROTATION(AWC2026, 2544타일, 262 BPM, main·backup 같은 내용), 메가믹스(10분, 사용자가 잘 된다고 보고).

## 8. 현재 상황 / 남은 일 (2026-11 기준)

### 사용자 응답 대기
- **'원작 맵 상태가 전체적으로 이상함'** (사용자: 거의 모든 맵, 연출(배경·장식·필터)·타일 안 보임/깜빡임, 처음부터 계속, 같은 맵도 정상일 때가 있어 맵 파일을 못 고름. 추가 답: PC·태블릿 둘 다, zip을 방금 불러와도, 처음부터 이상하고 중간부터 점점, 그림이 늦게 뜨거나 흐림). 이 컨테이너의 그림 적은 맵(Cardboard·QuomodocunquizE·ofnr)으로는 재현 안 됨 → 그림 불러오기 방식(처음 보일 때 불러오기·화면 크기만큼·시간 지나면 내리기)과 배경 그림 다시 불러오기를 원인으로 보고 #96에서 고침. **#96 뒤에도 이상하면** 일시정지 → '화면이 이상해요' 캡처(그림 메모리·기다리는 그림·화질·기기 정보)를 받아 볼 것. 타일 깜빡임은 그래픽 메모리 부족(WebGL 꺼짐)일 수 있음 — 진단 창의 '⚠ 그래픽 메모리 부족' 줄 확인.
- **#93 뒤 태블릿 Phantigma 70~74% 장면**: 타일·배경이 선명해졌는지, '프레임 표시' 숫자(특히 '화질 −N'이 뜨는지). 하얀 장면이 원작과 다르면 원작 녹화.
- **태블릿 프레임 측정**: #90 뒤 태블릿에서 설정 '프레임 표시'를 켜고 끊기는 장면의 숫자 캡처를 부탁함. 그리기 ms가 크면 → 다음 성능 단계(아래), 계산 ms가 크면 → 그 장면 프로파일링(`scripts/perf.mjs … prof`).
- **태블릿 탭 꺼짐 (ofnr)**: 메가믹스(10분, 압축 음원)는 되고 ofnr(10분 반, wav)는 #75 뒤에도 '불러오고 튕김'. 다시 열면 뜨는 진단 창('지난번에 ○○ 단계에서 멈췄어요') 캡처 대기.
- **보정 피드백**: 판정이 원작 기준(#70)으로 바뀌어 다시 보정해 보도록 안내함.
- QuomodocunquizE: 사용자의 원작 녹화·zip(그림 포함)을 받으면 더 대조. 지금은 .adofai만 받음.

### 성능 다음 단계 (#90·#93에서 화질 그대로인 것만 함)
- #93 효과는 이 컨테이너(소프트웨어 GPU)에서 잴 수 없었다 — 사용자 태블릿 '프레임 표시' 숫자로 확인할 것.
- (#126에서 함: 색 행렬·잡음을 왜곡 셰이더에 합침, 쓰는 효과만 컴파일, '그래픽 품질' 설정.) 남은 것: 흐림(SoftBlur)도 합치기는 어려움(여러 번 그려야 하는 효과), 빛 번짐(GlowFilter: 추출 + Kawase 3·5번)은 '낮음'에서만 끔.
- 장식 많은 맵은 장식 수 자체(겹쳐 그리는 큰 그림)가 무거울 수 있음 — 태블릿 '프레임 표시' 숫자 필요.
- Phantigma 113~115초 하얀 장면(타일이 흰 바탕에 묻힘)은 장식 그림(빛·원형 그라데이션) 때문 — 원작 녹화를 받아 같은지 볼 것.
- WebGPU 렌더러 (`screenfx.ts`의 GLSL 셰이더 3개를 WGSL로도), 그리기를 Worker(OffscreenCanvas)로 — 큰 작업.
- 판정은 입력 이벤트 시각(`event.timeStamp`) 기준이라 프레임이 떨어져도 판정은 밀리지 않는다 — 성능 작업은 화면 부드러움 문제.

### 알려진 문제
- **타일 이동(MoveTrack) 중 공이 타일을 따라가는 시각적 오류** — 사용자가 보고. 공을 착지 위치에 고정하는 수정을 넣었다가 되돌림 (트랙 전체가 미끄러지는 연출은 원작도 공이 따라갈 수 있어 확신 없음). 어느 레벨·몇 초인지와 원작 녹화를 받아 비교한 뒤 고칠 것.
- 배경(BGA): Phantigma 29초 근처 회색 장면, 152초 카메라 줌/위치, 145초 만화 집중선 과함, 전체 채도가 원작보다 낮음. Plum - Timeline은 구름 위치(카메라 구도), 타일 반투명도.
- ofnr: 행성 색(원작 녹화는 흰색, 플레이어 설정일 수 있음). 3:18 무지개 고리는 플레이어 설정 효과로 보여 구현 안 함.
- QuomodocunquizE: 3:05 근처 회색은 맵의 11% 흰 번쩍임(의도된 것).

### 미구현 원작 기능
- 원작 정확도(Accuracy)는 100%를 넘는다 (사용자 화면 104.07%, 그때 절대 정확도 99.19%) — 완벽마다 덧붙는 보너스로 보이나 공식 확인 못 함 (한 자료: '최대 100% + 클릭 수 × 0.01%', 사용자 숫자와 안 맞음). 우리 정확도는 100%가 최대.
- 필터 SuperComputer(QuomodocunquizE에 한 번), Vision 계열 일부, 레거시 LightWater·OilPaint는 비슷한 효과로 대체(Waves·Posterize).
- SetHitsound 게임 소리, 홀드 소리, 조건 연출로 부른 PlaySound의 소리, MultiPlanet 4개 이상, FreeRoam.

### 긴 곡 메모리 (참고)
- 음원 없을 때 합성 비트: 킥·하이햇 파형 재사용, 5분 넘으면 16kHz → 불러오기 15초 → 1.4초.
- 음원 디코딩 `AudioEngine.decodeBytes(u8, 곡 길이)`: 디코딩 결과가 예산(폰 120MB / PC 400MB)을 넘으면 표본율을 낮춘다(최저 22.05kHz). WAV는 `src/audio/wav.ts`로 직접 읽음 (브라우저 디코더는 원래 표본율로 다 푼 뒤 줄여 중간 메모리가 1GB를 넘었다). 그 밖은 OfflineAudioContext(낮은 표본율).
- 꺼짐 진단 (`src/diag.ts`): 무거운 단계마다 `localStorage orbit.lastStep`에 기록하고 끝나면 지운다. `done(이름…)`은 그 단계일 때만 지운다 (미리듣기 디코딩이 플레이 단계 기록을 지우던 경쟁).
- 측정: `scripts/memory.mjs` (ofnr: 렌더러 최고 약 540MB, Pixel 7 흉내).

## 9. 클라우드 환경에서 겪은 것 (도구 메모)

- GitHub: `gh` CLI 없음 → GitHub MCP 도구(`mcp__github__*`) 사용. owner `XKV7`, repo `tester`. PR 만들기·스쿼시 머지·Actions 실행 목록 모두 이걸로 했다.
- (2026-11 말) GitHub MCP 도구가 없어지고 `gh api`(REST)로 바뀜. 저장소 이름이 `XKV7/orbit`으로 바뀐 뒤 `gh api repos/XKV7/tester/...`는 '숫자 ID 경로 미지원', `repos/XKV7/orbit`은 '이 저장소 GitHub 접근 미허용'으로 거절됐다 — `git push`(브랜치)는 됨. 사용자가 claude.ai에서 GitHub 연결·Claude 앱 설치로 `XKV7/orbit` 접근을 허용해야 PR·머지가 된다. 허용 없이 다른 길로 돌아가지 말 것. → 사용자가 모든 저장소 접근을 허용한 뒤 `add_repo`(owner `XKV7`, repo `orbit`, access `push`)로 세션에 붙이니 `gh api repos/XKV7/orbit/...`(PR 만들기·머지·Actions 조회)가 됐다. 새 세션이면 먼저 `gh api repos/XKV7/orbit`로 확인하고 막히면 `add_repo`.
- `git push`로 **태그는 거절**됐다(프록시가 끊음) → 백업은 MCP `create_branch`로 브랜치를 만들었다.
- 네트워크: `adofai.fandom.com`, `cloud.adofai.gg`는 막혀 있었다 (환경 설정에서 허용 필요). GitHub·npm은 됨.
- 긴 `sleep`은 막힘 → 배포를 기다릴 땐 Actions 실행 상태를 다시 조회하거나 until-루프.
- 미리보기 서버는 `(nohup npx vite preview --port 4175 --strictPort > <로그> 2>&1 &)`로 띄운다. 컨테이너가 바뀌면 다시 띄워야 한다.
- 컨테이너에 GPU가 없어 그리기 시간·GPU 메모리는 잴 수 없다 → 실제 기기 측정은 사용자에게 '프레임 표시'·진단 창 캡처를 부탁한다.
- 시험용 임시 테스트 파일을 `tests/` 안에 두면 tsc가 깨진다 → 저장소 밖에 둔다.
- **구글 드라이브** (2026-12, 사용자 학교 계정 연결): 폴더 'adofai maps'(id `1As5QTYzg3VNeg_DeSMDJ6cnz5UvbJCOy`)에 원작 맵 zip 38개. `mcp__Google_Drive__search_files`(`parentId = '…'`)로 목록, `download_file_content`로 받으면 tool-results 폴더에 파일로 저장된다(문맥에 안 들어옴) → 저장소 밖 임시 폴더로 옮겨 쓴다. **10MB 넘는 파일은 받을 수 없다**(구글 제한, 다시 해도 같음) — 큰 맵은 사용자에게 채팅으로 받기. 받은 15개(Mad Piano Party·My Piano is Escaping·Maelstorm·R·소실·scam·Avalanche·Avalanche Remake·Timeline·Turkish March·Prominence·Machinegun Psystyle·Sonder·You and Me·vivid)는 2026-12-02 일괄 점검: 변환 경고 0, 자동 플레이 전부 완벽·놓침 0, 페이지 오류·WebGL 꺼짐·그림 누락 0 (scratchpad `scan2/scan.mjs`: 끝까지 자동 플레이 + 10초마다 화면·상태 기록). Prominence 0:44 검은 화면은 맵의 페이드, Sonder 중반 타일 안 보임은 맵 설정(트랙 색 투명도 25%·MoveTrack 불투명도 0).

## 10. 사용자에 대해

- 짧은 한국어로 요청한다 ("원작처럼 만들어줘", "나머지 고쳐줘"). 오타가 섞이기도 한다. 목표는 늘 **원작과 똑같이** — 원작 녹화와 대조한 근거를 보고에 넣으면 좋아한다.
- 원작 레벨(zip/.adofai)과 폰으로 찍은 원작 녹화·캡처를 보내 준다. PC와 태블릿에서 플레이한다.
- 머지·배포는 상시 허락. 큰 변경 전에는 백업을 남긴다.
