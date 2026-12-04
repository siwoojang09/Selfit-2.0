# 실사 사진 기반 슬랙스 에셋 빌드

`assets/wide-trousers.glb`는 무신사 상품 5746364(무신사 스탠다드 엑스트라 와이드
투 턱 히든 밴딩 슬랙스 [미디엄 그레이])의 상품 사진에서 만든 에셋입니다. 앱은 이
파일을 `GLTFLoader`로 읽어 옷의 표면으로 쓰고, 핏·사이즈·보행 변형은 실측 패턴
(`measured-pants.mjs`)이 계산합니다. 청바지(`washed-denim-medium-blue`)와 같은
파이프라인이며, 원단 물성만 수팅 울(`denim-physics.mjs`의 `slacks` 프리셋)입니다.

## 파이프라인

    photos.py      모델 착용 컷에서 슬랙스만 분리하고, 행마다 실루엣·중심·다리 틈을 잰다
    dump_pieces.py 실제 패턴 빌더를 헤드리스(QuickJS)로 돌려 조각별 정점/UV를 뽑는다
    atlas.py       각 행의 안내선에 맞춰 정·후면 사진을 원통형 아틀라스로 굽는다
    glb.py         메시 + 텍스처를 하나의 바이너리 glTF 2.0으로 묶는다
    preview.py     GLB를 소프트웨어 래스터라이저로 그려 브라우저 없이 눈으로 검사한다

## 실행

    python3 tools/photo-slacks/photos.py       # 사진 분리 (원본: downloads/musinsa-5746364/)
    python3 tools/photo-slacks/dump_pieces.py  # 패턴 형상 덤프 (esbuild + QuickJS)
    python3 tools/photo-slacks/atlas.py        # 아틀라스·노멀·러프니스
    python3 tools/photo-slacks/glb.py          # assets/wide-trousers.glb
    python3 tools/photo-slacks/preview.py front

중간 산출물은 `.devtest/photo-slacks/`에 남습니다(저장소에는 올리지 않음).

## 착용 컷에서 옷만 떼어내기

이 상품은 플랫레이가 없고 모델 착용 컷만 있습니다. 그래서 경계선을 사람이 정합니다:
`photos.py`의 `FRAMES`가 컷마다 허리단 윗줄·밑단 줄·밑위 줄(`top`/`hem`/`crotch`)과
니트 소매가 실루엣에 붙는 구간(`cap`), 손이 얹힌 구간(`hand`)을 직접 지정합니다.
실루엣은 회색 원단만 남기는 색 판정으로 뽑고, 손이 가린 힙은 같은 행의 반대쪽
원단을 비춰 채웁니다.

## 아틀라스 규약

한 장의 아틀라스가 다리 하나의 360도를 담습니다. u = 각도/2π 그대로이며

    0.00–0.25  정면, 중심 → 바깥 솔기
    0.25–0.50  후면, 바깥 솔기 → 뒤 중심
    0.50–0.75  후면, 뒤 중심 → 안쪽 솔기
    0.75–1.00  정면, 안쪽 솔기 → 중심

밑위 위(좌판)에서는 한 줄이 정·후면 판 전체 폭을 덮고, 밑위 아래(다리)에서는 그
다리의 보이는 반쪽만 덮습니다. 두 매핑은 패턴의 fork 값으로 이어 붙입니다.

밑위에서 이 두 매핑이 바뀌면 스튜디오 조명의 양이 달라져 허벅지에 가로선이 생기므로
`atlas.py`가 스트립별 행 밝기를 완만한 목표에 맞추고, 그 구간을 세로로 흐립니다.
뒷면은 니트 스웨터가 허리단 위를 덮고 있어 그 행들을 정면 사진의 같은 허리단으로
채웁니다(허리단은 한 바퀴 같은 천이라 앞뒤가 같습니다).

## 캐시와 버전

`photo-denim.mjs`의 `ASSET_VERSION`은 GLB를 다시 구울 때 함께 올립니다. GitHub Pages가
파일을 10분간 캐시하므로, 버전을 올리지 않으면 새 원단 대신 예전 파일이 로드됩니다.

스크립트도 같은 이유로 빌드 버전을 붙입니다. 지금은 모든 로컬 모듈 import와
`fitting.html`·`index.html`의 스크립트 태그가 같은 문자열(`?v=...`)을 달고 있습니다.
이 모듈들을 고쳐 배포할 때는 **모든 파일의 문자열을 함께 올려야** 하며, 같은 URL로 두 번
배포하면 브라우저가 예전 스크립트를 계속 씁니다.

`document.documentElement.dataset.denim`에 마지막 적용 상태가 남습니다: `loading`
(에셋을 기다리는 중), `parsing …`, `worn 2 …`, `mismatch`(조각 수가 맞지 않음),
`failed …`. 브라우저에서 `document.documentElement.dataset.denim`으로 확인합니다.
