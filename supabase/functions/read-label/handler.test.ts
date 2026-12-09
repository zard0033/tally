/* read-label 安全外殼的驗證。跟著專案既有的 `npx vitest run` 跑（vitest 預設 include 撿得到本檔），
   CI 的那一步也會跑到——測試住在真正會被執行的地方，不是另開一支要人記得跑的腳本。

   為什麼是 vitest 而不是 `supabase functions serve` 或 `deno test`：本機三樣都沒有
   （deno、supabase CLI、docker 皆未安裝，`which` 實測），起不了那條路。改為直接 import handler
   驗，行為差別只在少了 Deno.serve 的 HTTP 傳輸層——被驗的判斷邏輯是同一份。

   差分設計（這才是重點）：四條路只有 **token 不一樣**，key、JWKS、handler 全同。
   過期那條刻意用**同一把有效 key** 簽，所以它被擋下只可能是 exp；缺／壞 JWKS 回的是 500 不是 401，
   401 因此只剩「驗證失敗」一個成因，不會有「別的錯誤碰巧也回 401」的假綠。 */
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { SignJWT, exportJWK, generateKeyPair, type JWK } from 'jose'
import { AI_MODELS, CATEGORIES, ESTIMATE_FIX_PROMPT, ESTIMATE_PROMPT, fixInput, handleRequest, MAX_FIX, MOD_CODES, VISION_MODELS } from './handler.ts'
import { FOOD_CATEGORIES } from '../../../src/lib/categories.ts'
import * as front from '../../../src/lib/aiModels.ts'
import * as frontMods from '../../../src/lib/portionMods.ts'

const now = () => Math.floor(Date.now() / 1000)

/** 專案的真 key（模擬 Supabase 的 JWT signing key），與它對應的 JWKS。 */
const projectKeys = await generateKeyPair('ES256')
/** 攻擊者自備的 key：格式完全正確、簽得漂亮，但不在 JWKS 裡。 */
const foreignKeys = await generateKeyPair('ES256')

async function toJwks(publicKey: CryptoKey): Promise<string> {
  const jwk: JWK = await exportJWK(publicKey)
  // kid／alg 是 createLocalJWKSet 選 key 的依據，缺了會選不到。
  return JSON.stringify({ keys: [{ ...jwk, kid: 'test-key', alg: 'ES256', use: 'sig' }] })
}

const JWKS = await toJwks(projectKeys.publicKey)

function sign(
  key: CryptoKey,
  claims: Record<string, unknown>,
  { iat, exp }: { iat: number; exp: number },
): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
    .setIssuedAt(iat)
    .setExpirationTime(exp)
    .sign(key)
}

const validClaims = { sub: '11111111-2222-3333-4444-555555555555', aud: 'authenticated', role: 'authenticated' }

/** 測試用的 OpenRouter key。它是這份測試裡的「祕密」：任何回應含到它就是洩漏。 */
const OR_KEY = 'sk-or-v1-test-secret-must-never-leak'
/** 前端會送的那個形狀（長度無所謂，形狀才是被驗的東西）。 */
const IMAGE = `data:image/jpeg;base64,${'A'.repeat(120)}`
const SITE = 'https://zard0033.github.io'

function post(token?: string, body?: unknown, origin?: string): Request {
  return new Request('https://example.test/read-label', {
    method: 'POST',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(origin ? { Origin: origin } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  })
}

/** 非 POST 的請求（method 閘用）。 */
function request(method: string, token?: string, origin?: string): Request {
  return new Request('https://example.test/read-label', {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(origin ? { Origin: origin } : {}),
    },
  })
}

const validToken = () => sign(projectKeys.privateKey, validClaims, { iat: now(), exp: now() + 3600 })

/** 把 fetch 換成回指定 body／status 的假上游，回傳 spy 供斷言「打了什麼出去」。 */
function stubUpstream(body: string, status = 200) {
  const spy = vi.fn(async () => new Response(body, { status }))
  globalThis.fetch = spy as unknown as typeof fetch
  return spy
}

/** OpenRouter 成功回應的形狀：模型的字串塞在 choices[0].message.content。 */
const upstreamReply = (content: string) => JSON.stringify({ choices: [{ message: { content } }] })

const GOOD_READING = '{"name":"伯朗奶茶-減糖香濃原味(三合一)","basis":"per_serving","serving_g":17,"kcal":82,"protein_g":0.4,"fat_g":3.6,"carb_g":12.1}'

/* 「不呼叫外部服務」用機器證明，不靠讀 code 宣稱：任何路徑只要碰 fetch 就炸。
   要驗成功路徑的測試自己用 stubUpstream 換掉它——換不掉就代表那條路真的不該外呼。 */
const originalFetch = globalThis.fetch
beforeEach(() => {
  globalThis.fetch = vi.fn(() => {
    throw new Error('測試中不得有任何對外呼叫')
  }) as unknown as typeof fetch
})
afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('read-label 安全外殼', () => {
  it('① 完全沒有 Authorization header → 401，且沒有對外呼叫', async () => {
    const res = await handleRequest(post(), JWKS, OR_KEY)
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: '未授權' })
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('② 亂寫的 token → 401', async () => {
    // 亂寫的 token 只能是 ASCII：HTTP header 是 ByteString，塞中文根本組不出 Request（實測撞到）。
    const res = await handleRequest(post('not.a.valid.jwt'), JWKS, OR_KEY)
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: '未授權' })
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('③ 過期的 token（同一把有效 key 簽，只有 exp 不同）→ 401', async () => {
    const expired = await sign(projectKeys.privateKey, validClaims, { iat: now() - 7200, exp: now() - 3600 })
    const res = await handleRequest(post(expired), JWKS, OR_KEY)
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: '未授權' })
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('④ 別的 key 簽出來的合法格式 token → 401（簽章驗證真的有在做）', async () => {
    const forged = await sign(foreignKeys.privateKey, validClaims, { iat: now(), exp: now() + 3600 })
    const res = await handleRequest(post(forged), JWKS, OR_KEY)
    expect(res.status).toBe(401)
  })

  it('⑤ 沒有 sub 的 token → 401（不是某個使用者就不放行）', async () => {
    const noSub = await sign(projectKeys.privateKey, { aud: 'authenticated', role: 'anon' }, { iat: now(), exp: now() + 3600 })
    const res = await handleRequest(post(noSub), JWKS, OR_KEY)
    expect(res.status).toBe(401)
  })

  /* ⑥ 原本斷言的是「驗過→回佔位假資料」。佔位那半正是這一輪被換掉的東西，所以這條測試跟著它走：
     形狀斷言原樣保留，資料來源從 STUB_READING 換成（被 stub 的）模型輸出。 */
  it('⑥ 有效 token → 200 且回固定形狀的讀數', async () => {
    stubUpstream(upstreamReply(GOOD_READING))
    const res = await handleRequest(post(await validToken(), { image: IMAGE }), JWKS, OR_KEY)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(Object.keys(body).sort()).toEqual(
      ['basis', 'carb_g', 'fat_g', 'kcal', 'name', 'protein_g', 'serving_g'],
    )
    expect(body.basis).toBe('per_serving')
    expect(typeof body.kcal).toBe('number')
    expect(body.name).toBe('伯朗奶茶-減糖香濃原味(三合一)')
  })

  it('⑦ SUPABASE_JWKS 缺／壞 → 500 而不是 401（讓 401 只剩驗證失敗一個成因）', async () => {
    const valid = await sign(projectKeys.privateKey, validClaims, { iat: now(), exp: now() + 3600 })
    const missing = await handleRequest(post(valid), undefined, OR_KEY)
    expect(missing.status).toBe(500)
    expect(await missing.json()).toEqual({ error: '服務設定不完整' })

    const broken = await handleRequest(post(valid), '{ 不是 JSON', OR_KEY)
    expect(broken.status).toBe(500)
  })

  it('⑧ 錯誤回應只有一個 error 欄位，不夾帶 stack／環境變數內容', async () => {
    const res = await handleRequest(post('broken-token'), JWKS, OR_KEY)
    const body = await res.json()
    expect(Object.keys(body)).toEqual(['error'])
    const text = JSON.stringify(body)
    expect(text).not.toContain('at ')
    expect(text).not.toContain(JWKS.slice(0, 20))
  })
})

