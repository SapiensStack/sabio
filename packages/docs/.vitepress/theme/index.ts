import DefaultTheme from 'vitepress/theme'
import type { Theme } from 'vitepress'
import './styles.css'

const previewClass = 'channel-image-preview'

function imageLabel(en: string, zh: string): string {
  return document.documentElement.lang.startsWith('zh') ? zh : en
}

function closePreview(): void {
  document.querySelector(`.${previewClass}`)?.remove()
  document.body.classList.remove('channel-image-preview-open')
}

function openPreview(img: HTMLImageElement): void {
  closePreview()

  const overlay = document.createElement('div')
  overlay.className = previewClass
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-modal', 'true')
  const label = imageLabel('Image preview', '预览图片')
  overlay.setAttribute('aria-label', img.alt ? `${label} — ${img.alt}` : label)

  const previewImg = document.createElement('img')
  previewImg.src = img.currentSrc || img.src
  previewImg.alt = img.alt

  const closeButton = document.createElement('button')
  closeButton.type = 'button'
  closeButton.className = 'channel-image-preview-close'
  closeButton.setAttribute('aria-label', imageLabel('Close preview', '关闭图片预览'))
  closeButton.textContent = '×'

  overlay.append(previewImg, closeButton)
  document.body.appendChild(overlay)
  document.body.classList.add('channel-image-preview-open')

  overlay.addEventListener('click', (event) => {
    if (event.target === overlay || event.target === closeButton) closePreview()
  })
}

function enhanceImages(): void {
  document.querySelectorAll<HTMLImageElement>('.vp-doc img').forEach((img) => {
    if (img.dataset.previewBound === 'true') return
    img.dataset.previewBound = 'true'
    img.tabIndex = 0
    img.setAttribute('role', 'button')
    img.setAttribute('title', imageLabel('Click to enlarge', '点击放大预览'))
    img.addEventListener('click', () => openPreview(img))
    img.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        openPreview(img)
      }
    })
  })
}

const theme: Theme = {
  extends: DefaultTheme,
  enhanceApp({ router }) {
    if (typeof window === 'undefined') return

    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closePreview()
    })

    router.onAfterRouteChanged = () => {
      closePreview()
      requestAnimationFrame(enhanceImages)
    }

    requestAnimationFrame(enhanceImages)
  },
}

export default theme
