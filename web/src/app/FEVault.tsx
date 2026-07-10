import { useEffect, useRef, useState } from 'react'
import { useCurrentUser } from '../lib/auth'
import { FRESH_SESSION, HAS_DEEP_LINK } from './session'

/**
 * Vault-intro overlay — ports the legacy FEVault controller. Plays once per
 * browser session (fe_vault_seen), on a fresh load with no deep link, unless
 * the user prefers reduced motion. Sequence: sealed emblem → ring spin → eye
 * ignite + pulse → doors swing apart (tearing the "Welcome, <name>") → reveal.
 * Skippable via click / Esc / the Skip button. The imperative animation is kept
 * intact (canvas ring/core split + tuned timing) inside one effect.
 */

const HERO = '/assets/featherede-hero.jpg'

function prefersReducedMotion(): boolean {
  return !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** Whether the intro should actually animate this load. */
export const VAULT_WILL_PLAY = FRESH_SESSION && !HAS_DEEP_LINK && !prefersReducedMotion()

interface Layers {
  coreURL: string
  ringURL: string
}

function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c,
  )
}

// Split the emblem into a red-ring layer and a ring-erased "core" so only the
// ring spins. Same-origin pixels required (true on the deployed site); returns
// null if blocked → caller falls back to whole-emblem spin.
function buildLayers(img: HTMLImageElement): Layers | null {
  try {
    const w = img.naturalWidth
    const h = img.naturalHeight
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const ctx = c.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(img, 0, 0)
    const d = ctx.getImageData(0, 0, w, h).data
    const bg = [d[0], d[1], d[2]]
    const Ri = ctx.createImageData(w, h)
    const Ci = ctx.createImageData(w, h)
    const rd = Ri.data
    const cd = Ci.data
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i]
      const g = d[i + 1]
      const b = d[i + 2]
      const a = d[i + 3]
      const red = r > 135 && g < 105 && b < 105 && r - g > 50 && r - b > 50
      if (red) {
        rd[i] = r
        rd[i + 1] = g
        rd[i + 2] = b
        rd[i + 3] = a
        cd[i] = bg[0]
        cd[i + 1] = bg[1]
        cd[i + 2] = bg[2]
        cd[i + 3] = 255
      } else {
        rd[i + 3] = 0
        cd[i] = r
        cd[i + 1] = g
        cd[i + 2] = b
        cd[i + 3] = a
      }
    }
    const rc = document.createElement('canvas')
    rc.width = w
    rc.height = h
    rc.getContext('2d')!.putImageData(Ri, 0, 0)
    const cc = document.createElement('canvas')
    cc.width = w
    cc.height = h
    cc.getContext('2d')!.putImageData(Ci, 0, 0)
    return { coreURL: cc.toDataURL(), ringURL: rc.toDataURL() }
  } catch (e) {
    console.warn('vault: ring split unavailable, using whole-emblem spin', e)
    return null
  }
}

