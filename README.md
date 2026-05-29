# 산업안전보건관리비 AI 계산기

견적서(PNG/JPG/PDF)를 업로드하면 Gemini 2.5 Pro로 항목을 분석하고 산업안전보건관리비를 계산합니다.

## 로컬 실행

**필요:** Node.js 20 이상

```bash
npm install
npm run dev
```

브라우저: **http://localhost:3000**

- 각 사용자가 **본인 Gemini API 키**를 화면에서 입력·저장 (localStorage)
- 키 발급: https://aistudio.google.com/apikey

## Render 무료 배포 (권장)

카드 없이 시작할 수 있는 **무료 Web Service**입니다.  
서버에 API 키를 넣지 않아도 되며, 방문자가 각자 키를 입력해 사용합니다.

### 방법 A — Blueprint (`render.yaml` 사용)

1. GitHub에 코드 푸시
2. [Render](https://render.com) 가입 → **New +** → **Blueprint**
3. 저장소 연결 → `render.yaml` 자동 인식 → **Apply**
4. 배포 완료 후 `https://safecalc.onrender.com` 형태의 URL 확인

### 방법 B — 수동 Web Service

1. Render → **New +** → **Web Service** → 저장소 연결
2. 설정:
   - **Runtime:** Node
   - **Build Command:** `npm install && npm run build`
   - **Start Command:** `npm start`
   - **Environment:** `NODE_ENV` = `production`
   - `GEMINI_API_KEY`는 **설정하지 않음**
3. **Instance Type:** Free

### 참고

- 무료 플랜은 **15분 미사용 시 슬립** → 첫 접속이 30초~1분 걸릴 수 있음
- Gemini API 비용은 **각 사용자 본인 키**로 과금

---

## (선택) Firebase 배포

Cloud Functions는 **Blaze(카드 등록)** 가 필요합니다. 카드 없이 무료로 쓰려면 Render를 사용하세요.

```bash
npm run firebase:deploy
```

자세한 내용은 `firebase.json`, `functions/` 폴더를 참고하세요.
