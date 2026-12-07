<script setup lang="ts">
import { computed } from 'vue'
import { useData, withBase } from 'vitepress'

// The home page's hero picture: the guest's phone over the hosts' dashboard, real screenshots.
// Only on a home page that asks for it (`hero.shots: true`): the docs of older releases, built
// with today's theme, keep their own image.
const { frontmatter } = useData()
const shots = computed(() => frontmatter.value.hero?.shots === true)
const image = computed(() => frontmatter.value.hero?.image as { src: string, alt?: string } | undefined)
</script>

<template>
  <div v-if="shots" class="hero-shots">
    <div class="hero-window">
      <div class="hero-window-bar" aria-hidden="true"><span /><span /><span /></div>
      <img :src="withBase('/img/home/dashboard.webp')" width="1280" height="800" fetchpriority="high"
        alt="The hosts' dashboard: photos, guests, page views and storage, uploads over time, top photographers and the list of events.">
    </div>
    <div class="hero-phone">
      <img :src="withBase('/img/home/guest.webp')" width="480" height="1039" fetchpriority="high"
        alt="The guest page on a phone: the event's name, a big shutter button, the count of photos sent and the guest's own prints.">
    </div>
  </div>
  <img v-else-if="image" class="VPImage image-src" :src="withBase(image.src)" :alt="image.alt ?? ''">
</template>
