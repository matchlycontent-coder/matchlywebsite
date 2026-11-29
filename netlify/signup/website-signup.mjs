import { createClubCustomerSurface } from './club-web-customer-surface.mjs'
import { createCommercialFormServices } from './club-web-commercial-form.mjs'
import { createClubWebDiscovery } from './club-web-discovery.mjs'
import { createExistingClubFormAdapter } from './club-web-existing-form-adapter.mjs'
import { createClubWebFormState } from './club-web-form-state.mjs'
import { createMattWebLink } from './club-web-matt-link.mjs'
import { createMatchlyMediaPublisher } from './club-web-media-publisher.mjs'
import { createNetlifyClubEntry } from './club-web-netlify-entry.mjs'
import { createClubWebPageAssets } from './club-web-page-assets.mjs'
import { createClubWebSubmit } from './club-web-submit.mjs'
import { createClubWebUpload, createMatchlySignupAssets } from './club-web-upload.mjs'
import { callExistingSamFromWebsite } from './club-web-legacy-checkout.mjs'

const websiteOrigin = 'https://matchlyapp.nl'
const projectUrl = 'https://qoemlqlhnrzvyujyehnc.supabase.co'
const bucket = 'matchly-signup-private'
const closed = () => new Response(null, {status: 404, headers: {'cache-control': 'no-store'}})

export function createWebsiteSignup({getEnv, readAsset, fetchImpl = fetch}) {
  if (getEnv('MATCHLY_CLUB_SIGNUP_ENABLED') !== 'true') return closed
  const bridgeSecret = getEnv('MATCHLY_CLUB_SIGNUP_WEBSITE_BRIDGE')
  const serviceKey = getEnv('MATCHLY_SIGNUP_SUPABASE_SERVICE_ROLE')
  const key = getEnv('MATCHLY_SIGNUP_CLOUDINARY_KEY')
  const secret = getEnv('MATCHLY_SIGNUP_CLOUDINARY_SECRET')
  const termsVersion = getEnv('MATCHLY_SIGNUP_TERMS_VERSION')
  const whatsappNumber = getEnv('MATCHLY_SIGNUP_MATT_NUMBER')
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(bridgeSecret ?? '') || !serviceKey || !key || !secret ||
      !termsVersion?.trim() || termsVersion.length > 40 || !/^[1-9][0-9]{7,14}$/.test(whatsappNumber ?? '')) return closed

  async function supabase(path, {method = 'POST', body, headers = {}} = {}) {
    return fetchImpl(projectUrl + path, {
      method, body,
      headers: {apikey: serviceKey, authorization: 'Bearer ' + serviceKey, ...headers},
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    })
  }
  async function rpc(name, params) {
    const response = await supabase('/rest/v1/rpc/' + name, {
      headers: {'content-type': 'application/json'}, body: JSON.stringify(params),
    })
    if (!response.ok) throw new Error('signup_database_unavailable')
    return response.json()
  }
  const storage = {
    from() {
      const path = (key, prefix = '') =>
        '/storage/v1/object/' + prefix + bucket + '/' + key.split('/').map(encodeURIComponent).join('/')
      return {
        async download(key) {
          const response = await supabase(path(key, 'authenticated/'), {method: 'GET'})
          return response.ok ? {data: await response.blob()} : {error: true}
        },
        async upload(key, bytes, {contentType}) {
          const response = await supabase(path(key), {body: bytes, headers: {'content-type': contentType, 'x-upsert': 'false'}})
          return response.ok ? {data: {path: key}} : {error: true}
        },
      }
    },
  }

  const link = createMattWebLink({origin: websiteOrigin, rpc, webEntryEnabled: true, requireVersionedReview: true})
  const readFormSession = link.readFormSession
  const {renderer, formAssets} = createClubWebPageAssets({
    readAsset, termsUrl: websiteOrigin + '/voorwaarden.html', whatsappUrl: 'https://wa.me/' + whatsappNumber,
    async readVerifiedReturn(req) {
      const session = await link.readApprovedSession(req)
      if (session?.kind !== 'approved_club_signup' || session.ownerVerified !== true) return null
      return rpc('matchly_read_web_signup_outcome', {p_application: session.applicationId, p_review: session.reviewDigest})
    },
  })
  const assets = createMatchlySignupAssets({storage, bucket, rpc})
  const publishMedia = createMatchlyMediaPublisher({storage, bucket, rpc, key, secret, fetchImpl})
  function resolveQuote({applicationId, planId, cycle, requestedCode}) {
    return cycle === 'promo_free'
      ? rpc('matchly_quote_existing_signup_promo', {p_application: applicationId, p_plan: planId, p_code: requestedCode ?? null})
      : rpc('matchly_read_web_plan_quote', {p_plan: planId, p_cycle: cycle})
  }
  const offerStore = {resolveQuote, resolve: resolveQuote}
  const channelRouter = {isExclusive: applicationId => rpc('matchly_is_web_signup_exclusive', {p_application: applicationId})}
  const {formRules, reviewStore} = createCommercialFormServices({rpc, termsVersion, offerStore, assetStore: assets, publishMedia})
  const existingForm = createExistingClubFormAdapter({renderer, reviewStore, offerStore, channelRouter})
  const existingSamHandoff = callExistingSamFromWebsite({projectUrl, serviceKey, fetchImpl})
  const checkout = createClubWebSubmit({
    serverOrigin: websiteOrigin,
    readApprovedSession: link.readApprovedSession,
    existingSamHandoff,
    async redeemExistingPromo({applicationId, reviewDigest}) {
      const activation = await rpc('matchly_redeem_existing_signup_promo', {
        p_application: applicationId, p_review: reviewDigest,
      })
      if (activation?.kind !== 'promo_activated' || !Number.isSafeInteger(activation.clubId)) return null
      const confirmation = await supabase('/functions/v1/onboarding-controller', {
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({source: 'reviewed_web_completion', clubId: activation.clubId, paymentId: null}),
      })
      if (confirmation.status !== 204) throw new Error('signup_confirmation_pending')
      return activation
    },
  })
  const product = {
    readFormSession,
    sealApprovedForm: link.sealReviewedForm,
    fetch: req => new URL(req.url).pathname === '/api/aanmelden/open' ? link.open(req) : checkout(req),
  }
  const surface = createClubCustomerSurface({origin: websiteOrigin, product, existingForm, enabled: true})
  const entry = createNetlifyClubEntry({
    websiteOrigin, bridgeSecret, enabled: true, formAssets,
    mount: {
      fetch(req) {
        const url = new URL(req.url)
        if (url.pathname === '/club-aanmelden' || url.pathname === '/club-aanmelden/betaling') {
          url.pathname = url.pathname.replace('/club-aanmelden', '/aanmelden')
          return surface(new Request(url, req))
        }
        return surface(req)
      },
    },
    formState: createClubWebFormState({origin: websiteOrigin, readFormSession, rpc, formRules}),
    discovery: createClubWebDiscovery({origin: websiteOrigin, rpc, readFormSession}),
    upload: createClubWebUpload({origin: websiteOrigin, assets, readFormSession}),
  })
  return async req => {
    try {
      return await entry(req)
    } catch {
      return new Response(null, {status: 503, headers: {'cache-control': 'no-store'}})
    }
  }
}
