#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT/frontend/src"
TMP="${TMPDIR:-/tmp}/taaib_cp03_tscheck"
rm -rf "$TMP"
mkdir -p "$TMP/src"
cp -R "$SRC"/* "$TMP/src/"
python - "$TMP/src" <<'PY'
from pathlib import Path
import re, sys
root=Path(sys.argv[1])
for p in root.rglob('*.vue'):
    s=p.read_text(encoding='utf-8')
    blocks=re.findall(r'<script(?: setup)? lang="ts">(.*?)</script>', s, re.S)
    p.with_suffix('.sfc.ts').write_text('\n'.join(blocks), encoding='utf-8')
PY
cat > "$TMP/vue-stub.d.ts" <<'DTS'
declare module 'vue' {
  export interface Ref<T> { value: T }
  export type Component = any
  export function ref<T>(value: T): Ref<T>
  export function ref<T = any>(): Ref<T | undefined>
  export function reactive<T extends object>(value: T): T
  export function computed<T>(getter: () => T): Readonly<Ref<T>>
  export function computed<T>(options: { get: () => T; set: (value: T) => void }): Ref<T>
  export function watch(source: any, cb: any, options?: any): any
  export function onMounted(cb: () => any): void
}
declare module '*.vue' { const component: any; export default component }
declare function defineProps<T>(): Readonly<T>
declare function defineProps<T>(props: T): Readonly<T>
declare function withDefaults<T, D>(props: T, defaults: D): T & D
declare function defineEmits<T>(): T
declare function defineModel<T>(options?: any): import('vue').Ref<T>
declare function defineModel<T>(name: string, options?: any): import('vue').Ref<T>
DTS
cat > "$TMP/tsconfig.json" <<'JSON'
{
  "compilerOptions": {
    "strict": true,
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["src/**/*.ts", "vue-stub.d.ts"],
  "exclude": ["src/**/*.vue"]
}
JSON
if ! command -v tsc >/dev/null 2>&1; then
  echo "tsc not found; run 'npm install' in frontend and then 'npm run typecheck' in the target repository." >&2
  exit 2
fi
(cd "$TMP" && tsc -p tsconfig.json --pretty false)
echo "CP03 extracted TypeScript strict validation PASS"
