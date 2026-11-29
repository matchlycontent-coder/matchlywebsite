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
export default handler
