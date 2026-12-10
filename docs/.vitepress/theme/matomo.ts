import type { Router } from 'vitepress'

// The project's own Matomo, for the published website only: not `npm run dev`,
// not a copy of the docs served from somewhere else.
const MATOMO_URL = 'https://matomo.leoderoin.fr/'
const SITE_ID = '17'
const HOST = 'achedon12.github.io'

type Paq = unknown[][]
declare global {
  interface Window { _paq?: Paq }
  interface Navigator { globalPrivacyControl?: boolean }
}

const privacyRequested = () =>
  navigator.doNotTrack === '1' || (window as { doNotTrack?: string }).doNotTrack === '1' || navigator.globalPrivacyControl === true

/**
 * Counts page views with Matomo: no cookie (`disableCookies`), nothing at all
 * for a browser that sends Do Not Track or Global Privacy Control, and one
 * page view per page, client-side navigations included (a jump to an anchor
 * on the same page is not a new one).
 */
export function trackPageViews(router: Router): void {
  if (!import.meta.env.PROD || typeof window === 'undefined') return
  if (window.location.hostname !== HOST || privacyRequested()) return

  const paq: Paq = (window._paq = window._paq ?? [])
  paq.push(['disableCookies'], ['setDoNotTrack', true], ['setTrackerUrl', `${MATOMO_URL}matomo.php`], ['setSiteId', SITE_ID])

  let last: string | null = null
  let referrer = document.referrer
  const pageView = () => {
    const { origin, pathname } = window.location
    if (pathname === last) return
    last = pathname
    const url = origin + pathname
    // the title is updated after the route change: read it once the page has rendered
    window.setTimeout(() => {
      paq.push(['setReferrerUrl', referrer], ['setCustomUrl', url], ['setDocumentTitle', document.title], ['trackPageView'])
      referrer = url
    }, 0)
  }

  // Called for the first page too (VitePress routes to it after the app starts).
  const previous = router.onAfterRouteChange
  router.onAfterRouteChange = async (to) => {
    await previous?.(to)
    pageView()
  }

  const script = document.createElement('script')
  script.async = true
  script.src = `${MATOMO_URL}matomo.js`
  document.head.appendChild(script)
}
