// Use Node 20's ESM loader API, matching the CI runtime.
import { register } from 'node:module'
register('./typescript-loader.mjs', import.meta.url)
