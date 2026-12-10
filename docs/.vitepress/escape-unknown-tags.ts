import type { MarkdownRenderer } from 'vitepress'

// Text like `<your name>` or `<host>` outside a code span reads as an HTML tag to markdown-it,
// and Vue then fails the whole build on it ("Element is missing end tag"). Every release's docs
// are built with this configuration (.github/scripts/build-docs.py), released tags included, so
// instead of failing, a tag that is neither an HTML or SVG element nor a component of the docs
// is written as text, the way GitHub shows it.

const html = `a abbr address area article aside audio b base bdi bdo blockquote body br button canvas
caption cite code col colgroup data datalist dd del details dfn dialog div dl dt em embed fieldset
figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input ins
kbd label legend li link main map mark menu meta meter nav noscript object ol optgroup option
output p param picture pre progress q rp rt ruby s samp script search section select slot small
source span strong style sub summary sup table tbody td template textarea tfoot th thead time
title tr track u ul var video wbr center font big strike tt acronym`

const svg = `svg animate animateMotion animateTransform circle clipPath defs desc ellipse feBlend
feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting
feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR
feGaussianBlur feImage feMerge feMergeNode feMorphology feOffset fePointLight
feSpecularLighting feSpotLight feTile feTurbulence filter foreignObject g image line
linearGradient marker mask metadata mpath path pattern polygon polyline radialGradient rect
set stop switch symbol text textPath tspan use view math mi mn mo mrow ms mtext`

// components markdown pages may use: Vue's and VitePress's own
const components = 'Badge ClientOnly Content component KeepAlive Suspense Teleport Transition TransitionGroup'

const known = new Set([html, svg, components].join(' ').split(/\s+/).map((name) => name.toLowerCase()))

// ClientOnly and client-only alike
const isKnown = (name: string) => known.has(name.toLowerCase().replace(/-/g, ''))

const tag = /<\/?([A-Za-z][A-Za-z0-9-]*)(?:\s[^<>]*)?\/?>/g
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function escapeUnknown(content: string, where: string): string {
  return content.replace(tag, (match, name: string) => {
    if (isKnown(name)) return match
    console.warn(`docs: ${where}: ${match} is not an HTML element, written as text`)
    return escape(match)
  })
}

export function escapeUnknownTags(md: MarkdownRenderer): void {
  // VitePress lets any tag at the start of a line open an HTML block, even in the middle of a
  // paragraph: an unknown one stays in the paragraph instead, so the text after it is still
  // Markdown, and its tag is escaped below with the other inline ones.
  const htmlBlock = md.block.ruler.__rules__.find((rule) => rule.name === 'html_block')
  if (htmlBlock) {
    // at() replaces the rule's function in place: keep the original
    const original = htmlBlock.fn
    md.block.ruler.at('html_block', (state, startLine, endLine, silent) => {
      const start = state.bMarks[startLine] + state.tShift[startLine]
      const name = /^<\/?([A-Za-z][A-Za-z0-9-]*)/.exec(state.src.slice(start, state.eMarks[startLine]))?.[1]
      if (name && !isKnown(name)) return false
      return original(state, startLine, endLine, silent)
    }, { alt: htmlBlock.alt })
  }

  md.core.ruler.push('escape_unknown_tags', (state) => {
    const where = (line?: number) => `${state.env?.relativePath ?? 'markdown'}${line === undefined ? '' : `:${line + 1}`}`
    for (const token of state.tokens) {
      if (token.type === 'html_block') {
        token.content = escapeUnknown(token.content, where(token.map?.[0]))
      } else if (token.type === 'inline') {
        for (const child of token.children ?? []) {
          if (child.type === 'html_inline') child.content = escapeUnknown(child.content, where(token.map?.[0]))
        }
      }
    }
  })
}
