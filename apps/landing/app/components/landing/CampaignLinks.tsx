'use client'
import { useEffect } from 'react'
import { campaignHref } from '../../lib/commercial-attribution'

/** Leva a campanha do URL actual para a página seguinte, sem cookies nem armazenamento. */
export function CampaignLinks() {
  useEffect(() => {
    const carry = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.('a')
      const href = link?.getAttribute('href')
      const next = href ? campaignHref(href, window.location.href) : null
      if (link && next) link.setAttribute('href', next)
    }
    document.addEventListener('click', carry, true)
    document.addEventListener('auxclick', carry, true)
    return () => {
      document.removeEventListener('click', carry, true)
      document.removeEventListener('auxclick', carry, true)
    }
  }, [])
  return null
}