export default function FEVault() {
  const [visible, setVisible] = useState(VAULT_WILL_PLAY)
  const ref = useRef<HTMLDivElement>(null)
  const { data: user } = useCurrentUser()
  const nameRef = useRef('')
  nameRef.current = user?.name ?? ''

  useEffect(() => {
    // Stamp the once-per-session flag regardless (so it can't replay on a later
    // navigation), matching the legacy begin().
    try {
      sessionStorage.setItem('fe_vault_seen', '1')
    } catch {
      /* ignore */
    }
    if (!VAULT_WILL_PLAY) return

    const v: HTMLDivElement | null = ref.current
    if (!v) return
    const el: HTMLDivElement = v

    let done = false
    let layers: Layers | null = null
    let layersTried = false
    let started = false
    const timers: number[] = []
    let waitIv: number | null = null
    const after = (ms: number, fn: () => void) => {
      const t = window.setTimeout(fn, ms)
      timers.push(t)
      return t
    }
    const clearTimers = () => {
      timers.forEach(clearTimeout)
      if (waitIv) window.clearInterval(waitIv)
      waitIv = null
    }

    const keyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish()
    }
    const onClick = () => finish()

    function finish() {
      if (done) return
      done = true
      clearTimers()
      window.removeEventListener('keydown', keyHandler)
      setVisible(false)
    }

    function welcomeMarkup(cls: string): string {
      const n = (nameRef.current || '').trim()
      const f = n.split(/\s+/)[0]
      const first = f && !/^local$/i.test(f) ? f : ''
      const txt = first ? 'Welcome, ' + first : 'Welcome'
      return `<div class="fe-v-welcome ${cls}">${escapeHtml(txt)}</div>`
    }

    const skip = document.createElement('button')
    skip.className = 'fe-v-skip'
    skip.type = 'button'
    skip.textContent = 'Skip'
    skip.addEventListener('click', (e) => {
      e.stopPropagation()
      finish()
    })

    function runDoors() {
      if (done) return finish()
      el.innerHTML =
        '<div class="fe-v-doors">' +
        '<div class="fe-v-leaf fe-v-left"><div class="fe-v-anchor" style="left:100%;transform:translate(-50%,-50%)"><div class="fe-v-eye fe-v-on"></div>' +
        welcomeMarkup('fe-v-on') +
        '</div></div>' +
        '<div class="fe-v-leaf fe-v-right"><div class="fe-v-anchor" style="left:0;transform:translate(-50%,-50%)"><div class="fe-v-eye fe-v-on"></div>' +
        welcomeMarkup('fe-v-on') +
        '</div></div>' +
        '</div>'
      const doors = el.querySelector('.fe-v-doors') as HTMLElement
      ;(doors.querySelector('.fe-v-left') as HTMLElement).style.backgroundImage = `url("${HERO}")`
      ;(doors.querySelector('.fe-v-right') as HTMLElement).style.backgroundImage = `url("${HERO}")`
      void doors.offsetWidth
      after(260, () => doors.classList.add('fe-v-open'))
      after(260 + 1600 + 80, finish)
    }

    function start() {
      if (done || started) return
      started = true
      el.innerHTML = layers
        ? `<div class="fe-v-emb"><img class="fe-v-core" src="${layers.coreURL}"><img class="fe-v-ring" src="${layers.ringURL}"><div class="fe-v-eye"></div>${welcomeMarkup('fe-v-in')}</div>`
        : `<div class="fe-v-emb"><img class="fe-v-ring" src="${HERO}"><div class="fe-v-eye"></div>${welcomeMarkup('fe-v-in')}</div>`
      el.appendChild(skip)
      const wrap = el.querySelector('.fe-v-emb') as HTMLElement
      const ring = wrap.querySelector('.fe-v-ring') as HTMLElement
      const eye = wrap.querySelector('.fe-v-eye') as HTMLElement
      void wrap.offsetWidth
      after(250, () => ring.classList.add('fe-v-spin'))
      after(250 + 1600, () => {
        wrap.classList.add('fe-v-pulse')
        eye.classList.add('fe-v-lit')
      })
      after(250 + 1600 + 240, runDoors)
    }

    const maybeStart = () => {
      if (layersTried || layers) start()
    }

    // Seal the emblem immediately, then load + split it.
    el.innerHTML = `<div class="fe-v-emb"><img src="${HERO}" alt="FeatherEdge"></div>`
    el.addEventListener('click', onClick, { once: true })
    window.addEventListener('keydown', keyHandler)
    after(12000, finish) // watchdog — never leave the overlay sealed

    const img = new Image()
    img.onload = () => {
      layersTried = true
      layers = buildLayers(img)
      if (layers) {
        const warm = (u: string) => {
          const i = new Image()
          i.src = u
          i.decode?.().catch(() => {})
        }
        warm(layers.coreURL)
        warm(layers.ringURL)
      }
      maybeStart()
    }
    img.onerror = () => {
      layersTried = true
      layers = null
      maybeStart()
    }
    img.src = HERO
    img.decode?.().catch(() => {})
    // Fallback: if the image never resolves, don't hold the sealed emblem forever.
    waitIv = window.setInterval(() => {
      if (done || started) {
        if (waitIv) window.clearInterval(waitIv)
        waitIv = null
        return
      }
      if (layersTried) start()
    }, 120)

    return () => {
      // Teardown (covers StrictMode double-invoke + unmount): stop timers/listeners.
      done = true
      clearTimers()
      window.removeEventListener('keydown', keyHandler)
      el.removeEventListener('click', onClick)
    }
  }, [])

  if (!visible) return null
  return <div className="fe-vault" ref={ref} aria-hidden="true" />
}
