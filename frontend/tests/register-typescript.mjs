import * as nodeModule from 'node:module'
import { isMainThread } from 'node:worker_threads'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

function transpileTs(url) {
  const source = readFileSync(new URL(url), 'utf8').replaceAll('import.meta.env', '(globalThis.__viteTestEnv ?? {})')
  const result = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }, fileName: url,
  })
  return { format: 'module', source: result.outputText, shortCircuit: true }
}

export async function resolve(specifier, context, nextResolve) {
  try { return await nextResolve(specifier, context) }
  catch (error) {
    if (specifier.startsWith('.') && !specifier.endsWith('.ts')) return await nextResolve(`${specifier}.ts`, context)
    throw error
  }
}

export async function load(url, context, nextLoad) {
  if (!url.endsWith('.ts')) return await nextLoad(url, context)
  return transpileTs(url)
}

if (typeof nodeModule.registerHooks === 'function') {
  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve) {
      try { return nextResolve(specifier, context) }
      catch (error) {
        if (specifier.startsWith('.') && !specifier.endsWith('.ts')) return nextResolve(`${specifier}.ts`, context)
        throw error
      }
    },
    load(url, context, nextLoad) {
      if (!url.endsWith('.ts')) return nextLoad(url, context)
      return transpileTs(url)
    },
  })
} else if (isMainThread && typeof nodeModule.register === 'function') {
  nodeModule.register(import.meta.url)
}
