import DefaultTheme from 'vitepress/theme'
import type { Theme } from 'vitepress'
import { h } from 'vue'
import HomeHeroShots from './HomeHeroShots.vue'
import { trackPageViews } from './matomo'
import VersionBanner from './VersionBanner.vue'
import VersionSwitcher from './VersionSwitcher.vue'
import './custom.css'

export default {
  extends: DefaultTheme,
  Layout: () => h(DefaultTheme.Layout, null, {
    'layout-top': () => h(VersionBanner),
    'nav-bar-content-after': () => h(VersionSwitcher),
    'nav-screen-content-after': () => h(VersionSwitcher),
    'home-hero-image': () => h(HomeHeroShots),
  }),
  enhanceApp({ router }) {
    trackPageViews(router)
  },
} satisfies Theme
