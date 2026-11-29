import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createSignupWebsiteBridge} from '../netlify/edge-functions/club-aanmelden.js'
import {createWebsiteSignup} from '../netlify/signup/website-signup.mjs'

const origin = 'https://matchlyapp.nl'
const secret = 's'.repeat(43)
const serviceRole = 'fixture-only'
const applicationId = '79304ff2-d36b-4db3-9172-286ebc4914b6'
const reviewDigest = 'a'.repeat(64)
const token = 't'.repeat(43)
const hash = value => createHash('sha256').update(value).digest('hex')
const env = {
  MATCHLY_CLUB_SIGNUP_ENABLED: 'true',
  MATCHLY_CLUB_SIGNUP_WEBSITE_BRIDGE: secret,
  MATCHLY_SIGNUP_SUPABASE_SERVICE_ROLE: serviceRole,
  MATCHLY_SIGNUP_CLOUDINARY_KEY: 'fixture',
  MATCHLY_SIGNUP_CLOUDINARY_SECRET: 'fixture',
  MATCHLY_SIGNUP_TERMS_VERSION: 'fixture',
  MATCHLY_SIGNUP_MATT_NUMBER: '31600000001',
}
const getEnv = key => env[key]

test('disabled, incomplete and unauthenticated backend stays closed without contacting Supabase', async () => {
  const fetchImpl = () => assert.fail('unexpected provider request')
  const readAsset = () => assert.fail('unexpected private asset read')
  const request = new Request(origin + '/internal/club-aanmelden/club-aanmelden')
  for (const get of [() => undefined, key => key === 'MATCHLY_SIGNUP_SUPABASE_SERVICE_ROLE' ? undefined : getEnv(key), getEnv]) {
    const host = createWebsiteSignup({getEnv: get, fetchImpl, readAsset})
    assert.equal((await host(request)).status, 404)
  }
  const disabled = createSignupWebsiteBridge({getEnv: () => undefined, fetchImpl})
  assert.equal((await disabled(new Request(origin + '/club-aanmelden'), {next: () => new Response(null, {status: 418})})).status, 418)
})

test('the personal link opens a session and only its approved review goes to the existing Sam route', async () => {
  let sessionDigest
  let samCalls = 0
  const host = createWebsiteSignup({
    getEnv, readAsset: () => '',
    async fetchImpl(url, options) {
      const target = new URL(url)
      assert.equal(target.origin, 'https://qoemlqlhnrzvyujyehnc.supabase.co')
      assert.equal(options.headers.authorization, 'Bearer ' + serviceRole)
      const body = JSON.parse(options.body)
      switch (target.pathname) {
        case '/rest/v1/rpc/matchly_open_web_matt_link':
          assert.equal(body.p_link, hash(token))
          assert.equal(sessionDigest, undefined)
          sessionDigest = body.p_session
          return Response.json(applicationId)
        case '/rest/v1/rpc/matchly_read_matt_web_review':
          assert.equal(body.p_session, sessionDigest)
          return Response.json({kind: 'approved_club_signup', ownerVerified: true, applicationId, reviewDigest})
        case '/functions/v1/sam-onboarding':
          samCalls++
          assert.deepEqual(body, {source: 'reviewed_web_form', applicationId, reviewDigest})
          return Response.json({kind: 'checkout_ready', href: 'https://www.mollie.com/checkout/fixture'})
        case '/rest/v1/rpc/matchly_read_web_signup_outcome':
          assert.deepEqual(body, {p_application: applicationId, p_review: reviewDigest})
          return Response.json(null)
        default:
          assert.fail('unexpected downstream route: ' + target.pathname)
      }
    },
  })
  const edge = createSignupWebsiteBridge({
    getEnv,
    fetchImpl: (url, options) => host(new Request(url, options)),
  })
  const next = () => new Response('legacy page')
  const call = (path, init) => edge(new Request(origin + path, init), {next})
  assert.equal(await (await call('/aanmelden.html')).text(), 'legacy page')
  assert.equal((await call('/club-aanmelden')).status, 200)
  const post = (route, body, cookie) => call('/api/aanmelden/' + route, {
    method: 'POST', body: JSON.stringify(body),
    headers: {'content-type': 'application/json', origin, ...(cookie ? {cookie} : {})},
  })
  const open = await post('open', {token})
  assert.equal(open.status, 200)
  const cookieHeader = open.headers.get('set-cookie')
  assert.match(cookieHeader, /HttpOnly; SameSite=Lax/)
  const cookie = cookieHeader.split(';')[0]
  assert.equal(hash(cookie.substring(cookie.indexOf('=') + 1)), sessionDigest)
  assert.equal((await post('afronden', {reviewDigest})).status, 403)
  assert.equal((await post('afronden', {reviewDigest: 'b'.repeat(64)}, cookie)).status, 403)
  assert.equal(samCalls, 0)
  const checkout = await post('afronden', {reviewDigest}, cookie)
  assert.equal(checkout.status, 200)
  assert.deepEqual(await checkout.json(), {kind: 'checkout_ready', href: 'https://www.mollie.com/checkout/fixture'})
  assert.equal(samCalls, 1)
  const html = await (await call('/club-aanmelden/betaling', {headers: {cookie}})).text()
  assert.match(html, /We controleren je aanmelding/)
  assert.match(html, /Terug naar Matt in WhatsApp/)
})
