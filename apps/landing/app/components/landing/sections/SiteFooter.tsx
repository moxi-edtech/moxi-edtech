import { socialLinks } from '../../../data/landing'
import { SOCIAL_ICONS } from './FooterSection'

const PRODUCT_LINKS = [
  { href: '/sistema-de-gestao-escolar', label: 'Sistema de gestão escolar' },
  { href: '/financeiro-escolar', label: 'Gestão financeira' },
  { href: '/facturacao-electronica-escolas', label: 'Facturação electrónica' },
  { href: '/diagnostico', label: 'Diagnóstico de gestão' },
  { href: '/demonstracao', label: 'Solicitar demonstração' },
]

const LEGAL_LINKS = [
  { href: '/termos', label: 'Termos de serviço' },
  { href: '/privacidade', label: 'Política de privacidade' },
  { href: '/exclusao-de-dados', label: 'Exclusão de dados' },
]

// role em vez de <nav>: os estilos globais de `nav` fixam o elemento no topo da página.
export function SiteFooter() {
  return (
    <footer className="site-footer" id="site-footer">
      <div className="container">
        <div className="site-footer-grid">
          <div className="site-footer-intro">
            <a className="site-footer-brand" href="/" aria-label="KLASSE, voltar ao início">
              <img src="/logo-klasse.png" alt="" width={36} height={36} />
              KLASSE
            </a>
            <p className="site-footer-tagline">Gestão Escolar, Financeira e Fiscal</p>
            <div className="footer-social">
              {socialLinks.map((link) => (
                <a key={link.network} href={link.href} aria-label={link.label} target="_blank" rel="noopener noreferrer">
                  {SOCIAL_ICONS[link.network] ?? null}
                </a>
              ))}
            </div>
          </div>
          <div role="navigation" aria-labelledby="footer-produto">
            <h2 id="footer-produto">Produto</h2>
            <ul>{PRODUCT_LINKS.map((link) => <li key={link.href}><a href={link.href}>{link.label}</a></li>)}</ul>
          </div>
          <div role="navigation" aria-labelledby="footer-legal">
            <h2 id="footer-legal">Informação legal</h2>
            <ul>{LEGAL_LINKS.map((link) => <li key={link.href}><a href={link.href}>{link.label}</a></li>)}</ul>
          </div>
          <div>
            <h2>Contacto</h2>
            <address>
              <a href="https://wa.me/244933349106" target="_blank" rel="noopener noreferrer">WhatsApp: +244 933 349 106</a>
              <a href="mailto:contato@klasse.ao">contato@klasse.ao</a>
              <span>Escritório: Luanda, Angola</span>
              <span>Sede: Bairro Azul, Rua dos Bombeiros, Nº S/N, Município de Menongue, Província de Cubango, Angola</span>
            </address>
          </div>
        </div>
        <div className="site-footer-legal">
          <p>© 2026 KLASSE. Feito em Angola, para Angola.</p>
          <p>KLASSE é um produto da MOXI SOLUÇÕES – COMÉRCIO GERAL E PRESTAÇÃO DE SERVIÇOS, (SU), LDA. NIF: 5002637618</p>
        </div>
      </div>
    </footer>
  )
}