/* CORS 與 method 閘。這兩件是前端要從 GitHub Pages 跨網域打進來才需要的，
   跟身分驗證是兩回事：CORS 只是瀏覽器端的輔助，真正的邊界永遠是上面那把 JWT。 */
describe('read-label 跨網域與 method', () => {
  it('⑨ OPTIONS preflight 不帶 Authorization 也要通，且回得出瀏覽器要的三個 header', async () => {
    for (const origin of ['https://zard0033.github.io', 'http://localhost:5500']) {
      const res = await handleRequest(request('OPTIONS', undefined, origin), JWKS, OR_KEY)
      expect(res.status).toBe(204)
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe(origin)
      expect(res.headers.get('Access-Control-Allow-Methods')).toContain('POST')
      expect(res.headers.get('Access-Control-Allow-Headers')).toContain('authorization')
      expect(globalThis.fetch).not.toHaveBeenCalled()
    }
  })

  it('⑩ 白名單外的 origin 拿不到 Access-Control-Allow-Origin（preflight 與正式請求都是）', async () => {
    // origin 只能是 ASCII：header 是 ByteString。
    for (const origin of ['https://evil.example', 'http://localhost:5501', 'null']) {
      const pre = await handleRequest(request('OPTIONS', undefined, origin), JWKS, OR_KEY)
      expect(pre.headers.get('Access-Control-Allow-Origin')).toBeNull()

      const real = await handleRequest(post(await validToken(), { image: IMAGE }, origin), JWKS, OR_KEY)
      expect(real.headers.get('Access-Control-Allow-Origin')).toBeNull()
    }
  })

  it('⑪ 錯誤回應也要帶 CORS header，否則瀏覽器讀不到 {error}、前端的手打退路就斷了', async () => {
    const res = await handleRequest(post(undefined, undefined, SITE), JWKS, OR_KEY)
    expect(res.status).toBe(401)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(SITE)
  })

  it('⑫ 非 POST 一律 405——帶著有效 token 的 GET 也一樣，且不呼叫 OpenRouter', async () => {
    for (const method of ['GET', 'PUT', 'DELETE']) {
      const res = await handleRequest(request(method, await validToken(), SITE), JWKS, OR_KEY)
      expect(res.status).toBe(405)
      expect(await res.json()).toEqual({ error: '只接受 POST' })
      expect(globalThis.fetch).not.toHaveBeenCalled()
    }
  })
})

/* 辨識這一段。上面的 fetch stub（一碰就炸）在這裡是主角：所有失敗路徑都必須在它面前活下來。 */
describe('read-label 辨識', () => {
  it('⑬ 偽造 token ＋ 完全合法的圖片 body → 401，且**一次 OpenRouter 都沒打**', async () => {
    const forged = await sign(foreignKeys.privateKey, validClaims, { iat: now(), exp: now() + 3600 })
    const res = await handleRequest(post(forged, { image: IMAGE }, SITE), JWKS, OR_KEY)
    expect(res.status).toBe(401)
    // 這條是驗證閘的機器證明：把 handler 的 jwtVerify 拿掉，這行就會轉紅（已實測）。
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('⑭ 驗過但 OPENROUTER_API_KEY 沒設 → 500 服務設定不完整，不外呼', async () => {
    const res = await handleRequest(post(await validToken(), { image: IMAGE }), JWKS, undefined)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: '服務設定不完整' })
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('⑮ body 不合法 → 400，尤其 image 不是 data: 影像時絕不代打（SSRF 閘）', async () => {
    const token = await validToken()
    const bad: unknown[] = [
      undefined, // 沒有 body
      '不是 JSON',
      {}, // 沒有 image
      { image: 'http://169.254.169.254/latest/meta-data/' }, // 要它去打內網
      { image: 'https://example.test/a.jpg' },
      { image: 'data:text/html;base64,PHNjcmlwdD4=' }, // 不是影像
      { image: 'data:image/svg+xml;base64,PHN2Zz4=' }, // SVG 不收
      { image: 123 },
      /* 超過上限。**跟著 handler 的 MAX_IMAGE_CHARS 走**——上線第一天就是因為那個常數
         拿本機 Pillow 的量測去設、而真機 canvas 吐出三倍大而撞牆（見 handler 該常數的註解）。
         這裡刻意寫死一個「明顯超過」的量而不是 import 常數：測試要驗的是「有界」這個行為，
         不是「界在哪個數字」——import 進來的話常數改了測試永遠跟著綠，就驗不到東西了。 */
      { image: `data:image/jpeg;base64,${'A'.repeat(2_500_000)}` },
    ]
    for (const body of bad) {
      const res = await handleRequest(post(token, body, SITE), JWKS, OR_KEY)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: '請求格式不正確' })
      expect(globalThis.fetch).not.toHaveBeenCalled()
    }
  })

  it('⑯ 成功路徑：打對端點與模型、圖片原樣帶上、key 只出現在對上游的 header', async () => {
    const spy = stubUpstream(upstreamReply(GOOD_READING))
    const res = await handleRequest(post(await validToken(), { image: IMAGE }, SITE), JWKS, OR_KEY)

    expect(spy).toHaveBeenCalledTimes(1)
    const [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${OR_KEY}`)
    const sent = JSON.parse(init.body as string)
    // v2.129：跟分類一樣走主模型＋備援（預設 deepseek 先、qwen 備援），model 與 models 一起送語意不明，只送陣列
    expect(sent.models).toEqual(['deepseek/deepseek-v4.1-flash', 'qwen/qwen3.7-flash'])
    expect(sent).not.toHaveProperty('model')
    // 只有估一筆關掉思考：讀標示沒重測過，照舊
    expect(sent).not.toHaveProperty('reasoning')
    expect(sent.messages[0].content[0].text).toContain('一律讀「每份」那欄')
    expect(sent.messages[0].content[1].image_url.url).toBe(IMAGE)

    expect(res.status).toBe(200)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(SITE)
    expect(await res.json()).toEqual({
      name: '伯朗奶茶-減糖香濃原味(三合一)',
      basis: 'per_serving', serving_g: 17, kcal: 82, protein_g: 0.4, fat_g: 3.6, carb_g: 12.1,
    })
  })

  it('⑰ 模型把 JSON 包在 ``` 裡也解得開；多出來的欄位不會跟著送給前端', async () => {
    stubUpstream(upstreamReply('```json\n{"name":"某某餅乾","basis":"per_100g","serving_g":null,"kcal":250,"protein_g":8,"fat_g":12,"carb_g":28,"note":"多的"}\n```'))
    const res = await handleRequest(post(await validToken(), { image: IMAGE }), JWKS, OR_KEY)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      name: '某某餅乾',
      basis: 'per_100g', serving_g: null, kcal: 250, protein_g: 8, fat_g: 12, carb_g: 28,
    })
  })

  /* 品名是**唯一一個讀不到也不算失敗**的欄位：數字才是難的部分（小字、反光、兩欄並列），
     品名使用者自己打很快，為了它丟掉六個正確的數字是本末倒置。這條鎖住那個取捨。 */
  it('⑳ 品名讀不到／型別不對只留白，不讓整次辨識失敗', async () => {
    const token = await validToken()
    const nums = '"basis":"per_serving","serving_g":17,"kcal":82,"protein_g":0.4,"fat_g":3.6,"carb_g":12.1'
    const cases = [
      `{${nums}}`,                    // 整個欄位沒回
      `{"name":null,${nums}}`,        // 明確填 null
      `{"name":"",${nums}}`,          // 空字串
      `{"name":"   ",${nums}}`,       // 只有空白
      `{"name":123,${nums}}`,         // 型別不對
      `{"name":{"a":1},${nums}}`,     // 型別不對
    ]
    for (const content of cases) {
      stubUpstream(upstreamReply(content))
      const res = await handleRequest(post(token, { image: IMAGE }, SITE), JWKS, OR_KEY)
      expect(res.status, content).toBe(200)
      const body = await res.json()
      expect(body.name, content).toBeNull()
      expect(body.kcal, content).toBe(82)
    }
  })

  it('㉑ 品名前後的空白會被去掉（模型常多回幾個空格）', async () => {
    stubUpstream(upstreamReply('{"name":"  伯朗奶茶  ","basis":"per_serving","serving_g":17,"kcal":82,"protein_g":0.4,"fat_g":3.6,"carb_g":12.1}'))
    const res = await handleRequest(post(await validToken(), { image: IMAGE }), JWKS, OR_KEY)
    expect((await res.json()).name).toBe('伯朗奶茶')
  })

  it('⑱ 模型回的讀數半殘或不是 JSON → 502 {error}，不把半組數字交給前端', async () => {
    const token = await validToken()
    const bad = [
      '看不清楚耶，這張圖太模糊了',
      '{"basis":"per_serving","serving_g":17,"kcal":82}', // 缺三個欄位
      '{"basis":"每份","serving_g":17,"kcal":82,"protein_g":0.4,"fat_g":3.6,"carb_g":12.1}', // basis 不在列舉內
      '{"basis":"per_serving","serving_g":17,"kcal":null,"protein_g":0.4,"fat_g":3.6,"carb_g":12.1}', // 讀不到就填 null
      '{"basis":"per_serving","serving_g":17,"kcal":"82","protein_g":0.4,"fat_g":3.6,"carb_g":12.1}', // 字串不是數字
      '[1,2,3]',
      'null',
    ]
    for (const content of bad) {
      stubUpstream(upstreamReply(content))
      const res = await handleRequest(post(token, { image: IMAGE }, SITE), JWKS, OR_KEY)
      expect(res.status).toBe(502)
      expect(await res.json()).toEqual({ error: '辨識失敗' })
    }
  })

  it('⑲ 上游壞掉時，回給前端的 body 不含金鑰、不含上游原文、不含 stack', async () => {
    const token = await validToken()
    // 上游的錯誤訊息刻意把 key 和一段像 stack 的東西夾在裡面——只要有轉發就會被抓到。
    const leaky = JSON.stringify({
      error: { message: `Invalid API key: ${OR_KEY}`, stack: 'at handler (file:///x.ts:1:1)' },
    })
    const cases: (() => void)[] = [
      () => stubUpstream(leaky, 401),
      () => stubUpstream(leaky, 500),
      () => stubUpstream('<html>Bad Gateway</html>', 200), // 上游回的不是 JSON
      () => stubUpstream(JSON.stringify({ choices: [] }), 200), // 形狀不對
      () => {
        globalThis.fetch = vi.fn(() => {
          throw new Error(`fetch failed: Authorization: Bearer ${OR_KEY}`)
        }) as unknown as typeof fetch
      },
    ]
    for (const setup of cases) {
      setup()
      const res = await handleRequest(post(token, { image: IMAGE }, SITE), JWKS, OR_KEY)
      expect(res.status).toBe(502)
      const body = await res.json()
      expect(Object.keys(body)).toEqual(['error'])
      const text = JSON.stringify(body)
      expect(text).not.toContain(OR_KEY)
      expect(text).not.toContain('sk-or')
      expect(text).not.toContain('Invalid API key')
      expect(text).not.toContain('at ')
    }
  })
})

