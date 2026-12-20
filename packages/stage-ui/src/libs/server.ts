function resolveSameOriginBase(): string | null {
  if (typeof window === 'undefined')
    return null
  const protocol = window.location?.protocol
  const origin = window.location?.origin
  if ((protocol === 'http:' || protocol === 'https:') && origin && origin !== 'null' && URL.canParse(origin))
    return origin
  return null
}

/** True when the current build uses the same-origin Web BFF cookie session. */
export const IS_WEB_BFF_AUTH = import.meta.env.VITE_AUTH_MODE === 'bff'

const bffOrigin = IS_WEB_BFF_AUTH ? resolveSameOriginBase() : null

export const SERVER_URL = bffOrigin ?? (import.meta.env.VITE_SERVER_URL || 'https://api.airi.build')

/** Resolves the Cloud API base URL, routing through the same-origin `/cloud` proxy in Web BFF mode. */
export function getCloudUrl(): string {
  if (IS_WEB_BFF_AUTH) {
    const origin = resolveSameOriginBase()
    if (origin)
      return `${origin}/cloud`
  }
  return import.meta.env.VITE_CLOUD_URL || 'https://cloud.airi.build'
}

/**
 * Whether the server has a Cloud. The hosted Cloud accepts only tokens of the hosted server. A token of a self-hosted
 * server gets 401 there, and `authedFetch` then ends the session. So a server outside `airi.build` has no Cloud
 * unless `VITE_CLOUD_URL` names one.
 *
 * @example
 * hasCloud('https://api.airi.build') // => true
 * hasCloud('http://localhost:6112') // => false
 */
export function hasCloud(serverUrl = SERVER_URL): boolean {
  if (IS_WEB_BFF_AUTH || import.meta.env.VITE_CLOUD_URL)
    return true
  const hostname = new URL(serverUrl).hostname
  return hostname === 'airi.build' || hostname.endsWith('.airi.build')
}
