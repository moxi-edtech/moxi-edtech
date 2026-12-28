/** Endereço sem www, com caminho e query intactos; null quando não há nada a redireccionar. */
export function canonicalUrl(url: string, host: string | null): string | null {
  if (host?.toLowerCase().split(':')[0] !== 'www.klasse.ao') return null
  const { pathname, search } = new URL(url)
  return 'https://klasse.ao' + pathname + search
}