/* 分類模式（spec.md C 節「第三版」）：body 帶 foods 時改成純文字分類。驗證閘與辨識共用，
   這裡只驗分類自己的東西：輸入的界、提示詞帶了清單與界線、輸出的收斂。 */
describe('read-label 分類模式', () => {
  const FOODS = [
    { id: 1, name: '叉燒飯', vendor: '燒臘店' },
    { id: 2, name: '乳清', vendor: null },
  ]

  it('㉒ 清單與前端 src/lib/categories.ts 同一份（Edge Function 不能 import src，只能比對）', () => {
    expect(CATEGORIES).toEqual([...FOOD_CATEGORIES])
  })

  it('㉓ 成功：送純文字（沒有圖片）、提示詞帶清單與三條界線與品名店家，回 {results}', async () => {
    const spy = stubUpstream(upstreamReply('{"results":[{"id":1,"category":"便當"},{"id":2,"category":"蛋白質補充"}]}'))
    const res = await handleRequest(post(await validToken(), { foods: FOODS }, SITE), JWKS, OR_KEY)
    expect(res.status).toBe(200)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(SITE)
    expect(await res.json()).toEqual({ results: [{ id: 1, category: '便當' }, { id: 2, category: '蛋白質補充' }] })

    expect(spy).toHaveBeenCalledTimes(1)
    const [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${OR_KEY}`)
    const sent = JSON.parse(init.body as string)
    // deepseek 先（qwen 一批常逼近 45 秒逾時），出錯或限流才由 OpenRouter 換 qwen；model 與 models 一起送語意不明，只送陣列
    expect(sent.models).toEqual(['deepseek/deepseek-v4.1-flash', 'qwen/qwen3.7-flash'])
    expect(sent).not.toHaveProperty('model')
    const parts = sent.messages[0].content
    expect(parts).toHaveLength(1)
    expect(parts[0].type).toBe('text')
    const text: string = parts[0].text
    expect(text).toContain('便當、丼飯類、健康餐盒、麵食、水餃鍋貼、速食、早餐店、小吃、鍋物、熱炒燒烤、其他')
    expect(text).toContain('飲料、蛋白質補充、配菜、主食、點心')
    expect(text).toContain('便當＝')
    expect(text).toContain('丼飯類＝')
    expect(text).toContain('飯糰、握便當這類超商飯團歸主食')
    expect(text).toContain('早餐店是一整類')
    expect(text).toContain('健康餐盒＝')
    expect(text).toContain('{"id":1,"name":"叉燒飯","vendor":"燒臘店"}')
    expect(text).toContain('{"id":2,"name":"乳清","vendor":null}')
  })

  it('㉔ 清單外的值一律「其他」；前後空白去掉；沒問過的 id 丟掉、重複的 id 取第一筆、漏回的不補', async () => {
    const token = await validToken()
    const asked = [...FOODS, { id: 3, name: '鹽水雞', vendor: null }, { id: 4, name: '某某', vendor: null }]
    stubUpstream(upstreamReply(JSON.stringify({
      results: [
        { id: 1, category: '炸物' },
        { id: 2, category: 5 },
        { id: 3, category: ' 小吃 ' },
        { id: 1, category: '便當' },
        { id: 99, category: '便當' },
        { id: '4', category: '便當' },
      ],
    })))
    const res = await handleRequest(post(token, { foods: asked }), JWKS, OR_KEY)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      results: [{ id: 1, category: '其他' }, { id: 2, category: '其他' }, { id: 3, category: '小吃' }],
    })
  })

  it('㉕ 模型包 ``` 或省掉外層物件也解得開', async () => {
    const token = await validToken()
    for (const content of ['```json\n{"results":[{"id":1,"category":"便當"}]}\n```', '[{"id":1,"category":"便當"}]']) {
      stubUpstream(upstreamReply(content))
      const res = await handleRequest(post(token, { foods: FOODS }), JWKS, OR_KEY)
      expect(res.status, content).toBe(200)
      expect(await res.json()).toEqual({ results: [{ id: 1, category: '便當' }] })
    }
  })

  it('㉖ 輸入不合法 → 400，不外呼', async () => {
    const token = await validToken()
    const bad: unknown[] = [
      [],
      'abc',
      null,
      [{ id: 1.5, name: 'a', vendor: null }],
      [{ id: '1', name: 'a', vendor: null }],
      [{ id: 1, name: '', vendor: null }],
      [{ id: 1, name: '   ', vendor: null }],
      [{ id: 1, name: 3, vendor: null }],
      [{ id: 1, name: 'a' }], // vendor 要明確給 null
      [{ id: 1, name: 'a', vendor: 7 }],
      [{ id: 1, name: 'x'.repeat(101), vendor: null }],
      [{ id: 1, name: 'a', vendor: 'x'.repeat(101) }],
      Array.from({ length: 51 }, (_, i) => ({ id: i, name: 'a', vendor: null })),
      [null],
    ]
    for (const foods of bad) {
      const res = await handleRequest(post(token, { foods }, SITE), JWKS, OR_KEY)
      expect(res.status, JSON.stringify(foods)?.slice(0, 60)).toBe(400)
      expect(await res.json()).toEqual({ error: '請求格式不正確' })
      expect(globalThis.fetch).not.toHaveBeenCalled()
    }
  })

  it('㉗ 上限內最多 50 樣、品名 100 字都收', async () => {
    stubUpstream(upstreamReply('{"results":[]}'))
    const foods = Array.from({ length: 50 }, (_, i) => ({ id: i, name: 'x'.repeat(100), vendor: 'y'.repeat(100) }))
    const res = await handleRequest(post(await validToken(), { foods }), JWKS, OR_KEY)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ results: [] })
  })

  it('㉘ 驗證閘在分類模式一樣有效：偽造 token → 401、沒有 key → 500，都不外呼', async () => {
    const forged = await sign(foreignKeys.privateKey, validClaims, { iat: now(), exp: now() + 3600 })
    const res = await handleRequest(post(forged, { foods: FOODS }, SITE), JWKS, OR_KEY)
    expect(res.status).toBe(401)
    const noKey = await handleRequest(post(await validToken(), { foods: FOODS }), JWKS, undefined)
    expect(noKey.status).toBe(500)
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('㉙ 模型回的不是 JSON／沒有陣列、上游壞掉 → 502，不轉發上游原文', async () => {
    const token = await validToken()
    const leaky = JSON.stringify({ error: { message: `Invalid API key: ${OR_KEY}` } })
    const cases: (() => void)[] = [
      () => stubUpstream(upstreamReply('看不懂')),
      () => stubUpstream(upstreamReply('{"results":"便當"}')),
      () => stubUpstream(upstreamReply('null')),
      () => stubUpstream(leaky, 500),
      () => stubUpstream(JSON.stringify({ choices: [] }), 200),
    ]
    for (const setup of cases) {
      setup()
      const res = await handleRequest(post(token, { foods: FOODS }, SITE), JWKS, OR_KEY)
      expect(res.status).toBe(502)
      const body = await res.json()
      expect(body).toEqual({ error: '辨識失敗' })
      expect(JSON.stringify(body)).not.toContain('sk-or')
    }
  })

  it('㉙b 回覆解析不了時 log 不留原文：模型可能整段回顯品名（使用者的資料）', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    stubUpstream(upstreamReply('以下是分類：叉燒飯 屬於燒臘，乳清 屬於蛋白質補充'))
    const res = await handleRequest(post(await validToken(), { foods: FOODS }, SITE), JWKS, OR_KEY)
    expect(res.status).toBe(502)
    const logged = spy.mock.calls.flat().join(' ')
    expect(logged).toContain('classify-unparseable')
    expect(logged).not.toContain('叉燒飯')
    expect(logged).not.toContain('乳清')
    spy.mockRestore()
  })

  it('㉚ 帶 foods 就走分類，不看 image（同時帶也一樣，不會把圖送出去）', async () => {
    const spy = stubUpstream(upstreamReply('{"results":[{"id":1,"category":"便當"}]}'))
    const res = await handleRequest(post(await validToken(), { foods: FOODS, image: IMAGE }), JWKS, OR_KEY)
    expect(res.status).toBe(200)
    const sent = JSON.parse((spy.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(JSON.stringify(sent)).not.toContain('image_url')
  })
})

/* 全站 AI 統一（v2.128，使用者 2026-11-11）：一份 AI_MODELS（主模型＋備援）。辨識只用讀得了圖的模型（VISION_MODELS）。
   v2.130（使用者 2026-11-12）：不讓 qwen 當主模型，前端不能選，請求帶的 model 一律忽略。 */
describe('read-label 模型設定（全站統一）', () => {
  const FOODS = [{ id: 1, name: '叉燒飯', vendor: '燒臘店' }]
  const DS = 'deepseek/deepseek-v4.1-flash'
  const QW = 'qwen/qwen3.7-flash'
  const sentBody = (spy: ReturnType<typeof stubUpstream>) => JSON.parse((spy.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)

  it('㉛ 白名單與讀圖清單跟前端 src/lib/aiModels.ts 同一份（Edge Function 不能 import src，只能比對）', () => {
    expect([...AI_MODELS]).toEqual(front.AI_MODELS.map((m) => m.id))
    expect([...VISION_MODELS]).toEqual([...front.VISION_MODELS])
  })

  it('㉛b 白名單與讀圖清單一定有交集——沒有的話辨識會變成沒指定模型（函式那端也會直接回 500，不外呼）', () => {
    expect(AI_MODELS.some((m) => VISION_MODELS.includes(m))).toBe(true)
  })

  it('㉜ 分類：一律 DeepSeek 主、Qwen 備援；請求帶 model（含指定 Qwen）也不改順序、不 400', async () => {
    for (const model of [QW, DS, undefined, 'openai/gpt-9-ultra', 42]) {
      const spy = stubUpstream(upstreamReply('{"results":[{"id":1,"category":"便當"}]}'))
      const res = await handleRequest(post(await validToken(), { foods: FOODS, model }), JWKS, OR_KEY)
      expect(res.status).toBe(200)
      expect(sentBody(spy).models, String(model)).toEqual([DS, QW])
    }
  })

  it('㉝ 辨識：跟分類同一串，請求帶 model 一律忽略；兩個都讀得了圖', async () => {
    for (const model of [QW, DS, undefined, 'openai/gpt-9-ultra']) {
      const spy = stubUpstream(upstreamReply(GOOD_READING))
      const res = await handleRequest(post(await validToken(), { image: IMAGE, model }), JWKS, OR_KEY)
      expect(res.status).toBe(200)
      const sent = sentBody(spy)
      expect(sent.models, String(model)).toEqual([DS, QW])
      expect(sent).not.toHaveProperty('model')
    }
  })
})

/* 額度模式（v2.128，設定頁的 AI 額度）：body `{credits:true}`，代查 OpenRouter 的 credits 與 key 兩個端點。 */
describe('read-label 額度模式', () => {
  /** 依網址回不同的假上游；回傳 spy。 */
  function stubCredits(credits: unknown, key: unknown, status = 200) {
    const spy = vi.fn(async (url: string) =>
      new Response(JSON.stringify(url.endsWith('/credits') ? credits : key), { status }),
    )
    globalThis.fetch = spy as unknown as typeof fetch
    return spy
  }

  it('㉞ 成功：打 credits 與 key 兩個端點（key 只在 header），只回數字欄位，label 等其他欄位不轉發', async () => {
    const spy = stubCredits(
      { data: { total_credits: 10, total_usage: 2.5 } },
      { data: { label: `sk-or-v1-abc…${OR_KEY.slice(-4)}`, usage_daily: 0.01, usage_monthly: 0.3, limit_remaining: null, is_free_tier: false } },
    )
    const res = await handleRequest(post(await validToken(), { credits: true }, SITE), JWKS, OR_KEY)
    expect(res.status).toBe(200)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(SITE)
    const body = await res.json()
    expect(body).toEqual({ total_credits: 10, total_usage: 2.5, usage_daily: 0.01, usage_monthly: 0.3, limit_remaining: null })
    expect(JSON.stringify(body)).not.toContain('sk-or')

    const urls = spy.mock.calls.map((c) => (c as unknown as [string])[0]).sort()
    expect(urls).toEqual(['https://openrouter.ai/api/v1/credits', 'https://openrouter.ai/api/v1/key'])
    for (const c of spy.mock.calls) {
      const init = (c as unknown as [string, RequestInit])[1]
      expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${OR_KEY}`)
      expect(init.method ?? 'GET').toBe('GET')
    }
  })

  it('㉞b 只有一個端點壞了：另一邊的數字照給、壞的那邊是 null；兩邊都壞才 502', async () => {
    const spy = vi.fn(async (url: string) =>
      url.endsWith('/credits')
        ? new Response('forbidden', { status: 403 })
        : new Response(JSON.stringify({ data: { usage_daily: 0.01, usage_monthly: 0.3, limit_remaining: 5 } }), { status: 200 }),
    )
    globalThis.fetch = spy as unknown as typeof fetch
    const res = await handleRequest(post(await validToken(), { credits: true }), JWKS, OR_KEY)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ total_credits: null, total_usage: null, usage_daily: 0.01, usage_monthly: 0.3, limit_remaining: 5 })
  })

  it('㉟ 上游欄位不是數字（字串、NaN、缺）→ null，不把怪值交給前端', async () => {
    stubCredits({ data: { total_credits: '10', total_usage: null } }, { data: {} })
    const res = await handleRequest(post(await validToken(), { credits: true }), JWKS, OR_KEY)
    expect(await res.json()).toEqual({ total_credits: null, total_usage: null, usage_daily: null, usage_monthly: null, limit_remaining: null })
  })

  it('㊱ 上游壞掉 → 502 {error}，不含金鑰與上游原文；驗證閘一樣有效（偽造 token 401、沒 key 500，都不外呼）', async () => {
    const token = await validToken()
    const leaky = { error: { message: `Invalid API key: ${OR_KEY}` } }
    const logs = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const setup of [
      () => stubCredits(leaky, leaky, 401),
      () => stubCredits('<html>', '<html>', 500),
      // 200 但不是 JSON：兩邊都解析失敗＝兩邊都壞（stubCredits 會先 JSON 編碼，這裡要回原始文字）
      () => {
        globalThis.fetch = vi.fn(async () => new Response('<html>Bad Gateway</html>', { status: 200 })) as unknown as typeof fetch
      },
      () => {
        globalThis.fetch = vi.fn(() => {
          throw new Error(`fetch failed: Bearer ${OR_KEY}`)
        }) as unknown as typeof fetch
      },
    ]) {
      setup()
      const res = await handleRequest(post(token, { credits: true }), JWKS, OR_KEY)
      expect(res.status).toBe(502)
      const text = JSON.stringify(await res.json())
      expect(text).not.toContain(OR_KEY)
      expect(text).not.toContain('Invalid API key')
    }
    // log 也不能有 key：丟出來的錯誤訊息夾著 key，進 log 前要遮掉（security review L2）
    expect(JSON.stringify(logs.mock.calls)).not.toContain(OR_KEY)
    expect(JSON.stringify(logs.mock.calls)).toContain('[redacted]')
    logs.mockRestore()

    globalThis.fetch = vi.fn(() => {
      throw new Error('測試中不得有任何對外呼叫')
    }) as unknown as typeof fetch
    const forged = await sign(foreignKeys.privateKey, validClaims, { iat: now(), exp: now() + 3600 })
    expect((await handleRequest(post(forged, { credits: true }), JWKS, OR_KEY)).status).toBe(401)
    expect((await handleRequest(post(token, { credits: true }), JWKS, undefined)).status).toBe(500)
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('㊲ credits 不是 true（字串、1）不算額度查詢：照原本的辨識路徑驗 body', async () => {
    for (const credits of ['true', 1]) {
      const res = await handleRequest(post(await validToken(), { credits }), JWKS, OR_KEY)
      expect(res.status).toBe(400)
    }
  })
})

/* 估算模式（spec.md A 節「用一句話記一餐」）：body `{mode:'estimate', text}`。只新增、不改既有兩個模式（AC 1），
   既有的辨識與分類測試一條不動，就是「沒帶 mode 的行為不變」的證明。 */
describe('read-label 估算模式', () => {
  const SENTENCE = '露營烤肉，五花肉、香腸、雞翅'
  const item = (o: Record<string, unknown> = {}) => ({
    name: '五花肉', kcal: 500, kcal_low: 400, kcal_high: 650, protein_g: 20, fat_g: 45, carb_g: 0,
    assumption: '五花肉約 150 克', ...o,
  })
  const reply = (items: unknown[]) => upstreamReply(JSON.stringify({ items }))
  const sentBody = (spy: ReturnType<typeof stubUpstream>) => JSON.parse((spy.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)

  it('㊳ 提示詞逐字等於 spec.md「上線用的提示詞」（AC 12）：上線的與測過的不能是兩份', () => {
    // 工作目錄是 CRLF、git 裡是 LF，兩邊都正規化成 LF 再比；template literal 本身已把 CRLF 正規化成 LF
    const spec = readFileSync(new URL('../../../spec.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    const block = /\*\*上線用的提示詞\*\*[^\n]*\n[\s\S]*?```[^\n]*\n([\s\S]*?)\n```/.exec(spec)?.[1]
    expect(block, '在 spec.md 找不到「上線用的提示詞」那段 code block').toBeDefined()
    expect(ESTIMATE_PROMPT.replace(/\r\n/g, '\n')).toBe(block)
    expect(ESTIMATE_PROMPT.endsWith('使用者的描述：')).toBe(true)
  })

  it('㊴ 驗證閘在估算模式一樣有效：沒 token／偽造 token → 401、沒有 key → 500，都不外呼（AC 2）', async () => {
    const body = { mode: 'estimate', text: SENTENCE }
    expect((await handleRequest(post(undefined, body, SITE), JWKS, OR_KEY)).status).toBe(401)
    const forged = await sign(foreignKeys.privateKey, validClaims, { iat: now(), exp: now() + 3600 })
    expect((await handleRequest(post(forged, body, SITE), JWKS, OR_KEY)).status).toBe(401)
    expect((await handleRequest(post(await validToken(), body), JWKS, undefined)).status).toBe(500)
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('㊵ text 缺、不是字串、空、只有空白、超過 300 字 → 400，不外呼（AC 3）', async () => {
    const token = await validToken()
    for (const text of [undefined, null, 123, ['a'], '', '   ', '\n\t', 'x'.repeat(301), ` ${'飯'.repeat(301)} `]) {
      const res = await handleRequest(post(token, { mode: 'estimate', text }, SITE), JWKS, OR_KEY)
      expect(res.status, JSON.stringify(text)?.slice(0, 40)).toBe(400)
      expect(await res.json()).toEqual({ error: '請求格式不正確' })
      expect(globalThis.fetch).not.toHaveBeenCalled()
    }
  })

  it('㊶ 剛好 300 字收（以碼位算：300 個罕用字是 600 個 UTF-16 單位也收；前後空白先 trim 掉不計）', async () => {
    const token = await validToken()
    for (const text of ['x'.repeat(300), '𠮷'.repeat(300), `  ${'飯'.repeat(300)}  `]) {
      const spy = stubUpstream(reply([item()]))
      const res = await handleRequest(post(token, { mode: 'estimate', text }), JWKS, OR_KEY)
      expect(res.status, text.slice(0, 4)).toBe(200)
      expect(sentBody(spy).messages[0].content[0].text).toBe(ESTIMATE_PROMPT + text.trim())
    }
  })

  it('㊷ 成功：送純文字（提示詞＋句子）、走 AI_MODELS 那串，回 {items} 逐欄重建（AC 4）', async () => {
    const items = [
      item(),
      item({ name: '香腸', kcal: 250, kcal_low: 200, kcal_high: 320, protein_g: 10, fat_g: 20, carb_g: 6, assumption: '香腸兩條' }),
      item({ name: '雞翅', kcal: 300, kcal_low: 300, kcal_high: 300, protein_g: 25, fat_g: 20, carb_g: 0, assumption: '雞翅三支', extra: '多的' }),
    ]
    const spy = stubUpstream(reply(items))
    const res = await handleRequest(post(await validToken(), { mode: 'estimate', text: SENTENCE }, SITE), JWKS, OR_KEY)
    expect(res.status).toBe(200)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(SITE)
    const body = await res.json()
    expect(Object.keys(body)).toEqual(['items'])
    expect(body.items).toHaveLength(3)
    expect(body.items[2]).toEqual({
      name: '雞翅', kcal: 300, kcal_low: 300, kcal_high: 300, protein_g: 25, fat_g: 20, carb_g: 0, assumption: '雞翅三支',
      category: null, mods: [], qty: 1,
    })
    expect(body.items[0]).toEqual({ ...item(), category: null, mods: [], qty: 1 })

    expect(spy).toHaveBeenCalledTimes(1)
    const [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${OR_KEY}`)
    const sent = sentBody(spy)
    // 純文字模式走整串 AI_MODELS（同分類），不是讀圖那串
    expect(sent.models).toEqual([...AI_MODELS])
    expect(sent).not.toHaveProperty('model')
    // 不思考＋JSON 模式（深度思考會逾時，見 ESTIMATE_REQUEST）
    expect(sent.reasoning).toEqual({ effort: 'none' })
    expect(sent.response_format).toEqual({ type: 'json_object' })
    const parts = sent.messages[0].content
    expect(parts).toHaveLength(1)
    expect(parts[0]).toEqual({ type: 'text', text: ESTIMATE_PROMPT + SENTENCE })
  })

  it('㊸ 模型把 JSON 包在 ``` 裡、或前後多講話，也解得開', async () => {
    const token = await validToken()
    const json = JSON.stringify({ items: [item()] })
    for (const content of [
      '```json\n' + json + '\n```',
      '```\n' + json + '\n```',
      '以下是估算：\n```json\n' + json + '\n```\n份量是常見的中間值。',
      '以下是估算：' + json + '（僅供參考）',
    ]) {
      stubUpstream(upstreamReply(content))
      const res = await handleRequest(post(token, { mode: 'estimate', text: SENTENCE }), JWKS, OR_KEY)
      expect(res.status, content.slice(0, 20)).toBe(200)
      expect(await res.json()).toEqual({ items: [{ ...item(), category: null, mods: [], qty: 1 }] })
    }
  })

  it('㊹ 品名／假設缺、null、空白、型別不對 → null，整組照樣成功；有值的去掉前後空白', async () => {
    const token = await validToken()
    for (const o of [{ name: undefined, assumption: undefined }, { name: null, assumption: null }, { name: '  ', assumption: '' }, { name: 7, assumption: { a: 1 } }]) {
      stubUpstream(reply([item(o)]))
      const res = await handleRequest(post(token, { mode: 'estimate', text: SENTENCE }), JWKS, OR_KEY)
      expect(res.status, JSON.stringify(o)).toBe(200)
      const got = (await res.json()).items[0]
      expect(got.name).toBeNull()
      expect(got.assumption).toBeNull()
      expect(got.kcal).toBe(500)
    }
    stubUpstream(reply([item({ name: '  五花肉  ', assumption: ' 約 150 克 ' })]))
    const res = await handleRequest(post(token, { mode: 'estimate', text: SENTENCE }), JWKS, OR_KEY)
    const got = (await res.json()).items[0]
    expect([got.name, got.assumption]).toEqual(['五花肉', '約 150 克'])
  })

  /* 任一樣不合法就整組失敗（AC 4）：悄悄丟掉一樣，使用者不會發現少記了。每一條都在另外兩樣合法的情況下壞一樣。 */
  it('㊺ 任一樣不合法 → 整組 502，不交出其餘幾樣', async () => {
    const token = await validToken()
    const ok = [item(), item({ name: '香腸' })]
    const bad: [string, string][] = [
      ['kcal_low > kcal', reply([...ok, item({ kcal_low: 501 })])],
      ['kcal > kcal_high', reply([...ok, item({ kcal_high: 499 })])],
      // JSON 寫不出 Infinity，但 1e999 解析出來就是 Infinity
      ['kcal 非有限數', upstreamReply(JSON.stringify({ items: ok }).replace(/]}$/, ',' + JSON.stringify(item()).replace('"kcal":500', '"kcal":1e999') + ']}'))],
      ['kcal 是字串', reply([...ok, item({ kcal: '500' })])],
      ['kcal_high 缺', reply([...ok, item({ kcal_high: undefined })])],
      ['protein_g 是 null', reply([...ok, item({ protein_g: null })])],
      ['kcal > 3000', reply([...ok, item({ kcal: 3001, kcal_high: 3500 })])],
      ['kcal < 0', reply([...ok, item({ kcal: -1, kcal_low: -10 })])],
      ['脂肪 > 300 g', reply([...ok, item({ fat_g: 301 })])],
      ['碳水 < 0', reply([...ok, item({ carb_g: -1 })])],
      ['某一樣不是物件', reply([...ok, null])],
      ['0 樣', reply([])],
      ['21 樣', reply(Array.from({ length: 21 }, () => item()))],
      ['items 不是陣列', upstreamReply('{"items":{"name":"五花肉"}}')],
      ['沒有 items', upstreamReply(JSON.stringify(item()))],
      ['不是 JSON', upstreamReply('估不出來，請描述得更具體一點')],
      ['null', upstreamReply('null')],
    ]
    for (const [label, body] of bad) {
      stubUpstream(body)
      const res = await handleRequest(post(token, { mode: 'estimate', text: SENTENCE }, SITE), JWKS, OR_KEY)
      expect(res.status, label).toBe(502)
      expect(await res.json(), label).toEqual({ error: '辨識失敗' })
    }
  })

  it('㊻ 邊界值收：kcal 0 與 3000、營養素 0 與 300、low＝kcal＝high、剛好 20 樣', async () => {
    const token = await validToken()
    for (const items of [
      [item({ kcal: 0, kcal_low: 0, kcal_high: 0, protein_g: 0, fat_g: 0, carb_g: 0 })],
      [item({ kcal: 3000, kcal_low: 3000, kcal_high: 3000, protein_g: 300, fat_g: 300, carb_g: 300 })],
      Array.from({ length: 20 }, () => item()),
    ]) {
      stubUpstream(reply(items))
      const res = await handleRequest(post(token, { mode: 'estimate', text: SENTENCE }), JWKS, OR_KEY)
      expect(res.status).toBe(200)
      expect((await res.json()).items).toHaveLength(items.length)
    }
  })

  it('㊼ 上游壞掉 → 502 固定字串，不含金鑰與上游原文（AC 5）', async () => {
    const token = await validToken()
    const leaky = JSON.stringify({ error: { message: `Invalid API key: ${OR_KEY}`, stack: 'at handler (file:///x.ts:1:1)' } })
    const logs = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const setup of [
      () => stubUpstream(leaky, 401),
      () => stubUpstream(leaky, 500),
      () => stubUpstream('<html>Bad Gateway</html>', 200),
      () => stubUpstream(JSON.stringify({ choices: [] }), 200),
      () => {
        globalThis.fetch = vi.fn(() => {
          throw new Error(`fetch failed: Authorization: Bearer ${OR_KEY}`)
        }) as unknown as typeof fetch
      },
    ]) {
      setup()
      const res = await handleRequest(post(token, { mode: 'estimate', text: SENTENCE }, SITE), JWKS, OR_KEY)
      expect(res.status).toBe(502)
      const text = JSON.stringify(await res.json())
      expect(text).toBe(JSON.stringify({ error: '辨識失敗' }))
      expect(text).not.toContain('sk-or')
    }
    logs.mockRestore()
  })

  it('㊽ log：成功記耗時、用量、樣數，不記句子與估算值；400 與解析失敗也不記句子（AC 6）', async () => {
    const token = await validToken()
    const logs = vi.spyOn(console, 'error').mockImplementation(() => {})
    stubUpstream(JSON.stringify({
      model: 'deepseek/deepseek-v4.1-flash',
      choices: [{ message: { content: JSON.stringify({ items: [item(), item({ name: '香腸' })] }) } }],
      usage: { prompt_tokens: 300, completion_tokens: 120, cost: 0.0025 },
    }))
    expect((await handleRequest(post(token, { mode: 'estimate', text: SENTENCE }), JWKS, OR_KEY)).status).toBe(200)
    const ok = logs.mock.calls.map((c) => c.join(' ')).find((l) => l.includes('200 estimate ok'))
    expect(ok).toBeDefined()
    const extra = JSON.parse(ok!.slice(ok!.indexOf('{')))
    expect(Object.keys(extra).sort()).toEqual(['items', 'model', 'ms', 'usage'])
    expect(extra.items).toBe(2)
    expect(extra.model).toBe('deepseek/deepseek-v4.1-flash')
    expect(extra.usage).toEqual({ prompt: 300, completion: 120, cost: 0.0025 })

    stubUpstream(upstreamReply('露營烤肉的五花肉大概 500 卡'))
    expect((await handleRequest(post(token, { mode: 'estimate', text: SENTENCE }), JWKS, OR_KEY)).status).toBe(502)
    expect((await handleRequest(post(token, { mode: 'estimate', text: `${SENTENCE}${'x'.repeat(300)}` }), JWKS, OR_KEY)).status).toBe(400)

    const logged = JSON.stringify(logs.mock.calls)
    expect(logged).toContain('estimate-unparseable')
    expect(logged).toContain('400 bad-text')
    expect(logged).not.toContain('露營')
    expect(logged).not.toContain('五花肉')
    expect(logged).not.toContain('150 克')
    logs.mockRestore()
  })

  it('㊾ mode 不是 estimate（大小寫不同、沒帶）照原本的路徑走：帶圖就辨識、帶 foods 就分類', async () => {
    const token = await validToken()
    for (const mode of ['Estimate', 'other', undefined]) {
      const spy = stubUpstream(upstreamReply(GOOD_READING))
      const res = await handleRequest(post(token, { mode, text: SENTENCE, image: IMAGE }), JWKS, OR_KEY)
      expect(res.status, String(mode)).toBe(200)
      expect((await res.json()).basis).toBe('per_serving')
      expect(JSON.stringify(sentBody(spy))).toContain('image_url')
    }
    stubUpstream(upstreamReply('{"results":[{"id":1,"category":"便當"}]}'))
    const res = await handleRequest(post(token, { mode: 'other', foods: [{ id: 1, name: '叉燒飯', vendor: null }] }), JWKS, OR_KEY)
    expect(await res.json()).toEqual({ results: [{ id: 1, category: '便當' }] })
  })

  /* 第三段（AI 依類型給微調）：類型與條件讀不到只是不給微調，不讓整組作廢。 */
  it('㊿ 類型：清單裡的照收（前後空白去掉）；清單外、空白、型別不對、缺 → null，整組照樣 200', async () => {
    const token = await validToken()
    for (const [given, want] of [
      ['飲料', '飲料'], [' 便當 ', '便當'], ['水餃鍋貼', '水餃鍋貼'], ['其他正餐', null],
      ['手搖飲', null], ['', null], [7, null], [null, null], [undefined, null], [['飲料'], null],
    ] as [unknown, string | null][]) {
      stubUpstream(reply([item({ category: given })]))
      const res = await handleRequest(post(token, { mode: 'estimate', text: SENTENCE }), JWKS, OR_KEY)
      expect(res.status, String(given)).toBe(200)
      const got = (await res.json()).items[0]
      expect(got.category, String(given)).toBe(want)
      expect(got.kcal).toBe(500)
    }
  })

  it('㊿b 條件：只留 MOD_CODES 裡的字串、去重、最多 10 個；不是陣列 → []，整組照樣 200', async () => {
    const token = await validToken()
    const ten = MOD_CODES.slice(0, 12)
    for (const [given, want] of [
      [['sweet:full', 'cup:m'], ['sweet:full', 'cup:m']],
      [['sweet:full', 'sweet:full', 'top:pearl'], ['sweet:full', 'top:pearl']],
      [['sweet:full', 'sugar:lots', 7, null, { a: 1 }, 'Sweet:Full'], ['sweet:full']],
      [ten, ten.slice(0, 10)],
      ['sweet:full', []], [null, []], [undefined, []], [{ 0: 'cup:m' }, []],
    ] as [unknown, string[]][]) {
      stubUpstream(reply([item({ mods: given })]))
      const res = await handleRequest(post(token, { mode: 'estimate', text: SENTENCE }), JWKS, OR_KEY)
      expect(res.status, JSON.stringify(given)).toBe(200)
      expect((await res.json()).items[0].mods, JSON.stringify(given)).toEqual(want)
    }
  })

  it('㊿c 代碼清單跟前端 src/lib/portionMods.ts 同一份（Edge Function 不能 import src，只能比對）', () => {
    expect(MOD_CODES).toEqual([...frontMods.MOD_CODES])
  })

  it('㊿d 份數 qty：四捨五入成整數、夾在 1–20；缺、不是數字 → 1，整組照樣 200、數字照給（一份的）', async () => {
    const token = await validToken()
    for (const [given, want] of [
      [2, 2], [1, 1], [20, 20], [1.5, 2], [2.4, 2], [0.4, 1], [21, 20], [99, 20],
      [undefined, 1], [null, 1], [0, 1], [-2, 1], ['2', 1], [[2], 1], [Number.NaN, 1],
    ] as [unknown, number][]) {
      stubUpstream(reply([item({ qty: given })]))
      const res = await handleRequest(post(token, { mode: 'estimate', text: SENTENCE }), JWKS, OR_KEY)
      expect(res.status, String(given)).toBe(200)
      const got = (await res.json()).items[0]
      expect(got.qty, String(given)).toBe(want)
      expect(got.kcal).toBe(500)
    }
  })

  it('㊿e 提示詞要模型回一份的數字＋份數（prereg-v4）：格式裡有 qty、規則講清楚', () => {
    expect(ESTIMATE_PROMPT).toContain('"qty":1')
    expect(ESTIMATE_PROMPT).toContain('份數寫在 qty')
  })
})

