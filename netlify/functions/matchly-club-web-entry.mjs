import {timingSafeEqual} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {createWebsiteSignup} from '../signup/website-signup.mjs'

const pdfAssets = {
  'pdf-pilot-core.mjs': 'node_modules/pdfjs-dist/build/pdf.mjs',
  'pdf-pilot-worker.mjs': 'node_modules/pdfjs-dist/build/pdf.worker.mjs',
}

const handler = createWebsiteSignup({
  getEnv: name => process.env[name],
  readAsset: name => readFile(pdfAssets[name] ?? 'netlify/signup/' + name, 'utf8'),
})

export const config = {path: '/internal/club-aanmelden/*', method: ['GET', 'POST']}
export default function signupEntry(req) {
  if (req.method !== 'GET' || req.url !== 'https://matchlyapp.nl/internal/club-aanmelden/readiness') {
    return handler(req)
  }
  const expected = process.env.MATCHLY_CLUB_SIGNUP_WEBSITE_BRIDGE ?? ''
  const sent = req.headers.get('x-matchly-website-bridge') ?? ''
  const valid = /^[A-Za-z0-9_-]{43,128}$/
  const headers = {'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow'}
  if (!valid.test(expected) || !valid.test(sent) || expected.length !== sent.length ||
      !timingSafeEqual(Buffer.from(expected), Buffer.from(sent))) {
    return new Response(null, {status: 404, headers})
  }
  const missing = []
  if (process.env.MATCHLY_CLUB_SIGNUP_ENABLED !== 'true') missing.push('signup_enabled')
  if (!process.env.MATCHLY_SIGNUP_SUPABASE_SERVICE_ROLE?.trim()) missing.push('supabase_server_binding')
  if (!process.env.MATCHLY_SIGNUP_CLOUDINARY_KEY?.trim() || !process.env.MATCHLY_SIGNUP_CLOUDINARY_SECRET?.trim()) {
    missing.push('cloudinary_server_binding')
  }
  if (!process.env.MATCHLY_SIGNUP_TERMS_VERSION?.trim()) missing.push('terms_version')
  if (!/^[1-9][0-9]{7,14}$/.test(process.env.MATCHLY_SIGNUP_MATT_NUMBER ?? '')) missing.push('matt_number')
  return Response.json({
    ready: missing.length === 0,
    missing,
    existingRuntime: {
      supabase: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()),
      cloudinary: Boolean(process.env.CLOUDINARY_URL?.trim() ||
        (process.env.CLOUDINARY_API_KEY?.trim() && process.env.CLOUDINARY_API_SECRET?.trim())),
    },
  }, {headers})
}
