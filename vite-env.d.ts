/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DISTRIBUTION?: 'direct' | 'steam'
  /** `true` in a build that only the machine that made it runs. See `isLocalBuild` of `@proj-airi/stage-shared`. */
  readonly VITE_LOCAL_BUILD?: string
  readonly VITE_SERVER_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