/* 修正模式（spec.md A2 階段 1，v2.151）：body `{mode:'estimate-fix', text, item, fix}`。只新增，估算模式的測試一條不動。 */
describe('read-label 修正模式', () => {
  const SENTENCE = '夜市臭豆腐、珍奶'
  const item = (o: Record<string, unknown> = {}) => ({
    name: '臭豆腐', kcal: 480, kcal_low: 380, kcal_high: 600, protein_g: 22, fat_g: 30, carb_g: 28,
    assumption: '炸臭豆腐 6 塊、泡菜一小碟', ...o,
  })
  const fixed = item({ kcal: 400, kcal_low: 320, kcal_high: 500, protein_g: 18, fat_g: 25, carb_g: 23, assumption: '炸臭豆腐 5 塊、泡菜一小碟' })
  const reply = (items: unknown[]) => upstreamReply(JSON.stringify({ items }))
  const sentBody = (spy: ReturnType<typeof stubUpstream>) => JSON.parse((spy.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
  const body = (o: Record<string, unknown> = {}) => ({ mode: 'estimate-fix', text: SENTENCE, item: item(), fix: '5 塊', ...o })

  it('提示詞逐字等於 spec.md「修正用的提示詞」：上線的與測過的不能是兩份', () => {
    const spec = readFileSync(new URL('../../../spec.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    const block = /\*\*修正用的提示詞\*\*[^\n]*\n[\s\S]*?```[^\n]*\n([\s\S]*?)\n```/.exec(spec)?.[1]
    expect(block, '在 spec.md 找不到「修正用的提示詞」那段 code block').toBeDefined()
    // 提示詞最後是空行，接使用者的資料；code block 取不到結尾空行，比對時去掉
    expect(ESTIMATE_FIX_PROMPT.replace(/\r\n/g, '\n').trimEnd()).toBe(block)
  })

  it('驗證閘一樣有效：沒 token → 401、沒有 key → 500，都不外呼', async () => {
    expect((await handleRequest(post(undefined, body(), SITE), JWKS, OR_KEY)).status).toBe(401)
    expect((await handleRequest(post(await validToken(), body()), JWKS, undefined)).status).toBe(500)
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('原句、修正字、原本的估算任一不對 → 400，不外呼', async () => {
    const token = await validToken()
    const bad = [
      body({ text: '' }), body({ text: 'x'.repeat(301) }), body({ text: 123 }),
      body({ fix: '' }), body({ fix: '   ' }), body({ fix: 'x'.repeat(MAX_FIX + 1) }), body({ fix: null }),
      body({ item: undefined }), body({ item: 'x' }), body({ item: item({ kcal: -1 }) }),
      body({ item: item({ kcal_low: 500 }) }), body({ item: item({ protein_g: '22' }) }),
    ]
    for (const b of bad) {
      const res = await handleRequest(post(token, b, SITE), JWKS, OR_KEY)
      expect(res.status, JSON.stringify(b).slice(0, 80)).toBe(400)
      expect(globalThis.fetch).not.toHaveBeenCalled()
    }
  })

  it('修正字剛好 100 碼位收；前後空白先 trim', async () => {
    const token = await validToken()
    for (const fix of ['𠮷'.repeat(MAX_FIX), `  5 塊  `]) {
      stubUpstream(reply([fixed]))
      expect((await handleRequest(post(token, body({ fix })), JWKS, OR_KEY)).status).toBe(200)
    }
  })

  it('成功：送「修正用的提示詞＋原句＋原本的估算＋修正」、走 AI_MODELS、不思考＋JSON 模式，回剛好一樣、逐欄重建', async () => {
    const spy = stubUpstream(reply([{ ...fixed, extra: '多的' }]))
    const res = await handleRequest(post(await validToken(), body(), SITE), JWKS, OR_KEY)
    expect(res.status).toBe(200)
    // 修正提示詞不回類型與條件：照 parseEstimate 補成 null／[]
    expect(await res.json()).toEqual({ items: [{ ...fixed, category: null, mods: [], qty: 1 }] })
    const sent = sentBody(spy)
    expect(sent.models).toEqual([...AI_MODELS])
    expect(sent.reasoning).toEqual({ effort: 'none' })
    expect(sent.response_format).toEqual({ type: 'json_object' })
    expect(sent.messages[0].content).toEqual([{ type: 'text', text: ESTIMATE_FIX_PROMPT + fixInput(SENTENCE, { ...item(), category: null, mods: [], qty: 1 }, '5 塊') }])
  })

  it('原本的估算帶了多的欄位：照 parseEstimate 重建，多的不轉給模型', async () => {
    const spy = stubUpstream(reply([fixed]))
    await handleRequest(post(await validToken(), body({ item: { ...item(), secret: 'x' } })), JWKS, OR_KEY)
    expect(sentBody(spy).messages[0].content[0].text).not.toContain('secret')
  })

  it('原本的估算帶了類型與條件（第三段）：不轉給模型，修正提示詞收到的跟測過的一樣是八欄', async () => {
    const spy = stubUpstream(reply([fixed]))
    await handleRequest(post(await validToken(), body({ item: { ...item(), category: '飲料', mods: ['sweet:full'] } })), JWKS, OR_KEY)
    expect(sentBody(spy).messages[0].content[0].text).toBe(ESTIMATE_FIX_PROMPT + fixInput(SENTENCE, { ...item(), category: null, mods: [], qty: 1 }, '5 塊'))
    expect(sentBody(spy).messages[0].content[0].text).not.toContain('sweet:full')
  })

  it('模型回兩樣、零樣、壞格式 → 502（只改那一樣，拆成兩樣代表沒照規則）', async () => {
    const token = await validToken()
    for (const content of [JSON.stringify({ items: [fixed, fixed] }), JSON.stringify({ items: [] }), '不是 JSON']) {
      stubUpstream(upstreamReply(content))
      expect((await handleRequest(post(token, body()), JWKS, OR_KEY)).status, content.slice(0, 20)).toBe(502)
    }
  })

  it('mode 不是 estimate-fix：照原本的估算模式走（帶 text 不帶 fix）', async () => {
    const spy = stubUpstream(reply([item()]))
    const res = await handleRequest(post(await validToken(), { mode: 'estimate', text: SENTENCE }), JWKS, OR_KEY)
    expect(res.status).toBe(200)
    expect(sentBody(spy).messages[0].content[0].text).toBe(ESTIMATE_PROMPT + SENTENCE)
  })
})
